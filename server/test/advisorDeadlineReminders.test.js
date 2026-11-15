import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { AdvisorDeadlineReminder } from '../models/AdvisorDeadlineReminder.js';
import { getAdvisorDeadlineReminderConfig, addCalendarDays, localCalendarDate, reminderTargetDate } from '../config/advisorDeadlineReminders.js';
import { AdvisorDeadlineEmailError, classifySmtpFailure, sendAdvisorDeadlineEmail } from '../services/advisorDeadlineMailer.js';
import { buildReminderContent, createAdvisorDeadlineReminderRunner, groupEligibleAdvisingSchedules } from '../services/advisorDeadlineReminderService.js';

const TERM = '64b000000000000000000001';
const ADVISOR_A = '64b000000000000000000011';
const ADVISOR_B = '64b000000000000000000012';
const COORDINATOR = '64b000000000000000000013';
const originalEnv = Object.fromEntries(['FR121_REMINDER_LEAD_DAYS', 'FR121_TIME_ZONE'].map((key) => [key, process.env[key]]));
afterEach(() => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

function matchesValue(value, expected) {
  if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
    if ('$in' in expected) return expected.$in.some((candidate) => String(candidate) === String(value));
    if ('$ne' in expected) return String(value) !== String(expected.$ne);
    if ('$lte' in expected) return new Date(value) <= expected.$lte;
    if ('$exists' in expected) return expected.$exists ? value !== undefined : value === undefined;
    return true;
  }
  if (expected instanceof Date) return new Date(value).getTime() === expected.getTime();
  return String(value) === String(expected);
}

function matches(doc, filter = {}) {
  if (filter.$or && !filter.$or.some((branch) => matches(doc, branch))) return false;
  return Object.entries(filter).every(([key, value]) => key === '$or' || matchesValue(key.split('.').reduce((item, part) => item?.[part], doc), value));
}

function setPath(target, path, value) {
  const parts = path.split('.');
  let current = target;
  for (const part of parts.slice(0, -1)) current = current[part] ||= {};
  current[parts.at(-1)] = value;
}

function applyUpdate(doc, update) {
  for (const [path, value] of Object.entries(update.$set || {})) setPath(doc, path, value);
  for (const [path, amount] of Object.entries(update.$inc || {})) {
    const current = path.split('.').reduce((item, part) => item?.[part], doc) || 0;
    setPath(doc, path, current + amount);
  }
}

class Query {
  constructor(resolve) { this.resolve = resolve; }
  select() { return this; }
  populate() { return this; }
  lean() { return Promise.resolve(this.resolve()); }
}

