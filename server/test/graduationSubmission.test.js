import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { checkGraduationPlan } from '../services/graduationPlanRules.js';
import { evaluateGraduationPlan, submitGraduationPlan } from '../services/graduationSubmission.js';
import { approvedExitExamForPlan } from '../services/approvedExitExam.js';
import { readActivatedGraduationAllowances } from '../services/graduationAllowances.js';
import GraduationPlan from '../models/GraduationPlan.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import { RevokedToken } from '../models/RevokedToken.js';
import router from '../routes/graduationPlanRoutes.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';

const NOW = new Date('2026-11-12T12:00:00Z');
const STUDENT = '000000000000000000000001', OWNER = '000000000000000000000002', OTHER = '000000000000000000000003', PLAN = '000000000000000000000004';
const query = value => { const q = { select: () => q, sort: () => q, populate: () => q, session: () => q, lean: async () => value, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) }; return q; };
const calendar = (year = 2026) => [
  { _id: `${year}-winter`, name: `Winter ${year}`, termStart: `${year}-09-01`, termEnd: `${year + 1}-01-31` },
  { _id: `${year}-spring`, name: `Spring ${year + 1}`, termStart: `${year + 1}-02-01`, termEnd: `${year + 1}-06-30` },
  { _id: `${year}-summer`, name: `Summer ${year + 1}`, termStart: `${year + 1}-07-01`, termEnd: `${year + 1}-08-31` },
];
const course = (courseCode, creditHours = 4, offeringSeason = 'Winter', prerequisites = []) => ({ courseCode, creditHours, offeringSeason, prerequisites });
const student = () => ({ _id: STUDENT, type: 'Advising', major: 'CS', faculty: 'MET', semester: 8, gpa: 2, standing: 'Good Academic Standing' });
const input = overrides => ({ student: student(), remaining: [course('A')], completed: [], assignments: [{ courseCode: 'A', term: 'Winter' }], academicYear: '2026-2027', calendar: calendar(), now: NOW, ...overrides });
const issues = overrides => checkGraduationPlan(input(overrides)).issues.map(item => item.code);
const draft = () => ({ _id: PLAN, student: STUDENT, createdBy: OWNER, status: 'Draft', academicYear: '2026-2027', assignments: [{ courseCode: 'A', term: 'Winter' }], updatedAt: new Date('2026-11-11T10:00:00Z') });

