import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import Student from '../models/Student.js';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { correctStudentSemesterStanding, finalizeStudentSemesterStanding } from '../services/academicStandingHistory.js';

const original = {
  studentUpdate: Student.findOneAndUpdate,
  standingFindOne: StudentSemesterStanding.findOne,
  standingFind: StudentSemesterStanding.find,
  standingCreate: StudentSemesterStanding.create,
  standingUpdate: StudentSemesterStanding.updateOne,
  warningFind: ProbationWarning.find,
  warningCreate: ProbationWarning.create,
  warningUpdate: ProbationWarning.updateOne,
  eventCreate: ActivityEvent.create,
};
const actor = '64b000000000000000000011';
const studentId = '64b000000000000000000012';
const session = { async withTransaction(callback) { return callback(session); }, async endSession() {} };
let state;
let transactionQueue;

function query(value) {
  const result = { sort() { return result; }, session() { return result; }, select() { return result; }, lean: async () => structuredClone(value) };
  return result;
}

function installMocks({ failWarningCreate = false } = {}) {
  transactionQueue = Promise.resolve();
  state = { student: { _id: studentId, type: 'Advising', active: true, accountStatus: 'ACTIVE', email: 'student@student.guc.edu.eg', gpa: 2.8, standing: 'Good Academic Standing', workflowRevision: 0 }, standings: [], warnings: [], events: [], nextId: 1 };
  Student.findOneAndUpdate = (_filter, update) => {
    state.student.workflowRevision += update.$inc.workflowRevision;
    return { select() { return this; }, lean: async () => structuredClone(state.student) };
  };
  StudentSemesterStanding.findOne = (filter) => query(state.standings.find((record) =>
    (!filter.academicPeriodKey || record.academicPeriodKey === filter.academicPeriodKey)
    && (!filter._id || String(record._id) === String(filter._id))
    && String(record.student) === String(filter.student)) || null);
  StudentSemesterStanding.find = () => query([...state.standings].sort((a, b) => a.periodSequence - b.periodSequence));
  StudentSemesterStanding.create = async (documents, options) => {
    assert.ok(options.session);
    const created = documents.map((document) => ({ corrections: [], ...structuredClone(document), _id: `64b0000000000000000000${String(state.nextId++).padStart(2, '0')}` }));
    state.standings.push(...created);
    return created;
  };
  StudentSemesterStanding.updateOne = async (filter, update, options) => {
    assert.ok(options.session);
    const record = state.standings.find((item) => String(item._id) === String(filter._id) && item.revision === filter.revision);
    if (!record) return { matchedCount: 0 };
    Object.assign(record, update.$set);
    record.corrections.push(structuredClone(update.$push.corrections));
    return { matchedCount: 1 };
  };
  ProbationWarning.find = () => query(state.warnings);
  ProbationWarning.create = async (documents, options) => {
    assert.ok(options.session);
    if (failWarningCreate) throw new Error('mocked durable outbox persistence failure');
    const created = documents.map((document) => ({ attemptsHistory: [], reconciliationHistory: [], ...structuredClone(document), _id: `warning-${state.nextId++}` }));
    state.warnings.push(...created);
    return created;
  };
  ProbationWarning.updateOne = async (filter, update, options) => {
    assert.ok(options.session);
    const warning = state.warnings.find((item) => String(item._id) === String(filter._id)
      && (!filter.status || item.status === filter.status));
    if (!warning) return { matchedCount: 0 };
    Object.assign(warning, structuredClone(update.$set || {}));
    for (const [field, entry] of Object.entries(update.$push || {})) warning[field].push(structuredClone(entry));
    return { matchedCount: 1 };
  };
  ActivityEvent.create = async (documents, options) => {
    assert.ok(options.session);
    state.events.push(...structuredClone(documents));
    return documents;
  };
}

function transactionalSession() {
  return async () => ({
    async withTransaction(callback) {
      const previous = transactionQueue;
      let release;
      transactionQueue = new Promise((resolve) => { release = resolve; });
      await previous;
      const snapshot = structuredClone(state);
      try { return await callback(session); } catch (error) { state = snapshot; throw error; }
      finally { release(); }
    },
    async endSession() {},
  });
}

afterEach(() => {
  Student.findOneAndUpdate = original.studentUpdate;
  StudentSemesterStanding.findOne = original.standingFindOne;
  StudentSemesterStanding.find = original.standingFind;
  StudentSemesterStanding.create = original.standingCreate;
  StudentSemesterStanding.updateOne = original.standingUpdate;
  ProbationWarning.find = original.warningFind;
  ProbationWarning.create = original.warningCreate;
  ProbationWarning.updateOne = original.warningUpdate;
  ActivityEvent.create = original.eventCreate;
});

test('FR-118 finalization derives standing and atomically queues one warning on the second probation period', async () => {
  installMocks();
  const dependencies = { startSession: transactionalSession() };
  const first = await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Winter', officialGpa: 3.7, actorId: actor }, dependencies);
  assert.equal(first.standing, 'Probation');
  assert.equal(state.warnings.length, 0);
  await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Spring', officialGpa: 3.9, actorId: actor }, dependencies);
  assert.equal(state.student.gpa, 2.8);
  assert.equal(state.student.standing, 'Good Academic Standing');
  assert.equal(state.standings.length, 2);
  assert.equal(state.warnings.length, 1);
  assert.equal(state.events.filter((event) => event.action === 'FR118_PROBATION_WARNING_QUEUED').length, 1);
  assert.equal(state.warnings[0].triggerPeriodId, state.standings[1]._id);
});

