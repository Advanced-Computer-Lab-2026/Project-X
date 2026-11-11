import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignAdvisingStudent, AdvisorAssignmentError } from '../services/advisorAssignment.js';

const STUDENT = '64b000000000000000000025';
const A = '64b000000000000000000023';
const B = '64b000000000000000000024';
const COORDINATOR = '64b000000000000000000021';

function fixture({ advisor = null, failEvent = false, failNotice = false, inactiveAdvisorIds = [] } = {}) {
  const state = {
    student: { _id: STUDENT, type: 'Advising', fullName: 'Leila Hassan', advisor },
    events: [], notices: [], failEvent, failNotice, nextEvent: 1, tail: Promise.resolve(),
  };
  const matches = (event, filter) => Object.entries(filter).every(([key, value]) => {
    if (key === 'details.advisorId') return event.details?.advisorId === value;
    if (value?.$in) return value.$in.includes(event[key]);
    return String(event[key] ?? '') === String(value ?? '');
  });
  const query = (run) => ({ session() { return this; }, lean: async () => run(), sort() { return this; }, then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); } });
  const StudentModel = {
    findById: () => query(() => ({ ...state.student })),
    updateOne: async (filter, update) => {
      if (String(state.student._id) !== String(filter._id) || String(state.student.advisor ?? '') !== String(filter.advisor ?? '') || state.student.type !== filter.type) return { matchedCount: 0 };
      state.student.advisor = update.$set.advisor;
      return { matchedCount: 1 };
    },
  };
  const advisorRecord = (id) => id ? { _id: id, fullName: id === A ? 'Dr. Amina Saleh' : 'Dr. Samir Nabil', email: 'advisor@guc.edu.eg' } : null;
  const UserModel = {
    findById: (id) => ({ select() { return this; }, session() { return this; }, lean: async () => advisorRecord(String(id)) }),
    findOne: (filter) => ({ select() { return this; }, session() { return this; }, lean: async () => inactiveAdvisorIds.includes(String(filter._id) ) ? null : (filter._id === A || filter._id === B ? advisorRecord(filter._id) : null) }),
  };
  const EventModel = {
    findOne: (filter) => query(() => state.events.find((event) => matches(event, filter)) || null),
    create: async ([value]) => {
      if (state.failEvent) throw new Error('simulated activity event failure');
      const event = { ...value, _id: `64b0000000000000000000${String(state.nextEvent++).padStart(2, '0')}`, createdAt: new Date() };
      state.events.push(event); return [event];
    },
    updateOne: async (filter, update) => {
      const event = state.events.find((item) => matches(item, filter));
      if (!event) return { matchedCount: 0 };
      Object.assign(event, update.$set); return { matchedCount: 1 };
    },
    updateMany: async (filter, update) => {
      const found = state.events.filter((event) => matches(event, { targetType: filter.targetType, targetId: filter.targetId, notificationStatus: filter.notificationStatus })
        && String(event.details?.advisorId ?? '') !== String(filter['details.advisorId']?.$ne ?? ''));
      found.forEach((event) => Object.assign(event, update.$set));
      return { matchedCount: found.length };
    },
  };
  const createNotice = async (values) => {
    if (state.failNotice) throw new Error('simulated notification failure');
    const identity = `${values.sourceEventId}:${values.recipientModel}:${values.recipientId}`;
    const existing = state.notices.find((item) => item.identity === identity);
    if (existing) return existing;
    const notice = { ...values, identity }; state.notices.push(notice); return notice;
  };
  const mongooseClient = {
    startSession: async () => ({
      withTransaction: async (callback) => {
        const previous = state.tail;
        let release;
        state.tail = new Promise((resolve) => { release = resolve; });
        await previous;
        const snapshot = { student: { ...state.student }, events: structuredClone(state.events), notices: structuredClone(state.notices), nextEvent: state.nextEvent };
        try { return await callback(); }
        catch (error) {
          state.student = snapshot.student; state.events = snapshot.events; state.notices = snapshot.notices; state.nextEvent = snapshot.nextEvent;
          throw error;
        } finally { release(); }
      },
      endSession: async () => {},
    }),
  };
  const assign = (advisorId, expectedAdvisorId, idempotencyKey) => assignAdvisingStudent({
    studentId: STUDENT, advisorId, expectedAdvisorId, idempotencyKey, actorId: COORDINATOR, actorRole: 'COORDINATOR',
  }, { mongooseClient, StudentModel, UserModel, EventModel, createNotice });
  return { state, assign };
}

async function expectAssignmentError(promise, code) {
  await assert.rejects(promise, (error) => error instanceof AdvisorAssignmentError && error.code === code);
}

test('concurrent identical requests commit one assignment event and one notice', async () => {
  const { state, assign } = fixture();
  const results = await Promise.all([assign(A, null, 'same-intent'), assign(A, null, 'same-intent')]);
  assert.equal(String(state.student.advisor), A); assert.equal(state.events.length, 1); assert.equal(state.notices.length, 1);
  assert.equal(results.filter((result) => result.unchanged === false).length, 1);
  assert.equal(results.filter((result) => result.unchanged === true).length, 1);
  assert.equal(state.notices[0].recipientId, A); assert.equal(state.notices[0].recipientModel, 'User');
  assert.equal(state.notices[0].relatedEntityId, STUDENT); assert.equal(state.notices[0].sourceEventId, state.events[0]._id);
  assert.equal(state.notices[0].title, 'Student assigned to you'); assert.match(state.notices[0].message, /Leila Hassan/);
});