function createFakeReminderModel() {
  return class FakeReminderModel {
    static rows = new Map();
    static next = 0;
    static lastIdentityUpsert = null;
    static findOneAndUpdate(filter, update, options = {}) {
    if (options.upsert && update.$setOnInsert) {
      const duplicateEqualityFields = Object.keys(filter).filter((field) => Object.hasOwn(update.$setOnInsert, field));
      if (duplicateEqualityFields.length) {
        throw Object.assign(new Error('MongoDB upsert identity fields cannot be repeated in $setOnInsert.'), { code: 54 });
      }
      this.lastIdentityUpsert = structuredClone({ filter, update });
    }
    let row = [...this.rows.values()].find((item) => matches(item, filter));
    if (!row) {
      if (!options.upsert) return new Query(() => null);
      row = {
        _id: `reminder-${++this.next}`,
        ...Object.fromEntries(Object.entries(filter).filter(([field]) => !field.startsWith('$'))),
        ...update.$setOnInsert,
        inApp: { status: 'PENDING', attempts: 0, nextAttemptAt: null, lastAttemptAt: null, sentAt: null, lastErrorCode: '' },
        email: { status: 'PENDING', attempts: 0, nextAttemptAt: null, lastAttemptAt: null, sentAt: null, lastErrorCode: '', leaseToken: '', leaseUntil: null },
      };
      this.rows.set(row._id, row);
    } else applyUpdate(row, update);
    return new Query(() => structuredClone(row));
    }
    static find(filter) { return new Query(() => [...this.rows.values()].filter((row) => matches(row, filter)).map((row) => structuredClone(row))); }
    static findOne(filter) { return new Query(() => structuredClone([...this.rows.values()].find((row) => matches(row, filter)) || null)); }
    static findById(id) { return new Query(() => structuredClone(this.rows.get(String(id)) || null)); }
    static async updateOne(filter, update) {
    const row = [...this.rows.values()].find((item) => matches(item, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(row, update);
    return { matchedCount: 1, modifiedCount: 1 };
    }
    static async updateMany(filter, update) {
    let modifiedCount = 0;
    for (const row of this.rows.values()) if (matches(row, filter)) { applyUpdate(row, update); modifiedCount += 1; }
    return { modifiedCount };
    }
  };
}

const term = () => ({ _id: TERM, name: 'Winter 2026', advisingDeadline: new Date('2026-01-15T12:00:00.000Z') });
const users = () => [
  { _id: ADVISOR_A, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', email: 'advisor-a@guc.edu.eg', notificationEmail: 'advisor-notices@guc.edu.eg' },
  { _id: ADVISOR_B, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', email: 'advisor-b@guc.edu.eg' },
  { _id: COORDINATOR, role: 'COORDINATOR', accountStatus: 'ACTIVE', email: 'coordinator@guc.edu.eg' },
];
const schedules = () => [
  { _id: 's1', academicTerm: TERM, status: 'Draft', student: { _id: 'st1', type: 'Advising', advisor: ADVISOR_A } },
  { _id: 's2', academicTerm: TERM, status: 'Ready for Student Review', student: { _id: 'st2', type: 'Advising', advisor: ADVISOR_A } },
  { _id: 's3', academicTerm: TERM, status: 'Processed', student: { _id: 'st3', type: 'Advising', advisor: ADVISOR_B } },
  { _id: 's4', academicTerm: TERM, status: 'Draft', student: { _id: 'st4', type: 'Normal', advisor: ADVISOR_B } },
];

function harness({ onNotice, onEmail, nowTerm } = {}) {
  const ReminderModel = createFakeReminderModel();
  const state = { term: nowTerm || term(), schedules: schedules(), users: users(), notices: [], emails: [] };
  const AcademicTermModel = {
    find: () => new Query(() => [structuredClone(state.term)]),
    findById: () => new Query(() => structuredClone(state.term)),
  };
  const StudentScheduleModel = {
    find: (filter) => new Query(() => state.schedules
      .filter((row) => String(row.academicTerm) === String(filter.academicTerm) && filter.status.$in.includes(row.status))
      .map((row) => structuredClone(row))),
  };
  const UserModel = {
    find: (filter) => new Query(() => state.users.filter((user) => {
      if (filter.role && user.role !== filter.role) return false;
      if (filter.accountStatus && user.accountStatus !== filter.accountStatus) return false;
      if (filter._id?.$in && !filter._id.$in.some((id) => String(id) === String(user._id))) return false;
      if (filter.$or && !filter.$or.some((condition) => condition.advisingStatus === user.advisingStatus || condition.advisingStatus?.$exists === false && user.advisingStatus === undefined)) return false;
      return true;
    }).map((user) => structuredClone(user))),
    findOne: (filter) => new Query(() => {
      const user = state.users.find((item) => String(item._id) === String(filter._id) && item.role === filter.role && item.accountStatus === filter.accountStatus
        && (!filter.$or || filter.$or.some((condition) => condition.advisingStatus === item.advisingStatus || condition.advisingStatus?.$exists === false && item.advisingStatus === undefined)));
      return structuredClone(user || null);
    }),
  };
  const noticeKeys = new Set();
  const createNotice = async (notice) => {
    if (onNotice) await onNotice(notice, state);
    const key = `${notice.sourceEventId}:${notice.recipientId}`;
    if (!noticeKeys.has(key)) { noticeKeys.add(key); state.notices.push(structuredClone(notice)); }
  };
  const sendEmail = async (email) => {
    if (onEmail) await onEmail(email, state);
    state.emails.push(structuredClone(email));
  };
  const config = { leadDays: 7, timeZone: 'Africa/Cairo' };
  const run = createAdvisorDeadlineReminderRunner({ AcademicTermModel, StudentScheduleModel, UserModel, ReminderModel, createNotice, sendEmail, config, logger: { info() {} } });
  return { run, state, reminders: ReminderModel.rows, ReminderModel };
}

test('FR-121 configuration defaults to seven Cairo calendar days and validates overrides', () => {
  assert.deepEqual(getAdvisorDeadlineReminderConfig({}), { leadDays: 7, timeZone: 'Africa/Cairo' });
  assert.deepEqual(getAdvisorDeadlineReminderConfig({ FR121_REMINDER_LEAD_DAYS: '5', FR121_TIME_ZONE: 'Africa/Cairo' }), { leadDays: 5, timeZone: 'Africa/Cairo' });
  assert.throws(() => getAdvisorDeadlineReminderConfig({ FR121_REMINDER_LEAD_DAYS: '0' }), /whole number/);
  assert.throws(() => getAdvisorDeadlineReminderConfig({ FR121_TIME_ZONE: 'Not/A_Zone' }), /IANA timezone/);
});

test('deadline trigger uses local calendar dates, including leap days and Cairo midnight boundaries', () => {
  assert.equal(addCalendarDays('2024-03-01', -7), '2024-02-23');
  assert.equal(reminderTargetDate(new Date('2026-01-15T12:00:00Z'), 7, 'Africa/Cairo'), '2026-01-08');
  assert.equal(localCalendarDate(new Date('2026-01-07T21:59:59Z'), 'Africa/Cairo'), '2026-01-07');
  assert.equal(localCalendarDate(new Date('2026-01-07T22:00:00Z'), 'Africa/Cairo'), '2026-01-08');
});

test('schedule grouping includes only advising Draft and review-ready schedules', () => {
  const grouped = groupEligibleAdvisingSchedules(schedules());
  assert.equal(grouped.total, 2);
  assert.equal(grouped.advisorCounts.get(ADVISOR_A), 2);
  assert.equal(grouped.advisorCounts.has(ADVISOR_B), false);
});

test('one run creates one summarized inbox notice and email per advisor and active Coordinator', async () => {
  const { run, state, reminders } = harness();
  const stats = await run({ now: new Date('2026-01-08T08:00:00Z') });
  assert.equal(stats.termsDue, 1);
  assert.equal(reminders.size, 2);
  assert.equal(state.notices.length, 2);
  assert.equal(state.emails.length, 2);
  const advisorNotice = state.notices.find((notice) => notice.recipientId === ADVISOR_A);
  const coordinatorNotice = state.notices.find((notice) => notice.recipientId === COORDINATOR);
  assert.match(advisorNotice.message, /2 open schedules for your assigned advising students/);
  assert.match(coordinatorNotice.message, /2 open advising schedules across the term/);
  assert.equal(advisorNotice.message.includes('st1'), false);
  assert.equal(state.emails.find((email) => email.to === 'advisor-notices@guc.edu.eg')?.scheduleCount, 2);
  assert.equal(state.emails.find((email) => email.to === 'coordinator@guc.edu.eg')?.scheduleCount, 2);
});

test('a missed initial target date creates no late reminder', async () => {
  const { run, reminders, state } = harness();
  await run({ now: new Date('2026-01-09T08:00:00Z') });
  assert.equal(reminders.size, 0);
  assert.equal(state.notices.length, 0);
  assert.equal(state.emails.length, 0);
});

test('no recipients are created when the term has no qualifying advising schedules', async () => {
  const h = harness();
  h.state.schedules = h.state.schedules.map((schedule) => ({ ...schedule, status: 'Processed' }));
  await h.run({ now: new Date('2026-01-08T08:00:00Z') });
  assert.equal(h.reminders.size, 0);
  assert.equal(h.state.notices.length, 0);
  assert.equal(h.state.emails.length, 0);
});

test('repeat and concurrent runs deduplicate both channels by recipient and term', async () => {
  const { run, state, reminders } = harness();
  const now = new Date('2026-01-08T08:00:00Z');
  await Promise.all([run({ now }), run({ now }), run({ now })]);
  assert.equal(reminders.size, 2);
  assert.equal(state.notices.length, 2);
  assert.equal(state.emails.length, 2);
  await run({ now: new Date(now.getTime() + 60_000) });
  assert.equal(state.notices.length, 2);
  assert.equal(state.emails.length, 2);
});

test('reminder upsert keeps identity fields in the equality filter only', async () => {
  const { run, ReminderModel } = harness();
  await run({ now: new Date('2026-01-08T08:00:00Z') });
  const upsert = ReminderModel.lastIdentityUpsert;
  assert.ok(upsert);
  assert.equal(String(upsert.filter.academicTerm), TERM);
  assert.ok(upsert.filter.recipientId);
  assert.equal(Object.hasOwn(upsert.update.$setOnInsert, 'academicTerm'), false);
  assert.equal(Object.hasOwn(upsert.update.$setOnInsert, 'recipientId'), false);
});

test('known email failure retries the same reminder while preserving the sent in-app notice', async () => {
  let attempts = 0;
  const h = harness({ onEmail: async () => {
    attempts += 1;
    if (attempts === 1) throw new AdvisorDeadlineEmailError('ECONNECTION', 'NOT_ACCEPTED');
  } });
  const now = new Date('2026-01-08T08:00:00Z');
  await h.run({ now });
  assert.equal(h.state.notices.length, 2);
  assert.equal(h.state.emails.length, 1);
  await h.run({ now: new Date(now.getTime() + 4 * 60_000) });
  assert.equal(attempts, 2);
  await h.run({ now: new Date(now.getTime() + 6 * 60_000) });
  assert.equal(attempts, 3);
  assert.equal(h.state.notices.length, 2);
  assert.equal(h.state.emails.length, 2);
});

test('ambiguous SMTP outcome becomes UNKNOWN and is never automatically retried', async () => {
  let attempts = 0;
  const h = harness({ onEmail: async () => { attempts += 1; throw new AdvisorDeadlineEmailError('SMTP_OUTCOME_UNKNOWN', 'UNKNOWN'); } });
  const now = new Date('2026-01-08T08:00:00Z');
  const first = await h.run({ now });
  const second = await h.run({ now: new Date(now.getTime() + 10 * 60_000) });
  assert.equal(first.unknown, 2);
  assert.equal(second.unknown, 0);
  assert.equal(attempts, 2); // One per recipient; no recipient's unknown email is retried.
  assert.ok([...h.reminders.values()].every((row) => row.email.status === 'UNKNOWN'));
});

test('assigned active advisors receive reminders when advising membership is active', async () => {
  const h = harness();
  await h.run({ now: new Date('2026-01-08T08:00:00Z') });
  assert.ok(h.state.notices.some((notice) => notice.recipientId === ADVISOR_A));
  assert.ok(h.state.emails.some((email) => email.to === 'advisor-notices@guc.edu.eg'));
});

test('an active account still assigned to students receives reminders after advising membership removal', async () => {
  const h = harness();
  h.state.users.find((user) => user._id === ADVISOR_A).advisingStatus = 'REMOVED';
  await h.run({ now: new Date('2026-01-08T08:00:00Z') });
  assert.ok(h.state.notices.some((notice) => notice.recipientId === ADVISOR_A));
  assert.ok(h.state.emails.some((email) => email.to === 'advisor-notices@guc.edu.eg'));
});

test('inactive advisor accounts do not receive reminders while Coordinators still receive the aggregate', async () => {
  const h = harness();
  h.state.users.find((user) => user._id === ADVISOR_A).accountStatus = 'INACTIVE';
  await h.run({ now: new Date('2026-01-08T08:00:00Z') });
  assert.equal(h.state.notices.some((notice) => notice.recipientId === ADVISOR_A), false);
  assert.equal(h.state.emails.some((email) => email.to === 'advisor-notices@guc.edu.eg'), false);
  assert.ok(h.state.notices.some((notice) => notice.recipientId === COORDINATOR));
  assert.ok(h.state.emails.some((email) => email.to === 'coordinator@guc.edu.eg'));
});

test('a new reminder uses current Student.advisor ownership and not historical advisor ownership', async () => {
  const h = harness();
  h.state.schedules[0].student.advisor = ADVISOR_B;
  h.state.schedules[1].student.advisor = ADVISOR_B;
  await h.run({ now: new Date('2026-01-08T08:00:00Z') });
  assert.equal(h.state.notices.some((notice) => notice.recipientId === ADVISOR_A), false);
  assert.ok(h.state.notices.some((notice) => notice.recipientId === ADVISOR_B));
  assert.ok(h.state.emails.some((email) => email.to === 'advisor-b@guc.edu.eg'));
});

test('unassigned advising students count for Coordinators but do not create advisor recipients', async () => {
  const h = harness();
  h.state.schedules[0].student.advisor = null;
  h.state.schedules[1].student.advisor = null;
  await h.run({ now: new Date('2026-01-08T08:00:00Z') });
  assert.equal(h.reminders.size, 1);
  assert.deepEqual(h.state.notices.map((notice) => notice.recipientId), [COORDINATOR]);
  assert.deepEqual(h.state.emails.map((email) => email.to), ['coordinator@guc.edu.eg']);
  assert.equal(h.state.emails[0].scheduleCount, 2);
});

test('changed deadline defers partial delivery through repeated polls until the new target date', async () => {
  let advisorFailureUsed = false;
  const h = harness({ onEmail: async (email) => {
    if (email.to === 'advisor-notices@guc.edu.eg' && !advisorFailureUsed) {
      advisorFailureUsed = true;
      throw new AdvisorDeadlineEmailError('ECONNECTION', 'NOT_ACCEPTED');
    }
  } });
  const firstDate = new Date('2026-01-08T08:00:00Z');
  await h.run({ now: firstDate });
  assert.equal(h.state.emails.length, 1); // Coordinator email succeeded; advisor email failed.
  assert.equal(h.state.notices.length, 2); // In-app delivery succeeded independently.
  const advisorReminder = [...h.reminders.values()].find((row) => row.recipientId === ADVISOR_A);
  assert.equal(advisorReminder.inApp.status, 'SENT');
  assert.equal(advisorReminder.email.status, 'FAILED');

  h.state.term.advisingDeadline = new Date('2026-01-22T12:00:00Z');
  await h.run({ now: new Date(firstDate.getTime() + 10 * 60_000) });
  await h.run({ now: new Date(firstDate.getTime() + 20 * 60_000) });
  await h.run({ now: new Date(firstDate.getTime() + 30 * 60_000) });
  assert.equal(h.state.emails.length, 1);
  assert.equal(h.state.notices.length, 2);
  assert.equal(h.reminders.size, 2);

  await h.run({ now: new Date('2026-01-15T08:00:00Z') });
  assert.equal(h.state.emails.length, 2);
  assert.equal(h.state.notices.length, 2);
  assert.equal(h.reminders.size, 2);
  assert.equal(advisorReminder.inApp.status, 'SENT');
  assert.equal(advisorReminder.email.status, 'SENT');
});

test('changed deadline moved to a target date already in the past skips unsent channels', async () => {
  let attempts = 0;
  const h = harness({ onEmail: async (email) => {
    attempts += 1;
    if (email.to === 'advisor-notices@guc.edu.eg') throw new AdvisorDeadlineEmailError('ECONNECTION', 'NOT_ACCEPTED');
  } });
  const firstDate = new Date('2026-01-08T08:00:00Z');
  await h.run({ now: firstDate });
  assert.equal(attempts, 2);
  h.state.term.advisingDeadline = new Date('2026-01-13T12:00:00Z'); // New target date: January 6.
  await h.run({ now: new Date(firstDate.getTime() + 10 * 60_000) });
  assert.equal(attempts, 2);
  const advisorReminder = [...h.reminders.values()].find((row) => row.recipientId === ADVISOR_A);
  assert.equal(advisorReminder.email.status, 'SKIPPED');
  assert.equal(advisorReminder.inApp.status, 'SENT');
  assert.equal(h.state.notices.length, 2);
});

test('reassignment before a pending retry skips the previous advisor and notifies the current advisor', async () => {
  let failFirstNotice = true;
  const h = harness({
    onNotice: async (notice) => {
      if (notice.recipientId === ADVISOR_A && failFirstNotice) throw new Error('temporary notice store failure');
    },
    onEmail: async (email) => {
      if (email.to === 'advisor-a@guc.edu.eg' && failFirstNotice) throw new AdvisorDeadlineEmailError('ECONNECTION', 'NOT_ACCEPTED');
    },
  });
  const now = new Date('2026-01-08T08:00:00Z');
  await h.run({ now });
  failFirstNotice = false;
  h.state.schedules[0].student.advisor = ADVISOR_B;
  h.state.schedules[1].student.advisor = ADVISOR_B;
  await h.run({ now: new Date(now.getTime() + 10 * 60_000) });
  assert.equal(h.state.notices.some((notice) => notice.recipientId === ADVISOR_A), false);
  assert.equal(h.state.notices.some((notice) => notice.recipientId === ADVISOR_B), true);
  assert.ok([...h.reminders.values()].find((row) => row.recipientId === ADVISOR_A).inApp.status === 'SKIPPED');
});

test('a processed schedule is excluded from pending channel retries', async () => {
  let emailAttempts = 0;
  const h = harness({ onEmail: async (email) => {
    emailAttempts += 1;
    if (email.to === 'advisor-notices@guc.edu.eg') throw new AdvisorDeadlineEmailError('ECONNECTION', 'NOT_ACCEPTED');
  } });
  const now = new Date('2026-01-08T08:00:00Z');
  await h.run({ now });
  h.state.schedules = h.state.schedules.map((schedule) => ({ ...schedule, status: 'Processed' }));
  await h.run({ now: new Date(now.getTime() + 10 * 60_000) });
  assert.equal(emailAttempts, 2);
  const advisorReminder = [...h.reminders.values()].find((row) => row.recipientId === ADVISOR_A);
  assert.equal(advisorReminder.email.status, 'SKIPPED');
});

test('dedicated SMTP sender uses configured settings and exposes no raw failure text', async () => {
  let captured;
  const env = { SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_FROM: 'noreply@guc.edu.eg', SMTP_SECURE: 'false', SMTP_REQUIRE_TLS: 'true' };
  const result = await sendAdvisorDeadlineEmail({ to: 'advisor@guc.edu.eg', termName: 'Winter', deadline: '15/01/2026', scheduleCount: 2, recipientRole: 'ADVISOR' }, {
    env,
    createTransport: (settings) => ({ async sendMail(message) { captured = { settings, message }; return { accepted: [message.to], rejected: [] }; }, close() {} }),
  });
  assert.deepEqual(result, { accepted: true });
  assert.equal(captured.message.to, 'advisor@guc.edu.eg');
  assert.match(captured.message.text, /2 open schedules/);
  assert.equal(captured.message.text.includes('student ID'), false);
  assert.equal(captured.settings.auth, undefined);
  assert.equal(classifySmtpFailure({ command: 'AUTH' }), 'NOT_ACCEPTED');
  assert.equal(classifySmtpFailure({ code: 'ECONNECTION' }), 'UNKNOWN');
});

test('reminder model has recipient-term uniqueness and independent email state', () => {
  const indexes = AdvisorDeadlineReminder.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.academicTerm === 1 && keys.recipientId === 1 && options.unique));
  assert.equal(AdvisorDeadlineReminder.schema.path('email.status').enumValues.includes('UNKNOWN'), true);
});