test('complete standard-limit plan permits the active Winter and next Spring/Summer', () => {
  assert.equal(checkGraduationPlan(input()).valid, true);
});
test('missing, duplicate-normalized, invalid and no-longer-required placements are blocked', () => {
  assert.ok(issues({ assignments: [] }).includes('UNASSIGNED_COURSE'));
  assert.ok(issues({ assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: ' a ', term: 'Spring' }] }).includes('DUPLICATE_COURSE'));
  assert.ok(issues({ assignments: [{ courseCode: 'A', term: 'Autumn' }] }).includes('INVALID_TERM'));
  assert.ok(issues({ assignments: [{ courseCode: 'B', term: 'Winter' }] }).includes('COURSE_NOT_REMAINING'));
});
test('past, skipped, missing, duplicate and invalid term windows are blocked', () => {
  assert.ok(issues({ academicYear: '2020-2021', calendar: calendar(2020) }).includes('PAST_TERM'));
  assert.ok(issues({ academicYear: '2027-2028', calendar: [...calendar(), ...calendar(2027)] }).includes('NOT_NEXT_WINDOW'));
  assert.ok(issues({ calendar: calendar().slice(0, 2) }).includes('MISSING_TERM'));
  assert.ok(issues({ calendar: [...calendar(), calendar()[0]] }).includes('AMBIGUOUS_TERM'));
  assert.ok(issues({ calendar: calendar().map(t => ({ ...t, termEnd: null })) }).includes('INVALID_WINDOW'));
});
test('seasons, prerequisites, unknown hours and unknown standard limits block submission', () => {
  assert.ok(issues({ remaining: [course('A', 4, 'Spring')] }).includes('WRONG_SEASON'));
  assert.ok(issues({ remaining: [course('A', 4, '')] }).includes('MISSING_OFFERING_SEASON'));
  assert.ok(issues({ remaining: [course('A', null)] }).includes('MISSING_CREDIT_HOURS'));
  assert.ok(issues({ remaining: [course('A', 4, 'Winter', ['B'])] }).includes('PREREQUISITE_ORDER'));
  assert.ok(issues({ student: { ...student(), semester: null } }).includes('UNKNOWN_LIMIT'));
  assert.equal(checkGraduationPlan(input({ remaining: [course('A', 4, 'Spring', ['B']), course('B')], assignments: [{ courseCode: 'A', term: 'Spring' }, { courseCode: 'B', term: 'Winter' }] })).valid, true);
});
test('approval can excuse only its one unassigned course, not another missing placement', () => {
  assert.equal(checkGraduationPlan(input({ assignments: [], approvedExitExamCourseCode: 'A' })).valid, true);
  assert.ok(issues({ assignments: [], remaining: [course('A'), course('B')], approvedExitExamCourseCode: 'A' }).includes('UNASSIGNED_COURSE'));
});
test('unknown extra hours do not block standard plans but block over-limit plans with actionable feedback', async () => {
  assert.ok((await readActivatedGraduationAllowances(student(), calendar(), { requests: { find: () => query([]) } })).every(term => term.verified && term.extraHours === 0));
  assert.equal(checkGraduationPlan(input({ checkExtraHours: true })).valid, true);
  assert.ok(issues({ remaining: [course('A', 28)], checkExtraHours: true }).includes('EXTRA_HOURS_UNVERIFIED'));
});
test('only verified activated hours for this exact term increase the limit', () => {
  const extra = { termId: '2026-winter', verified: true, extraHours: 4 };
  const request = { remaining: [course('A', 28)], checkExtraHours: true };
  assert.equal(checkGraduationPlan(input({ ...request, activatedAllowances: [extra] })).valid, true);
  assert.ok(issues({ ...request, activatedAllowances: [{ ...extra, verified: false }] }).includes('EXTRA_HOURS_UNVERIFIED'));
  assert.ok(issues({ ...request, activatedAllowances: [{ ...extra, termId: 'another-term' }] }).includes('EXTRA_HOURS_UNVERIFIED'));
  assert.ok(issues({ ...request, activatedAllowances: [{ ...extra, extraHours: 0 }] }).includes('CREDIT_LIMIT'));
});
test('probation restriction and 34-hour maximum apply despite activated extra hours', () => {
  const activation = [{ termId: '2026-winter', verified: true, extraHours: 50 }];
  assert.ok(issues({ student: { ...student(), gpa: 3.8 }, remaining: [course('A', 20)], activatedAllowances: activation, checkExtraHours: true }).includes('CREDIT_LIMIT'));
  assert.ok(issues({ remaining: [course('A', 35)], activatedAllowances: activation, checkExtraHours: true }).includes('CREDIT_LIMIT'));
});

test('evaluation reloads academic data, keeps missing curriculum blocked and ignores browser approval claims', async () => {
  let loads = 0, approvalPlan;
  const options = { now: NOW, students: { findById: () => query(student()) }, terms: { find: () => query(calendar()) }, courses: { exists: async () => true },
    plans: { findOne: () => query(draft()) }, loadHistory: async s => { loads++; s.courseRecord = { completed: [], remaining: [course('A')] }; },
    loadExitExam: async plan => { approvalPlan = plan; return null; }, loadAllowances: async () => [] };
  const submittedInput = { planId: PLAN, academicYear: '2026-2027', assignments: [], approvedExitExamCourseCode: 'A', activatedAllowances: [{ termId: '2026-winter', verified: true, extraHours: 50 }] };
  const result = await evaluateGraduationPlan(STUDENT, submittedInput, options);
  assert.equal(loads, 1); assert.equal(approvalPlan._id, PLAN);
  assert.ok(result.issues.some(issue => issue.code === 'UNASSIGNED_COURSE'));
  const unavailable = await evaluateGraduationPlan(STUDENT, submittedInput, { ...options, courses: { exists: async () => false } });
  assert.equal(unavailable.issues[0].code, 'CURRICULUM_UNAVAILABLE');
});

