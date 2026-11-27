import assert from 'node:assert/strict';
import { test } from 'node:test';
import { submitExitExamRequest } from '../services/exitExamSubmission.js';

const SESSION = { id: 'session' };
const input = {
  studentId: '000000000000000000000001', requesterId: '000000000000000000000002', requesterRole: 'ADVISOR',
  plan: { _id: '000000000000000000000003', updatedAt: new Date('2026-11-01T00:00:00Z') },
  academicYear: '2026-2027', reason: 'Course cannot be scheduled',
  eligibility: { course: { courseCode: 'CSEN101', courseName: 'Computer Science' }, termChecks: [{ term: 'Winter' }] },
};
const query = value => ({ session: () => query(value), then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) });

test('FR-120 exit-exam submission creates a durable Pending request and coordinator event in one transaction', async () => {
  const captured = { filters: [], create: null, notice: null };
  const result = await submitExitExamRequest(input, {
    transact: async work => work(SESSION),
    plans: { exists: filter => { captured.filters.push(filter); return query({ _id: input.plan._id }); } },
    requests: {
      exists: filter => { captured.filters.push(filter); return query(null); },
      create: async ([doc], options) => { captured.create = { doc, session: options.session }; return [{ ...doc, _id: '000000000000000000000004' }]; },
    },
    notify: async notice => { captured.notice = notice; return { recipientCount: 1 }; },
  });
  assert.equal(result.request.status, 'Pending');
  assert.equal(captured.create.session, SESSION);
  assert.equal(captured.notice.session, SESSION);
  assert.equal(captured.notice.eventAction, 'EXIT_EXAM_REQUEST_SUBMITTED');
  assert.equal(captured.notice.eventKey, `exit-exam-request:${result.request._id}`);
  assert.equal(captured.notice.actorRole, 'ADVISOR');
  assert.equal(captured.notice.relatedEntityId, result.request._id);
  assert.equal(captured.filters[0].status, 'Draft');
  assert.deepEqual(captured.filters[1].status, { $in: ['Pending', 'Approved'] });
});

test('FR-120 exit-exam submission does not notify if the plan changed or a request is already active', async () => {
  let notifications = 0, creates = 0;
  const shared = {
    transact: async work => work(SESSION),
    plans: { exists: () => query(null) },
    requests: { exists: () => query(null), create: async () => { creates++; return [{ _id: 'request' }]; } },
    notify: async () => { notifications++; },
  };
  assert.equal((await submitExitExamRequest(input, shared)).changed, true);
  shared.plans = { exists: () => query({ _id: input.plan._id }) };
  shared.requests = { exists: () => query({ _id: 'active' }), create: async () => { creates++; return []; } };
  assert.equal((await submitExitExamRequest(input, shared)).duplicate, true);
  assert.equal(creates, 0);
  assert.equal(notifications, 0);
});

test('FR-120 exit-exam notification failure propagates to abort request transaction', async () => {
  let callbackSession;
  await assert.rejects(submitExitExamRequest(input, {
    transact: async work => { try { return await work(SESSION); } catch (error) { callbackSession = SESSION; throw error; } },
    plans: { exists: () => query({ _id: input.plan._id }) },
    requests: { exists: () => query(null), create: async ([doc]) => [{ ...doc, _id: 'request' }] },
    notify: async () => { throw new Error('inbox unavailable'); },
  }), /inbox unavailable/);
  assert.equal(callbackSession, SESSION);
});
