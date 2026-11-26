import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import router from '../routes/extraHoursSettlementRoutes.js';
import { getStudentFinancialHistory } from '../services/extraHoursFinancialHistory.js';

const id = number => number.toString(16).padStart(24, '0');
const STUDENT = id(1), OTHER = id(2);
const row = (index, changes = {}) => ({ _id: id(index + 10), student: STUDENT, request: id(index + 100),
  academicTerm: { _id: id(3), name: 'Winter 2026' }, method: 'WALLET', status: 'SUCCEEDED',
  amount: 2400, reference: `WAL-${index}`, attempt: 1, createdAt: '2026-11-01T00:00:00Z',
  paidAt: '2026-11-02T00:00:00Z', gatewaySessionId: 'PRIVATE_SESSION', activeKey: 'PRIVATE_KEY', ...changes });
function fixture(rows) {
  const captured = {};
  const q = { select: value => { captured.projection = value; return q; }, populate: () => q,
    sort: value => { captured.sort = value; return q; }, skip: value => { captured.skip = value; return q; }, limit: value => { captured.limit = value; return q; },
    lean: async () => rows.filter(item => item.student === captured.filter.student).slice(captured.skip, captured.skip + captured.limit) };
  return { captured, settlements: { countDocuments: async filter => rows.filter(item => item.student === filter.student).length,
    find: filter => { captured.filter = filter; return q; } } };
}

test('FR97 returns only the student’s records with stable server pagination and no sensitive payment fields', async () => {
  const deps = fixture([...Array.from({ length: 25 }, (_, index) => row(index)), row(99, { student: OTHER })]);
  const result = await getStudentFinancialHistory(STUDENT, '2', deps);
  assert.equal(result.total, 25); assert.equal(result.page, 2); assert.equal(result.pages, 2); assert.equal(result.records.length, 5);
  assert.deepEqual(deps.captured.filter, { student: STUDENT }); assert.deepEqual(deps.captured.sort, { createdAt: -1, _id: -1 });
  assert.equal(deps.captured.skip, 20); assert.equal(deps.captured.limit, 20);
  assert.ok(!JSON.stringify(result).includes('PRIVATE')); assert.equal(result.records[0].requestId, id(120));
  assert.equal((await getStudentFinancialHistory(STUDENT, '999999', deps)).page, 2);
});

test('FR97 distinguishes payment attempts, deferred outstanding charges, cancellation and refunds', async () => {
  const deps = fixture([
    row(1), row(2, { method: 'GATEWAY', status: 'FAILED', failureReason: 'Payment was declined', updatedAt: '2026-11-03' }),
    row(3, { method: 'GATEWAY', status: 'PENDING', paidAt: null }),
    row(4, { method: 'NEXT_INSTALLMENT', status: 'OUTSTANDING', paidAt: null, confirmedAt: '2026-11-04', installmentLabel: 'Winter installment 2', installmentDeadline: '2026-12-01' }),
    row(5, { status: 'CANCELLED' }), row(6, { status: 'REFUNDED' }),
  ]);
  const { records } = await getStudentFinancialHistory(STUDENT, undefined, deps);
  assert.deepEqual(records.map(item => item.statusLabel), ['Paid', 'Failed', 'Pending', 'Outstanding', 'Cancelled', 'Refunded']);
  assert.equal(records[0].settlementOption, 'Immediate Payment'); assert.equal(records[0].paymentMethod, 'Wallet');
  assert.equal(records[1].paymentMethod, 'Online payment'); assert.equal(records[1].date, '2026-11-03');
  assert.equal(records[3].settlementOption, 'Next Installment'); assert.equal(records[3].date, '2026-11-04');
  assert.equal(records[3].installmentLabel, 'Winter installment 2'); assert.equal(records[3].status, 'OUTSTANDING');
});

test('FR97 empty history is valid and malformed pagination never queries storage', async () => {
  const deps = fixture([]); const empty = await getStudentFinancialHistory(STUDENT, undefined, deps);
  assert.deepEqual(empty.records, []); assert.equal(empty.total, 0); assert.equal(empty.page, 1); assert.equal(empty.pages, 1);
  for (const input of ['0', '-1', '1.5', '', 'abc', ['1'], {}, '1000000']) {
    assert.equal((await getStudentFinancialHistory(STUDENT, input, { settlements: {} })).status, 400);
  }
});

test('FR97 reflects FR102 refunds and deferred cancellations using the reversal date', async () => {
  const deps = fixture([row(1, { status: 'REFUNDED', reversedAt: '2026-11-20', updatedAt: '2026-11-22', refundWalletTransactionId: 'PRIVATE_REFUND' }),
    row(2, { method: 'NEXT_INSTALLMENT', status: 'CANCELLED', paidAt: null, reversedAt: '2026-11-21', installmentLabel: 'Winter installment 2' })]);
  const result = await getStudentFinancialHistory(STUDENT, undefined, deps);
  assert.equal(result.records[0].statusLabel, 'Refunded'); assert.equal(result.records[0].date, '2026-11-20');
  assert.equal(result.records[1].statusLabel, 'Cancelled'); assert.equal(result.records[1].date, '2026-11-21');
  assert.equal(result.records[1].settlementOption, 'Next Installment'); assert.ok(!JSON.stringify(result).includes('PRIVATE'));
});

test('FR97 HTTP enforces role and self-only identity, returns safe errors and never permits writes', async () => {
  const oldSecret = process.env.JWT_SECRET, oldExpiry = process.env.JWT_EXPIRES_IN;
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  let role = 'ADVISING_STUDENT', storageFailure = false;
  const deps = fixture([row(1), row(2, { student: OTHER })]);
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(Student, 'findById', () => ({ select: async () => ({ _id: STUDENT, role, email: 'owner@student.guc.edu.eg', accountStatus: 'ACTIVE', authVersion: 0 }) }));
  mock.method(User, 'findById', () => ({ select: async () => ({ _id: STUDENT, role, email: 'staff@guc.edu.eg', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', authVersion: 0 }) }));
  mock.method(ExtraHoursSettlement, 'countDocuments', async filter => { if (storageFailure) throw Error('PRIVATE_DATABASE_URI'); return deps.settlements.countDocuments(filter); });
  mock.method(ExtraHoursSettlement, 'find', deps.settlements.find);
  const app = express(); app.use('/api/advising-students', router);
  app.use((_req, res) => res.status(404).json({ success: false }));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (query = '', method = 'GET', auth = true) => fetch(`http://127.0.0.1:${server.address().port}/api/advising-students/me/extra-hours-financial-history${query}`, {
    method, headers: auth ? { Authorization: 'Bearer ' + jwt.sign({ id: STUDENT, role, authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' }) } : {},
  });
  try {
    assert.equal((await send('', 'GET', false)).status, 401);
    for (role of ['NORMAL_STUDENT', 'ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) assert.equal((await send()).status, 403);
    role = 'ADVISING_STUDENT';
    const response = await send(`?studentId=${OTHER}`); assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = (await response.json()).data; assert.equal(data.total, 1); assert.equal(data.records[0].reference, 'WAL-1');
    assert.equal((await send('?page=0')).status, 400);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await send('', method)).status, 404);
    storageFailure = true; const failed = await send(); assert.equal(failed.status, 500);
    const error = await failed.json(); assert.ok(error.error.hint); assert.ok(!JSON.stringify(error).includes('PRIVATE_DATABASE_URI'));
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); mock.restoreAll();
    if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret;
    if (oldExpiry === undefined) delete process.env.JWT_EXPIRES_IN; else process.env.JWT_EXPIRES_IN = oldExpiry;
  }
});
