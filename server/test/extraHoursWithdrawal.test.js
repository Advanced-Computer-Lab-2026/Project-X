import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canWithdrawExtraHours, withdrawExtraHours } from '../services/extraHoursWithdrawal.js';
import { buildStatusEvents, getExtraHoursDisplayStatus } from '../services/extraHoursStatus.js';

const original = () => ({ _id: 'request', advisor: 'advisor', student: 'student', academicTerm: 'winter',
  coordinatorDecision: 'Pending', settlementStatus: 'Unsettled', settlementOption: 'None',
  courses: [{ courseCode: 'A', creditHours: 3 }], totalCost: 2400, createdAt: new Date('2026-11-01'),
  statusHistory: [{ status: 'Submitted', at: new Date('2026-11-01') }] });
const matches = (row, filter) => row && Object.entries(filter).every(([key, value]) => {
  if (value?.$in) return value.$in.some(item => item == null ? row[key] == null : row[key] === item);
  return value == null ? row[key] == null : String(row[key]) === String(value);
});
const query = value => { const q = { session: () => q, lean: async () => structuredClone(value), then: resolve => Promise.resolve(value).then(resolve) }; return q; };
function fixture(overrides = {}) {
  const state = { request: { ...original(), ...overrides }, student: { _id: 'student', pendingRequestType: 'Extra Hours', workflowStatus: 'Draft' }, writes: 0, otherPending: false, failStudent: false, beforeWrite: null };
  const requests = {
    findOne: filter => query(matches(state.request, filter) ? state.request : null),
    findOneAndUpdate: async (filter, update, options) => {
      assert.ok(options.session);
      state.beforeWrite?.();
      if (!matches(state.request, filter)) return null;
      state.writes++; Object.assign(state.request, structuredClone(update.$set));
      state.request.statusHistory.push(structuredClone(update.$push.statusHistory));
      return structuredClone(state.request);
    },
    exists: () => query(state.otherPending),
  };
  const students = { updateOne: async (filter, update, options) => {
    assert.ok(options.session);
    if (state.failStudent) throw Error('storage failure');
    if (matches(state.student, filter)) {
      if (update.$inc) for (const [key, value] of Object.entries(update.$inc)) state.student[key] = (state.student[key] || 0) + value;
      if (update.$set) Object.assign(state.student, update.$set);
      return { matchedCount: 1 };
    }
    return { matchedCount: 0 };
  } };
  let queue = Promise.resolve();
  const transact = work => {
    const operation = queue.then(async () => {
      const snapshot = structuredClone({ request: state.request, student: state.student, writes: state.writes });
      try { return await work({}); } catch (error) { Object.assign(state, snapshot); throw error; }
    });
    queue = operation.catch(() => {}); return operation;
  };
  const run = (advisorId = 'advisor') => withdrawExtraHours({ requestId: 'request', advisorId }, { requests, students, transact, now: () => new Date('2026-11-26T10:00:00Z') });
  return { state, run };
}

test('FR96 withdraws only the request, retains course/cost evidence, records actor/time and supports retries', async () => {
  const { state, run } = fixture();
  const result = await run();
  assert.equal(result.request.withdrawnBy, 'advisor'); assert.ok(result.request.withdrawnAt);
  assert.equal(state.request.coordinatorDecision, 'Pending'); assert.equal(state.request.settlementStatus, 'Unsettled');
  assert.deepEqual(state.request.courses, original().courses); assert.equal(state.request.totalCost, 2400);
  assert.equal(state.request.statusHistory.at(-1).status, 'Withdrawn'); assert.equal(state.request.statusHistory.at(-1).actorRole, 'ADVISOR');
  assert.equal(state.student.pendingRequestType, 'None'); assert.equal(state.student.workflowStatus, 'Draft');
  assert.equal(state.student.workflowRevision, 1);
  assert.equal((await run()).replay, true); assert.equal(state.writes, 1); assert.equal(state.student.workflowRevision, 1); assert.equal(state.request.statusHistory.length, 2);
});

test('FR96 blocks all decided and financial states, including inconsistent legacy pending records', async () => {
  const variants = [{ coordinatorDecision: 'Approved' }, { coordinatorDecision: 'Rejected' },
    ...['Pending', 'Deferred', 'Settled', 'Failed', 'Cancelled', 'Refunded'].map(settlementStatus => ({ settlementStatus })),
    { settledAt: new Date() }, { decidedAt: new Date() }, { settlementOption: 'Wallet' }, { settlementOption: 'Next Installment' }];
  for (const variant of variants) {
    const { run, state } = fixture(variant);
    assert.equal(canWithdrawExtraHours(state.request), false);
    assert.equal((await run()).status, 409); assert.equal(state.writes, 0);
  }
  const legacy = fixture({ settlementStatus: undefined, settlementOption: undefined });
  assert.ok((await legacy.run()).request.withdrawnAt);
});

test('FR96 hides another Advisor’s request and missing records', async () => {
  const { state, run } = fixture();
  assert.equal((await run('other')).status, 404); assert.equal(state.writes, 0);
  state.request = null; assert.equal((await run()).status, 404);
});

test('FR96 retains other pending requests and unrelated workflow markers', async () => {
  for (const otherPending of [true, false]) {
    const { state, run } = fixture(); state.otherPending = otherPending;
    state.student.pendingRequestType = otherPending ? 'Extra Hours' : 'Exit Exam';
    await run(); assert.equal(state.student.pendingRequestType, otherPending ? 'Extra Hours' : 'Exit Exam');
    assert.equal(state.student.workflowRevision, 1);
  }
});

test('FR96 rolls back withdrawal and history when student update fails; unsupported transactions never fall back', async () => {
  const { state, run } = fixture(); state.failStudent = true;
  await assert.rejects(run(), /storage failure/);
  assert.equal(state.request.withdrawnAt, undefined); assert.equal(state.request.statusHistory.length, 1); assert.equal(state.writes, 0);
  const result = await withdrawExtraHours({ requestId: 'request', advisorId: 'advisor' }, { transact: async () => { throw Object.assign(Error('unsupported'), { code: 20 }); } });
  assert.equal(result.status, 503);
});

test('FR96 concurrent withdrawals append one event; a Coordinator decision winning the race blocks withdrawal', async () => {
  const first = fixture(); const results = await Promise.all([first.run(), first.run()]);
  assert.equal(first.state.writes, 1); assert.ok(results.some(result => result.replay));
  const second = fixture(); second.state.beforeWrite = () => { second.state.request.coordinatorDecision = 'Approved'; };
  assert.equal((await second.run()).status, 409); assert.equal(second.state.request.withdrawnAt, undefined); assert.equal(second.state.writes, 0);
});

test('FR96 displays Withdrawn separately from the Coordinator decision and retains its timeline', async () => {
  const { run } = fixture(); const { request } = await run();
  assert.deepEqual(getExtraHoursDisplayStatus(request), { decision: 'Pending', settlementLabel: null, displayStatus: 'Withdrawn' });
  assert.deepEqual(buildStatusEvents(request).map(event => event.status), ['Submitted', 'Withdrawn']);
});
