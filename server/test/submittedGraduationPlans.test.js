import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import GraduationPlan from '../models/GraduationPlan.js';
import Course from '../models/Course.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import router from '../routes/graduationPlanRoutes.js';

const OWNER = '000000000000000000000001', OTHER = '000000000000000000000002', COORD = '000000000000000000000003', ADMIN = '000000000000000000000004', STUDENT = '000000000000000000000005', NORMAL = '000000000000000000000006';
const PRIVATE = '000000000000000000000099', OTHER_PRIVATE = '000000000000000000000098';
const id = number => (1000 + number).toString(16).padStart(24, '0');
const identity = (value, name) => ({ _id: value, fullName: name, email: `${name}@guc.edu.eg`, passwordHash: 'DO_NOT_EXPOSE' });
const match = (row, filter) => Object.entries(filter).every(([key, value]) => String(row[key]?._id || row[key]) === String(value));
const clone = value => structuredClone(value);
function query(value) {
  let result = value;
  const q = { select: () => q, populate: () => q,
    sort: () => { if (Array.isArray(result)) result = [...result].sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt)); return q; },
    skip: amount => { result = result.slice(amount); return q; }, limit: amount => { result = result.slice(0, amount); return q; },
    lean: async () => clone(result), then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  }; return q;
}

test('FR110 lists and opens submitted plans with Advisor ownership, Coordinator access and draft privacy', async () => {
  let failStorage = false, removed = false;
  const student = { _id: STUDENT, studentId: '61-10001', fullName: 'Student One', advisor: OTHER, passwordHash: 'DO_NOT_EXPOSE' };
  const anotherStudent = { _id: NORMAL, studentId: '61-10002', fullName: 'Student Two' };
  const rows = Array.from({ length: 22 }, (_, index) => ({
    _id: id(index), student: index % 2 ? anotherStudent : student,
    createdBy: identity(index < 3 ? OTHER : OWNER, index < 3 ? 'Other Advisor' : 'Owner Advisor'),
    academicYear: '2026-2027', status: 'Submitted', submittedAt: new Date(Date.UTC(2026, 10, index + 1)),
    assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: null }],
    submissionValidation: { terms: [{ term: 'Winter', year: 2026, totalHours: 4, limit: 24, internal: 'DO_NOT_EXPOSE' }], exitExam: { courseCode: 'B', requestId: 'DO_NOT_EXPOSE' }, internal: 'DO_NOT_EXPOSE' },
    internal: 'DO_NOT_EXPOSE',
  }));
  rows.push({ ...clone(rows[0]), _id: PRIVATE, createdBy: identity(OWNER, 'Owner Advisor'), status: 'Draft', submittedAt: null, assignments: [{ courseCode: 'PRIVATE_COURSE', term: null }] });
  rows.push({ ...clone(rows[0]), _id: OTHER_PRIVATE, createdBy: identity(OTHER, 'Other Advisor'), status: 'Draft', assignments: [{ courseCode: 'PRIVATE_COURSE', term: null }] }); // Old submittedAt alone cannot make a draft public.
  const filters = [];
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', value => query({ _id: value, fullName: 'Staff', email: 'staff@guc.edu.eg', role: value === COORD ? 'COORDINATOR' : value === ADMIN ? 'ADMINISTRATOR' : 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: removed ? 'REMOVED' : 'ACTIVE' }));
  mock.method(Student, 'findById', value => query({ _id: value, role: value === NORMAL ? 'NORMAL_STUDENT' : 'ADVISING_STUDENT', email: 'student@student.guc.edu.eg', accountStatus: 'ACTIVE' }));
  mock.method(Student, 'exists', async () => ({ _id: STUDENT }));
  mock.method(GraduationPlan, 'countDocuments', async filter => {
    if (failStorage) throw Error('mongodb://private-credentials');
    filters.push(clone(filter)); return rows.filter(row => match(row, filter)).length;
  });
  mock.method(GraduationPlan, 'find', filter => { filters.push(clone(filter)); return query(rows.filter(row => match(row, filter))); });
  mock.method(GraduationPlan, 'findOne', filter => query(rows.find(row => match(row, filter)) || null));
  mock.method(Course, 'find', () => query([{ code: 'A', name: 'Course A', internal: 'DO_NOT_EXPOSE' }]));
  mock.method(GraduationPlan, 'create', () => { throw Error('read-only view must not create'); });
  mock.method(GraduationPlan, 'findOneAndUpdate', () => { throw Error('read-only view must not update'); });
  mock.method(GraduationPlan, 'findOneAndDelete', () => { throw Error('read-only view must not delete'); });
  const app = express(); app.use(express.json()); app.use('/plans', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (suffix, personId = OWNER, role = 'ADVISOR', method = 'GET', authenticated = true) => fetch(`http://127.0.0.1:${server.address().port}/plans${suffix}`, {
    method, headers: authenticated ? { Authorization: 'Bearer ' + jwt.sign({ id: personId, role }, process.env.JWT_SECRET, { expiresIn: '1h' }) } : {},
  });
  try {
    assert.equal((await send('/submitted', OWNER, 'ADVISOR', 'GET', false)).status, 401);
    for (const [personId, role] of [[ADMIN, 'ADMINISTRATOR'], [STUDENT, 'ADVISING_STUDENT'], [NORMAL, 'NORMAL_STUDENT']]) {
      assert.equal((await send('/submitted', personId, role)).status, 403);
      assert.equal((await send('/submitted/' + id(0), personId, role)).status, 403);
    }
    removed = true; assert.equal((await send('/submitted')).status, 403); removed = false;

    const ownResponse = await send('/submitted'); assert.equal(ownResponse.status, 200);
    assert.equal(ownResponse.headers.get('cache-control'), 'no-store');
    const own = (await ownResponse.json()).data;
    assert.equal(own.total, 19); assert.equal(own.plans.length, 19);
    assert.ok(own.plans.every(plan => plan.advisor._id === OWNER && plan.status === 'Submitted' && plan.readOnly));
    assert.ok(own.plans.some(plan => plan.student._id === STUDENT)); // Ownership is submitting Advisor, not student's current assignment.
    assert.ok(!JSON.stringify(own).includes('DO_NOT_EXPOSE')); assert.ok(!JSON.stringify(own).includes('PRIVATE_COURSE'));
    assert.ok(own.plans.every(plan => plan.assignments === undefined && plan.submissionValidation === undefined));
    assert.ok(filters.some(filter => filter.status === 'Submitted' && filter.createdBy === OWNER));

    const tampered = (await (await send(`/submitted?status=Draft&createdBy=${OTHER}&advisor=${OTHER}`)).json()).data;
    assert.equal(tampered.total, 19); assert.ok(tampered.plans.every(plan => plan.advisor._id === OWNER));
    const scoped = (await (await send(`/submitted?studentId=${STUDENT}`)).json()).data;
    assert.ok(scoped.plans.every(plan => plan.student._id === STUDENT && plan.advisor._id === OWNER));

    const first = (await (await send('/submitted', COORD, 'COORDINATOR')).json()).data;
    const second = (await (await send('/submitted?page=2', COORD, 'COORDINATOR')).json()).data;
    assert.equal(first.total, 22); assert.equal(first.plans.length, 20); assert.equal(second.plans.length, 2);
    assert.equal(new Set([...first.plans, ...second.plans].map(plan => plan._id)).size, 22);
    assert.ok([...first.plans, ...second.plans].some(plan => plan.advisor._id === OTHER));
    assert.equal(first.pages, 2);

    assert.equal((await send('/submitted/' + id(0))).status, 404); // Other Advisor's submitted plan.
    for (const [personId, role] of [[OWNER, 'ADVISOR'], [OTHER, 'ADVISOR'], [COORD, 'COORDINATOR']]) {
      assert.equal((await send('/submitted/' + PRIVATE, personId, role)).status, 404);
      assert.equal((await send('/submitted/' + OTHER_PRIVATE, personId, role)).status, 404);
    }
    const ownDraft = await send(`/${STUDENT}/drafts/${PRIVATE}`); assert.equal(ownDraft.status, 200);
    assert.equal((await send(`/${STUDENT}/drafts/${PRIVATE}`, COORD, 'COORDINATOR')).status, 403);

    const detailed = await send('/submitted/' + id(21)); assert.equal(detailed.status, 200);
    const detail = (await detailed.json()).data.plan;
    assert.equal(detail.assignments[0].courseName, 'Course A'); assert.equal(detail.assignments[0].term, 'Winter');
    assert.equal(detail.assignments[1].courseName, null); assert.equal(detail.exitExam.courseCode, 'B');
    assert.equal(detail.terms[0].totalHours, 4); assert.ok(!JSON.stringify(detail).includes('DO_NOT_EXPOSE'));
    assert.equal((await send('/submitted/' + id(0), COORD, 'COORDINATOR')).status, 200);
    rows[21].status = 'Draft'; // A later rejection/private transition must revoke direct-ID visibility.
    assert.equal((await send('/submitted/' + id(21), COORD, 'COORDINATOR')).status, 404);

    const notFound = await send('/submitted/' + 'f'.repeat(24), COORD, 'COORDINATOR');
    assert.equal(notFound.status, 404);
    for (const bad of ['/submitted/not-an-id', '/submitted?page=0', '/submitted?page=abc', '/submitted?page=1&page=2', '/submitted?studentId=bad']) {
      const invalid = await send(bad); assert.equal(invalid.status, 400); const body = await invalid.json(); assert.ok(body.error.message && body.error.hint);
    }
    for (const method of ['POST', 'PATCH', 'DELETE']) assert.equal((await send('/submitted/' + id(0), COORD, 'COORDINATOR', method)).status, 405);
    assert.equal(GraduationPlan.create.mock.callCount(), 0); assert.equal(GraduationPlan.findOneAndUpdate.mock.callCount(), 0); assert.equal(GraduationPlan.findOneAndDelete.mock.callCount(), 0);
    failStorage = true; const failure = await send('/submitted'); assert.equal(failure.status, 500);
    const failureText = await failure.text(); assert.ok(!failureText.includes('private-credentials')); assert.ok(failureText.includes('SUBMITTED_PLAN_READ_ERROR'));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); mock.restoreAll(); }
});