test('exit-exam exception requires a linked approved, decided request and exactly one latest failed course', async () => {
  let filter;
  mock.method(ExitExamRequest, 'findOne', value => { filter = value; return query({ _id: 'request', courseCode: 'A', decidedAt: NOW }); });
  try {
    const plan = draft(), remaining = [course('A'), course('B')];
    const failed = [{ courseCode: 'A', status: 'failed', academicYear: '2025-2026', term: 'Winter' }];
    assert.equal((await approvedExitExamForPlan(plan, remaining, failed)).courseCode, 'A');
    assert.equal(filter.status, 'Approved'); assert.equal(filter.graduationPlan, PLAN); assert.equal(filter.student, STUDENT); assert.equal(filter.requestedBy, OWNER);
    assert.equal(filter['decisionValidation.status'], 'ELIGIBLE');
    assert.equal(await approvedExitExamForPlan(plan, remaining, [...failed, { courseCode: 'B', status: 'failed' }]), null);
    assert.equal(await approvedExitExamForPlan(plan, remaining, [{ ...failed[0], status: 'passed' }]), null);
    ExitExamRequest.findOne.mock.mockImplementation(() => query(null));
    assert.equal(await approvedExitExamForPlan(plan, remaining, failed), null); // Pending/rejected/unlinked requests do not match.
  } finally { mock.restoreAll(); }
});

test('submission checks ownership, writes a validation snapshot and rejects invalid plans without writes', async () => {
  let persisted, filter, noticeCount = 0, capturedSession;
  const plan = draft();
  const plans = { findOne: value => { filter = value; return query(value.createdBy === OWNER ? plan : null); }, findOneAndUpdate: async (_filter, update, options) => { persisted = update.$set; capturedSession = options.session; return { ...plan, ...persisted, submissionVersion: 1 }; } };
  const request = { studentId: STUDENT, advisorId: OWNER, planId: PLAN };
  const transact = work => work({ transaction: true });
  const notify = async input => { noticeCount++; assert.equal(input.session.transaction, true); assert.equal(input.eventKey, `graduation-plan:${PLAN}:submission:1`); return { recipientCount: 1 }; };
  assert.equal((await submitGraduationPlan({ ...request, advisorId: OTHER }, { plans, transact, notify })).status, 404);
  const invalid = await submitGraduationPlan(request, { plans, transact, notify, evaluate: async () => ({ valid: false, issues: [{ code: 'UNASSIGNED_COURSE' }] }) });
  assert.equal(invalid.status, 422); assert.equal(persisted, undefined);
  const valid = await submitGraduationPlan(request, { plans, transact, notify, evaluate: async () => ({ valid: true, terms: [] }) });
  assert.equal(valid.plan.status, 'Submitted'); assert.equal(persisted.submissionValidation.valid, true); assert.ok(persisted.submittedAt instanceof Date);
  assert.equal(valid.plan.submissionVersion, 1); assert.equal(capturedSession.transaction, true); assert.equal(noticeCount, 1);
  assert.deepEqual(filter, { _id: PLAN, student: STUDENT, createdBy: OWNER });
});
test('repeated and racing submissions return the same persisted plan; changed drafts return 409', async () => {
  const request = { studentId: STUDENT, advisorId: OWNER, planId: PLAN };
  const submitted = { ...draft(), status: 'Submitted' };
  let notices = 0;
  const notify = async () => { notices++; return { recipientCount: 1 }; };
  const transact = work => work({ transaction: true });
  assert.equal((await submitGraduationPlan(request, { plans: { findOne: () => query(submitted) }, transact, notify, evaluate: async () => { throw Error('must not validate retry'); } })).plan, submitted);
  let reads = 0;
  const raced = await submitGraduationPlan(request, { plans: { findOne: () => query(++reads === 1 ? draft() : submitted), findOneAndUpdate: async () => null }, transact, notify, evaluate: async () => ({ valid: true }) });
  assert.equal(raced.plan, submitted);
  const stale = await submitGraduationPlan(request, { plans: { findOne: () => query(draft()), findOneAndUpdate: async () => null }, transact, notify, evaluate: async () => ({ valid: true }) });
  assert.equal(stale.status, 409);
  assert.equal(notices, 0, 'retried or losing submissions must not create an event');
});

test('graduation submission rolls back its status transition when coordinator notification persistence fails', async () => {
  let committed = draft();
  const plans = {
    findOne: () => query(committed),
    findOneAndUpdate: async (_filter, update) => ({ ...committed, ...update.$set, submissionVersion: committed.submissionVersion + 1 }),
  };
  const transact = async work => {
    const staged = { ...committed };
    const result = await work({ transaction: true, staged });
    committed = result.plan;
    return result;
  };
  await assert.rejects(submitGraduationPlan({ studentId: STUDENT, advisorId: OWNER, planId: PLAN }, {
    plans,
    evaluate: async () => ({ valid: true }),
    transact,
    notify: async () => { throw new Error('notification persistence failed'); },
  }), /notification persistence failed/);
  assert.equal(committed.status, 'Draft');
  assert.equal(committed.submissionVersion, undefined);
});

