import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import GraduationPlan from '../models/GraduationPlan.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import { RevokedToken } from '../models/RevokedToken.js';
import router from '../routes/graduationPlanRoutes.js';

const SELF = '000000000000000000000001', OTHER = '000000000000000000000002';
const id = number => (1000 + number).toString(16).padStart(24, '0');
const match = (row, filter) => Object.entries(filter).every(([key, value]) => String(row[key]) === String(value));
function query(value) {
  let result = value;
  const q = { select: () => q, sort: () => { if (Array.isArray(result)) result = [...result].sort((a, b) => +new Date(b.decisions.at(-1).decidedAt) - +new Date(a.decisions.at(-1).decidedAt)); return q; },
    skip: count => { result = result.slice(count); return q; }, limit: count => { result = result.slice(0, count); return q; },
    lean: async () => structuredClone(result), then: (resolve, reject) => Promise.resolve(result).then(resolve, reject) }; return q;
}
test('FR114 exposes only own accepted plans, saved details, optional notes and safe read-only responses', async () => {
  let failStorage = false, disabled = false;
  const rows = Array.from({ length: 23 }, (_, index) => ({ _id: id(index), student: SELF, createdBy: OTHER, status: 'Accepted', academicYear: '2026-2027', submissionVersion: 2,
    submittedAt: new Date('2026-11-01'), assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: null }],
    submissionValidation: { terms: [{ term: 'Winter', totalHours: 9 }] }, internal: 'PRIVATE',
    decisions: [{ submissionVersion: 1, decision: 'Rejected', note: 'PRIVATE_OLD_NOTE', decidedAt: new Date('2026-10-01'), submission: 'PRIVATE' },
      { submissionVersion: 2, decision: 'Accepted', note: index ? 'Confirmed' : '', decidedAt: new Date(Date.UTC(2026, 10, index + 1)), decidedBy: OTHER, submission: 'PRIVATE', validation: { terms: [{ term: 'Winter', year: 2026, totalHours: 4, limit: 24, internal: 'PRIVATE' }], exitExam: { courseCode: 'B', requestId: 'PRIVATE' } } }],
  }));
  rows.push({ ...structuredClone(rows[0]), _id: id(90), status: 'Draft' }, { ...structuredClone(rows[0]), _id: id(91), status: 'Submitted' }, { ...structuredClone(rows[0]), _id: id(92), student: OTHER });
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(Student, 'findById', value => query({ _id: value, role: value === id(50) ? 'NORMAL_STUDENT' : 'ADVISING_STUDENT', email: 'student@student.guc.edu.eg', accountStatus: disabled ? 'INACTIVE' : 'ACTIVE' }));
  mock.method(User, 'findById', value => query({ _id: value, role: value === id(51) ? 'COORDINATOR' : value === id(52) ? 'ADMINISTRATOR' : 'ADVISOR', email: 'staff@guc.edu.eg', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' }));
  const count = mock.method(GraduationPlan, 'countDocuments', async filter => { if (failStorage) throw Error('PRIVATE_DB_URI'); return rows.filter(row => match(row, filter)).length; });
  mock.method(GraduationPlan, 'find', filter => query(rows.filter(row => match(row, filter))));
  mock.method(GraduationPlan, 'findOne', filter => query(rows.find(row => match(row, filter)) || null));
  mock.method(Course, 'find', () => query([{ code: 'A', name: 'Course A', internal: 'PRIVATE' }]));
  const update = mock.method(GraduationPlan, 'findOneAndUpdate', () => { throw Error('read-only'); });
  const create = mock.method(GraduationPlan, 'create', () => { throw Error('read-only'); });
  const app = express(); app.use(express.json()); app.use('/plans', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (suffix = '', person = SELF, role = 'ADVISING_STUDENT', method = 'GET', auth = true) => fetch(`http://127.0.0.1:${server.address().port}/plans/accepted${suffix}`, { method,
    headers: auth ? { Authorization: 'Bearer ' + jwt.sign({ id: person, role }, process.env.JWT_SECRET, { expiresIn: '1h' }) } : {} });
  try {
    assert.equal((await send('', SELF, 'ADVISING_STUDENT', 'GET', false)).status, 401);
    for (const [person, role] of [[id(50), 'NORMAL_STUDENT'], [id(51), 'COORDINATOR'], [id(52), 'ADMINISTRATOR'], [id(53), 'ADVISOR']]) {
      assert.equal((await send('', person, role)).status, 403); assert.equal((await send('/' + id(0), person, role)).status, 403);
    }
    disabled = true; assert.equal((await send()).status, 403); disabled = false;
    const firstResponse = await send('?studentId=' + OTHER + '&status=Draft'); assert.equal(firstResponse.status, 200); assert.equal(firstResponse.headers.get('cache-control'), 'no-store');
    const first = (await firstResponse.json()).data;
    assert.equal(first.total, 23); assert.equal(first.plans.length, 20); assert.equal(first.plans[0]._id, id(22));
    assert.ok(first.plans.every(plan => plan.status === 'Accepted' && plan.readOnly)); assert.ok(!JSON.stringify(first).includes('PRIVATE'));
    assert.deepEqual(count.mock.calls[0].arguments[0], { student: SELF, status: 'Accepted' });
    const second = (await (await send('?page=2')).json()).data;
    assert.equal(second.plans.length, 3); assert.equal(new Set([...first.plans, ...second.plans].map(plan => plan._id)).size, 23);
    for (const suffix of ['/' + id(90), '/' + id(91), '/' + id(92), '/' + id(99)]) assert.equal((await send(suffix)).status, 404);
    for (const suffix of ['/bad', '?page=0', '?page=1&page=2']) { const response = await send(suffix); assert.equal(response.status, 400); assert.ok((await response.json()).error.hint); }
    const detail = (await (await send('/' + id(0))).json()).data.plan;
    assert.equal(detail.acceptanceNote, ''); assert.equal(detail.terms[0].totalHours, 4); assert.equal(detail.assignments[0].courseName, 'Course A');
    assert.equal(detail.assignments[1].courseName, null); assert.equal(detail.exitExam.courseCode, 'B'); assert.ok(!JSON.stringify(detail).includes('PRIVATE'));
    rows[24].status = 'Accepted'; assert.equal((await send('/' + id(91))).status, 200);
    rows[24].status = 'Draft'; assert.equal((await send('/' + id(91))).status, 404);
    for (const method of ['POST', 'PATCH', 'DELETE']) assert.equal((await send('/' + id(0), SELF, 'ADVISING_STUDENT', method)).status, 405);
    assert.equal(update.mock.callCount(), 0); assert.equal(create.mock.callCount(), 0);
    const empty = (await (await send('', id(60))).json()).data; assert.equal(empty.total, 0); assert.equal(empty.page, 1); assert.equal(empty.pages, 1);
    failStorage = true; const failure = await send(); assert.equal(failure.status, 500); assert.ok(!(await failure.text()).includes('PRIVATE_DB_URI'));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); mock.restoreAll(); }
});