test('concurrent conflicting assignments with the same expected advisor allow only one transition', async () => {
  const { state, assign } = fixture();
  const results = await Promise.allSettled([assign(A, null, 'to-a'), assign(B, null, 'to-b')]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.code === 'ASSIGNMENT_CHANGED').length, 1);
  assert.equal(state.events.length, 1); assert.equal(state.notices.length, 1);
});

test('stale retry A after a later B assignment cannot revert the student', async () => {
  const { state, assign } = fixture();
  await assign(A, null, 'original-to-a');
  await assign(B, A, 'new-to-b');
  await expectAssignmentError(assign(A, null, 'original-to-a'), 'ASSIGNMENT_REQUEST_SUPERSEDED');
  assert.equal(String(state.student.advisor), B); assert.deepEqual(state.notices.map((item) => item.recipientId), [A, B]);
});

test('a legitimate B to A reassignment uses a new request identity', async () => {
  const { state, assign } = fixture();
  await assign(B, null, 'to-b');
  await assign(A, B, 'new-to-a');
  assert.equal(String(state.student.advisor), A); assert.deepEqual(state.events.map((event) => event.details.advisorId), [B, A]);
});

test('old pending A notice is superseded when the student moves to B', async () => {
  const { state, assign } = fixture({ advisor: A });
  state.events.push({ _id: '64b000000000000000000099', targetType: 'Student', targetId: STUDENT, action: 'ADVISOR_ASSIGNED', notificationStatus: 'PENDING', details: { advisorId: A } });
  await assign(B, A, 'to-b');
  assert.equal(state.events[0].notificationStatus, 'SUPERSEDED');
  assert.deepEqual(state.notices.map((item) => item.recipientId), [B]);
});

test('a pending notice is retried only while that advisor remains assigned', async () => {
  const { state, assign } = fixture({ advisor: A });
  const pending = { _id: '64b000000000000000000099', targetType: 'Student', targetId: STUDENT, action: 'ADVISOR_ASSIGNED', notificationStatus: 'PENDING', details: { advisorId: A } };
  state.events.push(pending);
  const result = await assign(A, A, 'retry-pending-delivery');
  assert.equal(result.unchanged, true); assert.equal(pending.notificationStatus, 'SENT');
  assert.equal(state.notices.length, 1); assert.equal(state.notices[0].recipientId, A);
});

test('a removed current advisor cannot receive a recovered pending notice', async () => {
  const { state, assign } = fixture({ advisor: A, inactiveAdvisorIds: [A] });
  const pending = { _id: '64b000000000000000000099', targetType: 'Student', targetId: STUDENT, action: 'ADVISOR_ASSIGNED', notificationStatus: 'PENDING', details: { advisorId: A } };
  state.events.push(pending);
  await expectAssignmentError(assign(A, A, 'removed-advisor-pending'), 'ACTIVE_ADVISOR_NOT_FOUND');
  assert.equal(pending.notificationStatus, 'SUPERSEDED'); assert.equal(state.notices.length, 0);
});

test('an unchanged assignment creates no event or notification when there is no pending legacy event', async () => {
  const { state, assign } = fixture({ advisor: A });
  const result = await assign(A, A, 'unchanged-assignment');
  assert.equal(result.unchanged, true); assert.equal(state.events.length, 0); assert.equal(state.notices.length, 0);
});

test('activity event failure rolls back assignment and reports that it was not saved', async () => {
  const { state, assign } = fixture({ failEvent: true });
  await expectAssignmentError(assign(A, null, 'event-failure'), 'ASSIGNMENT_NOT_SAVED');
  assert.equal(state.student.advisor, null); assert.equal(state.events.length, 0); assert.equal(state.notices.length, 0);
});

test('notification persistence failure rolls back and exact retry recovers safely', async () => {
  const { state, assign } = fixture({ failNotice: true });
  await expectAssignmentError(assign(A, null, 'notice-failure'), 'ASSIGNMENT_NOT_SAVED');
  assert.equal(state.student.advisor, null); assert.equal(state.events.length, 0);
  state.failNotice = false;
  await assign(A, null, 'notice-failure');
  assert.equal(String(state.student.advisor), A); assert.equal(state.events.length, 1); assert.equal(state.notices.length, 1);
});

test('a request key cannot be reused for another assignment payload', async () => {
  const { state, assign } = fixture();
  await assign(A, null, 'one-key');
  await expectAssignmentError(assign(B, null, 'one-key'), 'IDEMPOTENCY_KEY_REUSED');
  assert.equal(String(state.student.advisor), A); assert.equal(state.events.length, 1);
});

test('an inactive or missing advisor is rejected without changing student or history', async () => {
  const { state, assign } = fixture();
  await expectAssignmentError(assign('64b000000000000000000099', null, 'unknown-advisor'), 'ACTIVE_ADVISOR_NOT_FOUND');
  assert.equal(state.student.advisor, null); assert.equal(state.events.length, 0); assert.equal(state.notices.length, 0);
});
