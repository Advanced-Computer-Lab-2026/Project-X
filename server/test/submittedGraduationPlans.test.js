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
const match = (row, filter) => Object.entries(filter).every(([key, value]) => {
  if (key === '$or') return value.some(branch => match(row, branch));
  if (value instanceof RegExp) return value.test(row[key] || '');
  if (value?.$in) return value.$in.some(id => String(id) === String(row[key]?._id || row[key]));
  if (key === 'submittedAt') return (!value.$gte || new Date(row[key]) >= value.$gte) && (!value.$lt || new Date(row[key]) < value.$lt);
  return String(row[key]?._id || row[key]) === String(value);
});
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
  mock.method(GraduationPlan, 'distinct', async (_field, filter) => [...new Set(rows.filter(row => match(row, filter)).map(row => row.createdBy._id))]);
  const advisors = [identity(OWNER, 'Owner Advisor'), identity(OTHER, 'Other Advisor')];
  mock.method(User, 'find', filter => query(advisors.filter(user => match(user, filter))));
  mock.method(Student, 'find', filter => query([student, anotherStudent].filter(value => match(value, filter))));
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
    assert.ok(filters.some(filter => filter.status.$in?.includes('Submitted') && filter.createdBy === OWNER));

    const tampered = (await (await send(`/submitted?createdBy=${OTHER}&advisor=${OTHER}`)).json()).data;
    assert.equal(tampered.total, 19); assert.ok(tampered.plans.every(plan => plan.advisor._id === OWNER));
    const scoped = (await (await send(`/submitted?studentId=${STUDENT}`)).json()).data;
    assert.ok(scoped.plans.every(plan => plan.student._id === STUDENT && plan.advisor._id === OWNER));

    const first = (await (await send('/submitted', COORD, 'COORDINATOR')).json()).data;
    const second = (await (await send('/submitted?page=2', COORD, 'COORDINATOR')).json()).data;
    assert.equal(first.total, 22); assert.equal(first.plans.length, 20); assert.equal(second.plans.length, 2);
    assert.equal(new Set([...first.plans, ...second.plans].map(plan => plan._id)).size, 22);
    assert.ok([...first.plans, ...second.plans].some(plan => plan.advisor._id === OTHER));
    assert.equal(first.pages, 2);

    // FR111 filters compose with each other and the immutable public/student scope.
    const getFiltered = async suffix => {
      const response = await send('/submitted' + suffix, COORD, 'COORDINATOR');
      assert.equal(response.status, 200); return (await response.json()).data;
    };
    // FR112 searches the required identities and composes with FR111/pagination.
    assert.equal((await getFiltered('?q=61-10001')).total, 11);
    assert.equal((await getFiltered('?q=10002')).total, 11);
    assert.equal((await getFiltered('?q=oThEr%20aDvIsOr')).total, 3);
    assert.equal((await getFiltered('?q=OTHER%20ADVISOR%40GUC.EDU.EG')).total, 3);
    assert.equal((await getFiltered('?q=%20%20Owner%20Advisor%20%20')).total, 19);
    assert.equal((await getFiltered('?q=%20%20')).total, 22);
    const searched = await getFiltered(`?q=61-10001&status=Submitted&advisorId=${OTHER}&submittedFrom=2026-11-02&submittedTo=2026-11-03&page=2`);
    assert.equal(searched.total, 1); assert.equal(searched.page, 1); assert.equal(searched.plans[0]._id, id(2));
    assert.equal((await getFiltered(`?q=61-10001&studentId=${NORMAL}`)).total, 0);
    for (const literal of ['.*', '[', '$ne', 'Unknown Advisor']) assert.equal((await getFiltered('?q=' + encodeURIComponent(literal))).total, 0);
    assert.equal((await getFiltered('?q=guc.edu.eg&page=2')).plans.length, 2);
    assert.equal((await send('/submitted?q=Other')).status, 403);
    for (const suffix of ['?q=first&q=second', '?q=' + 'x'.repeat(121), '?q=%00bad']) {
      const invalid = await send('/submitted' + suffix, COORD, 'COORDINATOR');
      assert.equal(invalid.status, 400); assert.equal((await invalid.json()).error.code, 'INVALID_PLAN_SEARCH');
    }
    // Search by a draft-only creator never reveals the private plan or its existence.
    advisors.push(identity(ADMIN, 'Draft Only Advisor'));
    rows.push({ ...clone(rows[0]), _id: id(98), createdBy: advisors.at(-1), status: 'Draft' });
    assert.equal((await getFiltered('?q=Draft%20Only')).total, 0);
    assert.equal((await getFiltered('?status=Submitted')).total, 22);
    assert.equal((await getFiltered(`?advisorId=${OTHER}`)).total, 3);
    assert.equal((await getFiltered('?submittedFrom=2026-11-02&submittedTo=2026-11-02')).total, 1);
    assert.equal((await getFiltered('?submittedTo=2026-11-03')).total, 3);
    assert.equal((await getFiltered('?submittedFrom=2026-11-21')).total, 2);
    const combined = await getFiltered(`?status=Submitted&advisorId=${OTHER}&studentId=${STUDENT}&submittedFrom=2026-11-02&submittedTo=2026-11-03&page=2`);
    assert.equal(combined.total, 1); assert.equal(combined.page, 1); assert.equal(combined.plans[0]._id, id(2));
    assert.equal((await getFiltered(`?advisorId=${'f'.repeat(24)}`)).total, 0);
    const choices = await getFiltered('/filter-options');
    assert.deepEqual(choices.statuses, ['Submitted', 'Accepted']);
    assert.deepEqual(new Set(choices.advisors.map(advisor => advisor._id)), new Set([OWNER, OTHER]));
    assert.ok(!JSON.stringify(choices).includes('DO_NOT_EXPOSE'));
    for (const suffix of ['?status=Draft', '?advisorId=bad', '?submittedFrom=2026-02-30', '?submittedTo=no', '?submittedFrom=2026-11-03&submittedTo=2026-11-01', '?status=Submitted&status=Draft', '?advisorId=' + OWNER + '&advisorId=' + OTHER, '?submittedFrom=2026-11-01&submittedFrom=2026-11-02']) {
      const response = await send('/submitted' + suffix, COORD, 'COORDINATOR');
      assert.equal(response.status, 400, suffix); const body = await response.json(); assert.ok(body.error.message && body.error.hint);
    }
    for (const suffix of ['?status=Submitted', `?advisorId=${OTHER}`, '?submittedFrom=2026-11-01', '?submittedTo=2026-11-01', '/filter-options']) assert.equal((await send('/submitted' + suffix)).status, 403);
    // Even an Advisor with only a private draft cannot appear in filter options.
    rows.push({ ...clone(rows[0]), _id: id(99), createdBy: identity(ADMIN, 'Private Advisor'), status: 'Draft' });
    assert.equal((await getFiltered('/filter-options')).advisors.length, 2);
    // Cairo midnight boundaries: include the whole selected day, exclude adjacent instants.
    const savedDates = rows.slice(0, 4).map(row => row.submittedAt);
    ['2026-11-01T21:59:59.999Z', '2026-11-01T22:00:00.000Z', '2026-11-02T21:59:59.999Z', '2026-11-02T22:00:00.000Z'].forEach((date, index) => { rows[index].submittedAt = new Date(date); });
    const boundary = await getFiltered(`?advisorId=${OTHER}&submittedFrom=2026-11-02&submittedTo=2026-11-02`);
    assert.deepEqual(new Set(boundary.plans.map(plan => plan._id)), new Set([id(1), id(2)]));
    savedDates.forEach((date, index) => { rows[index].submittedAt = date; });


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
    rows[21].status = 'Accepted';
    assert.equal((await getFiltered('?status=Accepted')).total, 1);
    assert.equal((await getFiltered('?status=Submitted')).total, 21);
    assert.equal((await getFiltered('?q=Owner%20Advisor&status=Accepted')).total, 1);
    assert.equal((await send('/submitted/' + id(21))).status, 200);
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