test('FR-118 outbox failure rolls back the new finalized history and activity event', async () => {
  installMocks({ failWarningCreate: true });
  const dependencies = { startSession: transactionalSession() };
  await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Winter', officialGpa: 3.8, actorId: actor }, dependencies);
  await assert.rejects(finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Spring', officialGpa: 3.8, actorId: actor }, dependencies));
  assert.equal(state.standings.length, 1);
  assert.equal(state.events.length, 1);
  assert.equal(state.warnings.length, 0);
  assert.equal(state.student.workflowRevision, 1);
});

test('FR-118 concurrent finalization retries preserve one student-period record and one audit event', async () => {
  installMocks();
  const dependencies = { startSession: transactionalSession() };
  const submissions = [0, 1].map(() => finalizeStudentSemesterStanding({
    studentId, academicYear: '2025-2026', semester: 'Winter', officialGpa: 3.8, actorId: actor,
  }, dependencies));
  const results = await Promise.allSettled(submissions);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.code === 'SEMESTER_STANDING_ALREADY_FINALIZED').length, 1);
  assert.equal(state.standings.length, 1);
  assert.equal(state.events.length, 1);
});

test('FR-118 correction keeps the prior value and reason and recalculates warning eligibility', async () => {
  installMocks();
  const dependencies = { startSession: transactionalSession() };
  await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Winter', officialGpa: 3.8, actorId: actor }, dependencies);
  const second = await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Spring', officialGpa: 3.8, actorId: actor }, dependencies);
  const warning = state.warnings[0];
  const corrected = await correctStudentSemesterStanding({ studentId, recordId: second._id, officialGpa: 3.6, expectedRevision: 1, reason: 'Official result corrected', actorId: actor }, dependencies);
  assert.equal(corrected.standing, 'Good Academic Standing');
  assert.equal(corrected.revision, 2);
  assert.equal(corrected.corrections[0].previousGpa, 3.8);
  assert.equal(corrected.corrections[0].reason, 'Official result corrected');
  assert.equal(state.warnings.find((item) => item._id === warning._id).status, 'CANCELLED');
  assert.equal(state.events.at(-1).action, 'ACADEMIC_STANDING_CORRECTED');
});

test('FR-118 correction after accepted delivery preserves SENT history and records invalidation', async () => {
  installMocks();
  const dependencies = { startSession: transactionalSession() };
  await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Winter', officialGpa: 3.8, actorId: actor }, dependencies);
  const second = await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Spring', officialGpa: 3.8, actorId: actor }, dependencies);
  const warning = state.warnings[0]; warning.status = 'SENT'; warning.sentAt = new Date('2026-02-01T00:00:00Z');
  await correctStudentSemesterStanding({ studentId, recordId: second._id, officialGpa: 3.6, expectedRevision: 1, reason: 'Official result corrected', actorId: actor }, dependencies);
  assert.equal(warning.status, 'SENT');
  assert.equal(warning.sentAt.toISOString(), '2026-02-01T00:00:00.000Z');
  assert.equal(warning.reconciliationHistory.at(-1).action, 'INVALIDATED_AFTER_SEND');
});

test('FR-118 historical correction merging warned episodes preserves the sent warning and cancels a later unsent duplicate', async () => {
  installMocks();
  const dependencies = { startSession: transactionalSession() };
  await finalizeStudentSemesterStanding({ studentId, academicYear: '2023-2024', semester: 'Winter', officialGpa: 3.8, actorId: actor }, dependencies);
  await finalizeStudentSemesterStanding({ studentId, academicYear: '2023-2024', semester: 'Spring', officialGpa: 3.8, actorId: actor }, dependencies);
  const firstEpisodeWarning = state.warnings[0];
  firstEpisodeWarning.status = 'SENT';
  firstEpisodeWarning.sentAt = new Date('2024-06-01T00:00:00Z');

  const recovery = await finalizeStudentSemesterStanding({ studentId, academicYear: '2024-2025', semester: 'Winter', officialGpa: 3.6, actorId: actor }, dependencies);
  await finalizeStudentSemesterStanding({ studentId, academicYear: '2024-2025', semester: 'Spring', officialGpa: 3.8, actorId: actor }, dependencies);
  await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Winter', officialGpa: 3.8, actorId: actor }, dependencies);
  const laterEpisodeWarning = state.warnings[1];

  // MongoDB does not promise a natural order for this query. Put the newer,
  // unsent warning first to ensure selection does not depend on result order.
  ProbationWarning.find = () => query([...state.warnings].reverse());
  await correctStudentSemesterStanding({
    studentId, recordId: recovery._id, officialGpa: 3.8, expectedRevision: 1,
    reason: 'Official recovery record corrected', actorId: actor,
  }, dependencies);

  assert.equal(state.warnings.length, 2);
  assert.equal(firstEpisodeWarning.status, 'SENT');
  assert.equal(firstEpisodeWarning.sentAt.toISOString(), '2024-06-01T00:00:00.000Z');
  assert.equal(laterEpisodeWarning.status, 'CANCELLED');
  assert.equal(laterEpisodeWarning.reconciliationHistory.at(-1).action, 'CANCELLED_BEFORE_SEND');
});

test('FR-118 stale correction revisions are rejected without overwriting the latest finalized value', async () => {
  installMocks();
  const dependencies = { startSession: transactionalSession() };
  const record = await finalizeStudentSemesterStanding({ studentId, academicYear: '2025-2026', semester: 'Winter', officialGpa: 3.8, actorId: actor }, dependencies);
  await assert.rejects(correctStudentSemesterStanding({ studentId, recordId: record._id, officialGpa: 3.6, expectedRevision: 2, reason: 'stale correction', actorId: actor }, dependencies),
    (error) => error.code === 'STANDING_RECORD_CHANGED');
  assert.equal(state.standings[0].officialGpa, 3.8);
  assert.equal(state.standings[0].revision, 1);
  assert.equal(state.events.length, 1);
});