test('FR107 HTTP flow: role restrictions, persisted-data validation, submission lock and retry', async () => {
  let stored = draft(), remaining = [course('A')];
  let submittedEvents = 0, submittedNotifications = 0;
  let allowanceRows = [], scheduleRows = [];
  const termCalendar = calendar(2035); stored.academicYear = '2035-2036';
  const match = filter => stored && Object.entries(filter).every(([key, value]) => String(stored[key]) === String(value));
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(mongoose, 'startSession', async () => ({ withTransaction: async work => work({ transaction: true }), endSession: async () => {} }));
  mock.method(User, 'findById', id => query({ _id: id, role: 'ADVISOR', email: 'advisor@guc.edu.eg', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' }));
  mock.method(User, 'find', () => query([{ _id: '000000000000000000000099' }]));
  mock.method(ActivityEvent, 'findOne', () => query(null));
  mock.method(ActivityEvent, 'create', async ([event]) => { submittedEvents++; return [{ ...event, _id: '000000000000000000000098' }]; });
  mock.method(ActivityEvent, 'updateOne', async () => ({ matchedCount: 1 }));
  mock.method(Notification, 'findOneAndUpdate', async (_filter, update) => { submittedNotifications++; return update.$setOnInsert; });
  mock.method(Student, 'findById', () => query({ ...student(), role: 'ADVISING_STUDENT', email: 'student@student.guc.edu.eg', accountStatus: 'ACTIVE' }));
  mock.method(Student, 'findOne', () => query(student())); mock.method(Student, 'exists', async () => ({ _id: STUDENT }));
  mock.method(Course, 'exists', async () => true);
  mock.method(Course, 'find', () => query(remaining.map(c => ({ ...c, code: c.courseCode, name: c.courseCode, major: 'CS' }))));
  mock.method(CourseRecord, 'find', () => query([])); mock.method(StudentSchedule, 'findOne', () => query(null));
  mock.method(StudentSchedule, 'find', () => query(scheduleRows));
  mock.method(ExtraHoursRequest, 'find', () => query(allowanceRows));
  mock.method(CourseOffering, 'find', () => query([])); mock.method(AcademicTerm, 'find', () => query(termCalendar)); mock.method(AcademicTerm, 'findOne', () => query(null));
  mock.method(ExitExamRequest, 'findOne', () => query(null));
  mock.method(GraduationPlan, 'findOne', filter => query(match(filter) ? stored : null));
  mock.method(GraduationPlan, 'findOneAndUpdate', async (filter, update) => { if (!match(filter)) return null; stored = { ...stored, ...update.$set }; return stored; });
  mock.method(GraduationPlan, 'exists', async filter => match(filter) ? { _id: PLAN } : null);
  mock.method(GraduationPlan, 'findOneAndDelete', () => { throw Error('submitted deletion must be filtered'); });
  // The delete route itself must issue an ownership+Draft filter, even for submitted plans.
  GraduationPlan.findOneAndDelete.mock.mockImplementation(filter => query(match(filter) ? stored : null));
  const app = express(); app.use(express.json()); app.use('/plans', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (role = 'ADVISOR', id = OWNER, suffix = 'plans/' + PLAN + '/submit', method = 'POST', body = {}) => fetch(`http://127.0.0.1:${server.address().port}/plans/${STUDENT}/${suffix}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' }) }, ...(method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  });
  try {
    const context = await send('ADVISOR', OWNER, 'planning-context', 'GET');
    assert.equal(context.status, 200);
    assert.deepEqual((await context.json()).data.courseRecord.remaining.map(item => item.courseCode), ['A']);
    const feasible = await send('ADVISOR', OWNER, 'feasibility?academicYear=2035-2036&eligible=true&extraHours=100', 'GET');
    assert.equal(feasible.status, 200); assert.equal(feasible.headers.get('cache-control'), 'no-store');
    assert.equal((await feasible.json()).data.feasibility.status, 'FEASIBLE');
    assert.equal((await send('ADVISOR',OWNER,'feasibility?academicYear=bad','GET')).status,400);
    assert.equal((await send('ADVISOR',OWNER,'feasibility?academicYear=2035-2036&planId=bad','GET')).status,400);
    assert.equal((await send('ADVISOR',OTHER,`feasibility?academicYear=2035-2036&planId=${PLAN}`,'GET')).status,404);
    assert.equal((await send('ADVISING_STUDENT',STUDENT,'feasibility?academicYear=2035-2036','GET')).status,403);
    assert.equal((await send('ADVISING_STUDENT', STUDENT, 'planning-context', 'GET')).status, 403);
    assert.equal((await send('ADVISING_STUDENT', STUDENT)).status, 403);
    assert.equal((await send('ADVISOR', OTHER)).status, 404);
    remaining = [course('A'), course('B')];
    const blocked = await send('ADVISOR', OWNER, undefined, 'POST', { assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: 'Winter' }], approvedExitExamCourseCode: 'B' });
    assert.equal(blocked.status, 422); assert.equal(stored.status, 'Draft');
    assert.ok((await blocked.json()).validation.issues.some(issue => issue.courseCode === 'B'));
    remaining = [course('A')];
    assert.equal((await send()).status, 200); assert.equal(stored.status, 'Submitted');
    assert.equal(submittedEvents, 1); assert.equal(submittedNotifications, 1);
    const firstSubmittedAt = stored.submittedAt;
    assert.equal((await send()).status, 200); assert.equal(stored.submittedAt, firstSubmittedAt);
    assert.equal(submittedEvents, 1); assert.equal(submittedNotifications, 1);
    assert.equal((await send('ADVISOR', OWNER, 'drafts/' + PLAN, 'PATCH', { academicYear: stored.academicYear, assignments: [] })).status, 404);
    assert.equal((await send('ADVISOR', OWNER, 'drafts/' + PLAN, 'DELETE')).status, 404);
    // FR103 uses real history/allowance adapters on each Check plan request.
    remaining = [course('A', 24), course('B', 4)];
    scheduleRows = [{ status: 'Draft', courses: [{ courseCode: 'A' }, { courseCode: 'B' }] }];
    const placements = { academicYear: stored.academicYear, assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: 'Winter' }] };
    const check = async () => (await (await send('ADVISOR', OWNER, 'validate', 'POST', { ...placements, activatedAllowances: [{ termId: '2035-winter', verified: true, extraHours: 10 }] })).json()).data.validation;
    assert.equal((await check()).valid, false); // Browser claims cannot activate hours.
    allowanceRows = [{ _id: 'paid-request', student: STUDENT, academicTerm: '2035-winter', coordinatorDecision: 'Approved', settlementStatus: 'Unsettled', settledAt: NOW, requestedHours: 4, courses: [{ courseCode: 'B', creditHours: 4 }] }];
    assert.equal((await check()).valid, false); // Approval alone is insufficient.
    allowanceRows[0].settlementStatus = 'Deferred';
    assert.equal((await check()).valid, true);
    allowanceRows[0].settlementStatus = 'Settled';
    assert.equal((await check()).terms[0].limit, 28);
    allowanceRows[0].academicTerm = '2035-spring';
    assert.equal((await check()).valid, false); // Cannot borrow another term's allowance.
    allowanceRows[0].academicTerm = '2035-winter'; allowanceRows[0].settlementStatus = 'Refunded';
    assert.equal((await check()).valid, false);
    const refreshedContext = await send('ADVISOR', OWNER, 'planning-context', 'GET');
    assert.deepEqual((await refreshedContext.json()).data.courseRecord.remaining.map(item => item.courseCode), ['A', 'B']);
    Student.findById.mock.mockImplementation(() => { throw Error('PRIVATE_FEASIBILITY_STORAGE'); });
    const failedSearch = await send('ADVISOR',OWNER,'feasibility?academicYear=2035-2036','GET');
    assert.equal(failedSearch.status,500); const failureBody = await failedSearch.json();
    assert.equal(failureBody.error.code,'FEASIBILITY_READ_ERROR'); assert.ok(failureBody.error.hint);
    assert.ok(!JSON.stringify(failureBody).includes('PRIVATE_FEASIBILITY_STORAGE'));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); mock.restoreAll(); }
});
