import assert from 'node:assert/strict';
import test from 'node:test';
import { createProbationWarningRunner } from '../services/probationWarningDispatcher.js';

function fakeModels({ eligible = true } = {}) {
  const warning = {
    _id: 'warning-1', student: 'student-1', status: 'PENDING', attempts: 0, nextAttemptAt: null,
    episodeStartSequence: 4050, qualifyingPeriodIds: ['winter', 'spring'],
    leaseToken: '', leaseUntil: null, sendStartedAt: null, attemptsHistory: [],
    createdAt: new Date('2026-01-01T00:00:00Z'),
  };
  const student = { _id: 'student-1', fullName: 'Test Student', email: 'test@student.guc.edu.eg', type: 'Advising', active: true, accountStatus: 'INACTIVE' };
  const records = [
    { _id: 'winter', academicYear: '2025-2026', semester: 'Winter', academicPeriodKey: '2025-2026:Winter', periodSequence: 4050, standing: 'Probation' },
    { _id: 'spring', academicYear: '2025-2026', semester: 'Spring', academicPeriodKey: '2025-2026:Spring', periodSequence: 4051, standing: 'Probation' },
  ];
  const matches = (doc, filter) => Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some((branch) => matches(doc, branch));
    const value = key.split('.').reduce((object, part) => object?.[part], doc);
    if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date)) {
      if ('$in' in condition) return condition.$in.includes(value);
      if ('$lt' in condition) return value < condition.$lt;
      if ('$lte' in condition) return value == null || value <= condition.$lte;
      if ('$ne' in condition) return value !== condition.$ne;
      if ('$exists' in condition) return condition.$exists ? value !== undefined : value === undefined;
    }
    return value === condition || (condition === null && value === undefined);
  });
  const assign = (doc, key, value) => {
    if (key.includes('$[attempt]')) {
      const prop = key.split('.').at(-1);
      const attemptNumber = value?.attemptNumber;
      const entry = doc.attemptsHistory.find((item) => item.attempt === attemptNumber);
      if (entry) entry[prop] = value.value;
      return;
    }
    const parts = key.split('.'); let cursor = doc;
    while (parts.length > 1) { const part = parts.shift(); cursor[part] ||= {}; cursor = cursor[part]; }
    cursor[parts[0]] = value;
  };
  const apply = (doc, update, options = {}) => {
    for (const [key, value] of Object.entries(update.$set || {})) {
      if (key.includes('$[attempt]')) {
        const attemptNumber = Number(options.arrayFilters?.[0]?.['attempt.attempt']);
        const prop = key.split('.').at(-1);
        const entry = doc.attemptsHistory.find((item) => item.attempt === attemptNumber);
        if (entry) entry[prop] = value;
      } else assign(doc, key, value);
    }
    for (const [key, value] of Object.entries(update.$inc || {})) {
      const old = key.split('.').reduce((object, part) => object?.[part], doc) || 0;
      assign(doc, key, old + value);
    }
    if (update.$push?.attemptsHistory) doc.attemptsHistory.push(structuredClone(update.$push.attemptsHistory));
  };
  const query = (resolve) => ({
    sort() { return this; }, limit() { return this; }, session() { return this; },
    lean: async () => resolve(),
  });
  const WarningModel = {
    find: (filter) => query(() => matches(warning, filter) ? [structuredClone(warning)] : []),
    findOneAndUpdate: (filter, update) => query(() => {
      if (!matches(warning, filter)) return null;
      apply(warning, update); return structuredClone(warning);
    }),
    updateOne: async (filter, update, options) => {
      if (!matches(warning, filter)) return { matchedCount: 0 };
      apply(warning, update, options); return { matchedCount: 1, modifiedCount: 1 };
    },
    updateMany: async (filter, update, options) => {
      if (!matches(warning, filter)) return { modifiedCount: 0 };
      apply(warning, update, options); return { modifiedCount: 1 };
    },
  };
  const StandingModel = { find: () => query(() => eligible ? records : []) };
  const startSession = async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} });
  return { warning, WarningModel, StandingModel, student, startSession };
}

