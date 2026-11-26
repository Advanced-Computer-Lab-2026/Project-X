import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import ExitExamRequest from '../models/ExitExamRequest.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import router from '../routes/exitExamRoutes.js';

const SELF = '000000000000000000000001', OTHER = '000000000000000000000002';
const id = number => (1000 + number).toString(16).padStart(24, '0');
const match = (row, filter) => Object.entries(filter).every(([key, value]) => String(row[key]) === String(value));
function query(value) {
  let result = value;
  const q = { select: () => q, sort: () => { if (Array.isArray(result)) result = [...result].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)); return q; },
    skip: count => { result = result.slice(count); return q; }, limit: count => { result = result.slice(0, count); return q; },
    lean: async () => structuredClone(result), then: (resolve, reject) => Promise.resolve(result).then(resolve, reject) }; return q;
}
test('FR115 student ownership, all statuses, historical Advisors, refreshed response, pagination and read-only privacy', async () => {
  let failStorage = false, disabled = false;
  const rows = Array.from({ length: 23 }, (_, index) => ({ _id: id(index), student: SELF, requestedBy: index % 2 ? OTHER : id(80), courseCode: 'CSEN101', courseName: 'Course One', academicYear: '2026-2027',
    status: ['Pending', 'Approved', 'Rejected'][index % 3], createdAt: new Date(Date.UTC(2026, 10, index + 1)), decidedAt: new Date('2026-11-25'),
    responseNote: index % 3 === 0 ? 'PRIVATE_PENDING_NOTE' : index % 3 === 1 ? 'Exit exam approved' : 'Course can be repeated',
    eligibilityEvidence: 'PRIVATE_EVIDENCE', decisionValidation: 'PRIVATE_EVIDENCE', graduationPlan: 'PRIVATE_DRAFT_ID', reason: 'PRIVATE_REASON', decidedBy: 'PRIVATE_STAFF_ID' }));
  rows.push({ ...structuredClone(rows[0]), _id: id(99), student: OTHER });
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(Student, 'findById', value => query({ _id: value, role: value === id(50) ? 'NORMAL_STUDENT' : 'ADVISING_STUDENT', email: 'student@student.guc.edu.eg', accountStatus: disabled ? 'INACTIVE' : 'ACTIVE' }));
  mock.method(User, 'findById', value => query({ _id: value, role: value === id(51) ? 'COORDINATOR' : value === id(52) ? 'ADMINISTRATOR' : 'ADVISOR', email: 'staff@guc.edu.eg', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' }));
  const count = mock.method(ExitExamRequest, 'countDocuments', async filter => { if (failStorage) throw Error('PRIVATE_DB_URI'); return rows.filter(row => match(row, filter)).length; });
  mock.method(ExitExamRequest, 'find', filter => query(rows.filter(row => match(row, filter))));
  mock.method(ExitExamRequest, 'findOne', filter => { if (failStorage) throw Error('PRIVATE_DB_URI'); return query(rows.find(row => match(row, filter)) || null); });
  const update = mock.method(ExitExamRequest, 'findOneAndUpdate', () => { throw Error('read-only'); });
  const create = mock.method(ExitExamRequest, 'create', () => { throw Error('read-only'); });
  const app = express(); app.use(express.json()); app.use('/exit-exams', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (suffix = '', person = SELF, role = 'ADVISING_STUDENT', method = 'GET', auth = true) => fetch(`http://127.0.0.1:${server.address().port}/exit-exams/me${suffix}`, { method,
    headers: auth ? { Authorization: 'Bearer ' + jwt.sign({ id: person, role }, process.env.JWT_SECRET, { expiresIn: '1h' }) } : {} });
  try {
    assert.equal((await send('', SELF, 'ADVISING_STUDENT', 'GET', false)).status, 401);
    for (const [person, role] of [[id(50), 'NORMAL_STUDENT'], [id(51), 'COORDINATOR'], [id(52), 'ADMINISTRATOR'], [id(53), 'ADVISOR']]) {
      assert.equal((await send('', person, role)).status, 403); assert.equal((await send('/' + id(0), person, role)).status, 403);
    }
    disabled = true; assert.equal((await send()).status, 403); disabled = false;
    const response = await send('?studentId=' + OTHER + '&requestedBy=' + OTHER + '&status=Approved');
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const first = (await response.json()).data;
    assert.equal(first.total, 23); assert.equal(first.requests.length, 20); assert.equal(first.requests[0]._id, id(22));
    assert.deepEqual(new Set(first.requests.map(value => value.status)), new Set(['Pending', 'Approved', 'Rejected']));
    assert.deepEqual(count.mock.calls[0].arguments[0], { student: SELF }); assert.ok(!JSON.stringify(first).includes('PRIVATE'));
    const second = (await (await send('?page=2')).json()).data;
    assert.equal(second.requests.length, 3); assert.equal(new Set([...first.requests, ...second.requests].map(value => value._id)).size, 23);
    for (const index of [0, 1, 2]) {
      const detail = (await (await send('/' + id(index))).json()).data.request;
      assert.equal(detail.status, rows[index].status); assert.equal(detail.readOnly, true); assert.ok(!JSON.stringify(detail).includes('PRIVATE'));
      assert.equal(detail.responseNote, index ? rows[index].responseNote : ''); assert.equal(detail.decidedAt, index ? rows[index].decidedAt.toISOString() : null);
    }
    rows[0].status = 'Approved'; rows[0].responseNote = 'New Coordinator response';
    const refreshed = (await (await send('/' + id(0))).json()).data.request;
    assert.equal(refreshed.status, 'Approved'); assert.equal(refreshed.responseNote, 'New Coordinator response');
    for (const suffix of ['/' + id(99), '/' + id(100)]) { const missing = await send(suffix); assert.equal(missing.status, 404); assert.equal((await missing.json()).error.code, 'REQUEST_NOT_FOUND'); }
    for (const suffix of ['/bad', '?page=0', '?page=1&page=2']) { const invalid = await send(suffix); assert.equal(invalid.status, 400); assert.ok((await invalid.json()).error.hint); }
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) for (const suffix of ['', '/' + id(0), '/' + id(0) + '/decision', '/' + id(0) + '/withdraw']) assert.equal((await send(suffix, SELF, 'ADVISING_STUDENT', method)).status, 405);
    assert.equal(update.mock.callCount(), 0); assert.equal(create.mock.callCount(), 0);
    const empty = (await (await send('', id(60))).json()).data; assert.equal(empty.total, 0); assert.equal(empty.page, 1); assert.equal(empty.pages, 1);
    failStorage = true;
    for (const suffix of ['', '/' + id(0)]) { const failed = await send(suffix); assert.equal(failed.status, 500); assert.ok(!(await failed.text()).includes('PRIVATE_DB_URI')); }
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); mock.restoreAll(); }
});