test('FR-118 dispatcher atomically claims, revalidates and records mocked SMTP acceptance', async () => {
  const models = fakeModels(); const sent = [];
  const run = createProbationWarningRunner({ ...models, takeStudentWriteFence: async () => models.student, sendEmail: async (message) => sent.push(message), logger: { info() {} } });
  const result = await run({ now: new Date('2026-01-02T00:00:00Z') });
  assert.equal(result.sent, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'test@student.guc.edu.eg');
  assert.equal(models.warning.status, 'SENT');
  assert.equal(models.warning.attemptsHistory[0].outcome, 'ACCEPTED');
  assert.equal(models.warning.sentAt.toISOString(), '2026-01-02T00:00:00.000Z');
});

test('FR-118 concurrent runners produce one SMTP attempt for one warning identity', async () => {
  const models = fakeModels(); let sendCount = 0;
  const make = () => createProbationWarningRunner({ ...models, takeStudentWriteFence: async () => models.student,
    sendEmail: async () => { sendCount += 1; await new Promise((resolve) => setImmediate(resolve)); }, logger: { info() {} } });
  const [a, b] = await Promise.all([make()({ now: new Date('2026-01-02T00:00:00Z') }), make()({ now: new Date('2026-01-02T00:00:00Z') })]);
  assert.equal(sendCount, 1);
  assert.equal(models.warning.attempts, 1);
  assert.equal(models.warning.status, 'SENT');
  assert.equal(a.sent + b.sent, 1);
});

test('FR-118 ambiguous SMTP outcome becomes UNKNOWN and is never retried automatically', async () => {
  const models = fakeModels(); let sendCount = 0;
  const run = createProbationWarningRunner({ ...models, takeStudentWriteFence: async () => models.student,
    sendEmail: async () => { sendCount += 1; const error = new Error('safe mock'); error.outcome = 'UNKNOWN'; error.code = 'SMTP_OUTCOME_UNKNOWN'; throw error; }, logger: { info() {} } });
  await run({ now: new Date('2026-01-02T00:00:00Z') });
  await run({ now: new Date('2026-01-03T00:00:00Z') });
  assert.equal(sendCount, 1);
  assert.equal(models.warning.status, 'UNKNOWN');
});

test('FR-118 SMTP acceptance with an unpersistable SENT result is marked UNKNOWN and never resent', async () => {
  const models = fakeModels(); let sendCount = 0;
  const warningModel = { ...models.WarningModel, updateOne: async (filter, update, options) => {
    if (update.$set?.status === 'SENT') throw new Error('mock persistence failure after SMTP acceptance');
    return models.WarningModel.updateOne(filter, update, options);
  } };
  const run = createProbationWarningRunner({ ...models, WarningModel: warningModel, takeStudentWriteFence: async () => models.student,
    sendEmail: async () => { sendCount += 1; }, logger: { info() {} } });
  await run({ now: new Date('2026-01-02T00:00:00Z') });
  await run({ now: new Date('2026-01-03T00:00:00Z') });
  assert.equal(sendCount, 1);
  assert.equal(models.warning.status, 'UNKNOWN');
  assert.equal(models.warning.attemptsHistory[0].outcome, 'UNKNOWN');
  assert.equal(models.warning.attemptsHistory[0].errorCode, 'ACCEPTANCE_STATE_UNCONFIRMED');
});

test('FR-118 known non-acceptance is retried with bounded attempts', async () => {
  const models = fakeModels(); let sendCount = 0;
  const run = createProbationWarningRunner({ ...models, takeStudentWriteFence: async () => models.student,
    sendEmail: async () => { sendCount += 1; const error = new Error('safe mock'); error.outcome = 'NOT_ACCEPTED'; error.code = 'SMTP_RECIPIENT_REJECTED'; throw error; }, logger: { info() {} } });
  let now = Date.parse('2026-01-02T00:00:00Z');
  for (let i = 0; i < 5; i += 1) { await run({ now: new Date(now) }); now += 7 * 60 * 60 * 1000; }
  assert.equal(sendCount, 5, JSON.stringify(models.warning));
  assert.equal(models.warning.status, 'PERMANENT_FAILURE');
  assert.equal(models.warning.attempts, 5);
});

test('FR-118 dispatcher cancels an invalidated episode before SMTP', async () => {
  const models = fakeModels({ eligible: false }); let sendCount = 0;
  const run = createProbationWarningRunner({ ...models, takeStudentWriteFence: async () => models.student,
    sendEmail: async () => { sendCount += 1; }, logger: { info() {} } });
  const result = await run({ now: new Date('2026-01-02T00:00:00Z') });
  assert.equal(result.cancelled, 1);
  assert.equal(sendCount, 0);
  assert.equal(models.warning.status, 'CANCELLED');
});
