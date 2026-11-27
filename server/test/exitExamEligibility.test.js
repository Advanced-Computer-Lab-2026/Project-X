import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { checkExitExamPlacement, exitExamCandidate } from '../services/exitExamEligibility.js';
import { checkGraduationPlan } from '../services/graduationPlanRules.js';
import { searchGraduationPlacements } from '../services/graduationPlacementSearch.js';
import { reviewExitExam } from '../services/exitExamDecision.js';
import GraduationPlan from '../models/GraduationPlan.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import CourseOffering from '../models/CourseOffering.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';
import { RevokedToken } from '../models/RevokedToken.js';
import router from '../routes/graduationPlanRoutes.js';

const NOW = new Date('2026-11-13T12:00:00Z');
const STUDENT = '000000000000000000000001', OWNER = '000000000000000000000002', OTHER = '000000000000000000000003', PLAN = '000000000000000000000004', COORD = '000000000000000000000005';
const query = value => { const q = { select: () => q, sort: () => q, populate: () => q, session: () => q, lean: async () => value, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) }; return q; };
const calendar = (year = 2026) => [
  { _id: 'winter', name: `Winter ${year}`, termStart: `${year}-09-01`, termEnd: `${year + 1}-01-31` },
  { _id: 'spring', name: `Spring ${year + 1}`, termStart: `${year + 1}-02-01`, termEnd: `${year + 1}-06-30` },
  { _id: 'summer', name: `Summer ${year + 1}`, termStart: `${year + 1}-07-01`, termEnd: `${year + 1}-08-31` },
];
const course = (courseCode, creditHours = 4, offeringSeason = 'Winter', prerequisites = []) => ({ courseCode, courseName: `${courseCode} course`, creditHours, offeringSeason, prerequisites });
const failed = code => ({ courseCode: code, status: 'failed', academicYear: '2025-2026', term: 'Winter' });
const input = overrides => ({ student: { semester: 8, gpa: 2, standing: 'Good Academic Standing' },
  remaining: [course('A', 4, 'Winter', ['B']), course('B', 4, 'Spring')], completed: [], records: [failed('A')],
  plan: { status: 'Draft', academicYear: '2026-2027', assignments: [{ courseCode: 'A', term: null }, { courseCode: 'B', term: 'Spring' }] }, calendar: calendar(), now: NOW, ...overrides });

test('only one latest failed remaining course qualifies; passed retakes and unattended do not; mandatory removals retain failed results', () => {
  const remaining = [course('A'), course('B')];
  assert.equal(exitExamCandidate(remaining, []).eligible, false);
  assert.equal(exitExamCandidate(remaining, [failed('A'), failed('B')]).eligible, false);
  assert.equal(exitExamCandidate(remaining, [{ ...failed('A'), status: 'unattended' }]).eligible, false);
  assert.equal(exitExamCandidate(remaining, [{ ...failed('A'), removalApproved: true }]).eligible, true);
  assert.equal(exitExamCandidate(remaining, [failed('A'), { ...failed('A'), status: 'passed', term: 'Spring' }]).eligible, false);
  assert.equal(exitExamCandidate(remaining, [failed('A')]).course.courseCode, 'A');
});
test('all other courses must be placed in a saved, unsubmitted, refreshed draft', () => {
  assert.equal(checkExitExamPlacement(input({ plan: null })).status, 'PLAN_REQUIRED');
  assert.equal(checkExitExamPlacement(input({ plan: { ...input().plan, status: 'Submitted' } })).status, 'PLAN_NOT_READY');
  assert.equal(checkExitExamPlacement(input({ plan: { ...input().plan, assignments: [] } })).status, 'PLAN_NOT_READY');
  assert.equal(checkExitExamPlacement(input({ plan: { ...input().plan, assignments: [{ courseCode: 'B', term: 'Spring' }, { courseCode: ' b ', term: 'Winter' }] } })).status, 'PLAN_NOT_READY');
  assert.equal(checkExitExamPlacement(input({ plan: { ...input().plan, assignments: [{ courseCode: 'B', term: 'Spring' }, { courseCode: 'old', term: 'Winter' }] } })).status, 'PLAN_NOT_READY');
});
test('rearranges other courses to disprove the previous false-positive eligibility result', () => {
  const values = input({ student: { semester: 8, gpa: 3.8, standing: 'Probation' }, remaining: [course('A'), course('B', 18, 'Winter/Spring')],
    plan: { status: 'Draft', academicYear: '2026-2027', assignments: [{ courseCode: 'B', term: 'Winter' }] } });
  const result = checkExitExamPlacement(values);
  assert.equal(result.status, 'CAN_SCHEDULE'); assert.equal(result.eligible, false);
  assert.deepEqual(result.suggestedAssignments, [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: 'Spring' }]);
  assert.equal(checkGraduationPlan({ ...values, assignments: result.suggestedAssignments, academicYear: values.plan.academicYear }).valid, true);
});
test('discovers valid prerequisite rearrangements and returns each possible failed-course term', () => {
  const values = input({ remaining: [course('A', 4, 'Spring/Summer', ['B']), course('B', 4, 'Winter/Spring')],
    plan: { status: 'Draft', academicYear: '2026-2027', assignments: [{ courseCode: 'B', term: 'Spring' }] } });
  const result = checkExitExamPlacement(values);
  assert.equal(result.status, 'CAN_SCHEDULE'); assert.deepEqual(result.availableTerms, ['Spring', 'Summer']);
  assert.equal(result.suggestedAssignments.find(x => x.courseCode === 'B').term, 'Winter');
});
test('genuine season/prerequisite obstruction qualifies when the replacement plan is otherwise valid', () => {
  const result = checkExitExamPlacement(input({ remaining: [course('A', 4, 'Winter', ['B']), course('B', 4, 'Summer')], plan: { ...input().plan, assignments: [{ courseCode: 'B', term: 'Summer' }] } }));
  assert.equal(result.eligible, true); assert.equal(result.status, 'ELIGIBLE');
  assert.equal(result.termChecks.length, 3); assert.ok(result.termChecks.every(item => item.valid === false));
});
test('unknown credit, seasons, names, prerequisites, dates and cycles never prove eligibility', () => {
  const variants = [
    { remaining: [course('A', null, 'Winter', ['B']), course('B', 4, 'Spring')] },
    { remaining: [course('A', 4, '', ['B']), course('B', 4, 'Spring')] },
    { remaining: [{ ...course('A', 4, 'Winter', ['B']), courseName: '' }, course('B', 4, 'Spring')] },
    { remaining: [course('A', 4, 'Winter', ['unknown']), course('B', 4, 'Spring')] },
    { calendar: [] }, { calendar: calendar(2020), plan: { ...input().plan, academicYear: '2020-2021' } },
    { calendar: [...calendar(), calendar()[0]] },
    { remaining: [course('A', 4, 'Winter', ['B']), course('B', 4, 'Spring', ['A'])] },
  ];
  for (const variant of variants) {
    const result = checkExitExamPlacement(input(variant));
    assert.equal(result.eligible, false); assert.equal(result.status, 'NEEDS_DATA');
  }
});
test('unknown activated extra hours produce an inconclusive result only when they could enable placement', () => {
  const values = input({ remaining: [course('A', 8, 'Summer'), course('B', 20, 'Summer')], plan: { ...input().plan, assignments: [{ courseCode: 'B', term: 'Summer' }] } });
  assert.equal(checkExitExamPlacement(values).status, 'APPROVAL_CHECK_REQUIRED');
  const activated = [{ termId: 'summer', verified: true, extraHours: 4 }];
  assert.equal(checkExitExamPlacement({ ...values, activatedAllowances: activated }).status, 'CAN_SCHEDULE');
  assert.equal(checkExitExamPlacement({ ...values, activatedAllowances: [{ termId: 'summer', verified: true, extraHours: 0 }] }).status, 'ELIGIBLE');
  assert.equal(checkExitExamPlacement({ ...values, activatedAllowances: [{ ...activated[0], verified: false }] }).status, 'APPROVAL_CHECK_REQUIRED');
});
test('an unrelated invalid replacement plan does not justify an exit exam', () => {
  const result = checkExitExamPlacement(input({ remaining: [course('A', 4, 'Winter', ['B']), course('B', 25, 'Spring')], activatedAllowances: [
    { termId: 'winter', verified: true, extraHours: 0 }, { termId: 'spring', verified: true, extraHours: 0 }, { termId: 'summer', verified: true, extraHours: 0 },
  ] }));
  assert.equal(result.eligible, false); assert.equal(result.status, 'PLAN_NOT_READY');
});
test('a bounded search stops inconclusively, never as eligible', () => {
  const result = checkExitExamPlacement(input({ maxSearchStates: 0 }));
  assert.equal(result.eligible, false); assert.equal(result.status, 'SEARCH_LIMIT');
});
test('placement search agrees with full enumeration and the plan validator on small varied curricula', () => {
  let seed = 103108;
  const next = maximum => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % maximum; };
  for (let scenario = 0; scenario < 40; scenario++) {
    const remaining = Array.from({ length: 4 }, (_, index) => {
      const seasons = ['Winter', 'Spring', 'Summer'].filter(() => next(2));
      return course(`C${index}`, 4 + next(4) * 4, (seasons.length ? seasons : ['Winter']).join('/'),
        Array.from({ length: index }, (_, prior) => `C${prior}`).filter(() => next(3) === 0));
    });
    for (const targetTerm of ['Winter', 'Spring', 'Summer']) {
      const actual = searchGraduationPlacements({ remaining, completed: [], targetCode: 'C0', targetTerm, limits: [24, 24, 24], budget: { remaining: 20000 } });
      let expected = false;
      for (let combination = 0; combination < 81; combination++) {
        let encoded = combination;
        const assignments = remaining.map(item => { const term = ['Winter', 'Spring', 'Summer'][encoded % 3]; encoded = Math.floor(encoded / 3); return { courseCode: item.courseCode, term }; });
        if (assignments[0].term !== targetTerm) continue;
        if (checkGraduationPlan({ ...input(), remaining, assignments, academicYear: '2026-2027' }).valid) { expected = true; break; }
      }
      assert.equal(actual.status === 'found', expected, `Scenario ${scenario}, target ${targetTerm}`);
      if (actual.status === 'found') assert.equal(checkGraduationPlan({ ...input(), remaining, assignments: actual.assignments, academicYear: '2026-2027' }).valid, true);
    }
  }
});
test('Coordinator approval rechecks eligibility and refuses the previous rearrangement false positive', async () => {
  const plan = { ...input().plan, _id: PLAN };
  const result = await reviewExitExam({ student: STUDENT, requestedBy: OWNER, graduationPlan: PLAN, academicYear: plan.academicYear, courseCode: 'A' }, {
    plans: { findOne: () => query(plan) }, evaluate: async () => checkExitExamPlacement(input({ remaining: [course('A'), course('B')], plan })),
  });
  assert.equal(result.eligible, false); assert.equal(result.status, 'CAN_SCHEDULE');
});

test('FR108 HTTP request enforces inputs, ownership, server eligibility, stale drafts, duplicates and safe errors', async () => {
  let catalogue = [course('A', 4, 'Winter', ['B']), course('B', 4, 'Summer')];
  let records = [failed('A')], active = false, stale = false, duplicateRace = false, storageFailure = false, saved;
  const events = [], notices = [];
  const plan = { _id: PLAN, student: STUDENT, createdBy: OWNER, status: 'Draft', academicYear: '2035-2036', updatedAt: NOW, assignments: [{ courseCode: 'B', term: 'Summer' }] };
  const match = filter => Object.entries(filter).every(([key, value]) => String(plan[key]) === String(value));
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  mock.method(mongoose, 'startSession', async () => ({ withTransaction: async work => work({ transaction: true }), endSession: async () => {} }));
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', id => query({ _id: id, role: id === COORD ? 'COORDINATOR' : 'ADVISOR', email: 'staff@guc.edu.eg', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' }));
  mock.method(User, 'find', filter => { assert.deepEqual(filter, { role: 'COORDINATOR', accountStatus: 'ACTIVE' }); return query([{ _id: COORD }]); });
  mock.method(Student, 'exists', async () => ({ _id: STUDENT }));
  mock.method(Student, 'findById', () => query({ _id: STUDENT, type: 'Advising', role: 'ADVISING_STUDENT', email: 'student@student.guc.edu.eg', accountStatus: 'ACTIVE', major: 'CS', faculty: 'MET', semester: 8, gpa: 2, standing: 'Good Academic Standing' }));
  mock.method(CourseRecord, 'find', filter => query(filter.status === 'passed' ? [] : records));
  mock.method(Course, 'find', () => query(catalogue.map(course => ({ ...course, code: course.courseCode, name: course.courseName, major: 'CS' }))));
  mock.method(CourseOffering, 'find', () => query([])); mock.method(StudentSchedule, 'findOne', () => query(null));
  mock.method(StudentSchedule, 'find', () => query([]));
  mock.method(ExtraHoursRequest, 'find', () => query([]));
  mock.method(AcademicTerm, 'findOne', () => query(null)); mock.method(AcademicTerm, 'find', () => query(calendar(2035)));
  mock.method(GraduationPlan, 'findOne', filter => query(match(filter) ? plan : null));
  mock.method(GraduationPlan, 'exists', filter => query(!stale && match(filter) ? { _id: PLAN } : null));
  mock.method(ExitExamRequest, 'exists', () => query(active ? { _id: 'active' } : null));
  mock.method(ExitExamRequest, 'findOne', () => query(null));
  mock.method(ExitExamRequest, 'create', async ([value], options) => {
    assert.ok(options.session);
    if (duplicateRace) throw Object.assign(new Error('index internals'), { code: 11000 });
    if (storageFailure) throw new Error('private database details');
    saved = value; return [{ ...value, _id: '000000000000000000000099' }];
  });
  mock.method(ActivityEvent, 'findOne', () => query(null));
  mock.method(ActivityEvent, 'create', async ([event], options) => { assert.ok(options.session); events.push(event); return [{ ...event, _id: '000000000000000000000098' }]; });
  mock.method(ActivityEvent, 'updateOne', async (_filter, _update, options) => { assert.ok(options.session); return { matchedCount: 1 }; });
  mock.method(Notification, 'findOneAndUpdate', async (_filter, update, options) => { assert.ok(options.session); notices.push(update.$setOnInsert); return update.$setOnInsert; });
  const app = express(); app.use(express.json()); app.use('/graduation-plans', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const body = { courseCode: 'A', planId: PLAN, academicYear: plan.academicYear, reason: 'The prerequisite is available only after this course’s last possible term.' };
  const send = (overrides = {}, id = OWNER, role = 'ADVISOR', method = 'POST') => fetch(`http://127.0.0.1:${server.address().port}/graduation-plans/${STUDENT}/exit-exams${method === 'GET' ? '?planId=' + PLAN : ''}`, {
    method, headers: { Authorization: 'Bearer ' + jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' }), 'Content-Type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify({ ...body, ...overrides }) } : {}),
  });
  try {
    assert.equal((await send({}, STUDENT, 'ADVISING_STUDENT')).status, 403);
    assert.equal((await send({}, COORD, 'COORDINATOR')).status, 403);
    assert.equal((await send({}, OTHER)).status, 404);
    for (const invalid of [{ reason: '' }, { reason: ' '.repeat(4) }, { reason: 'x'.repeat(2001) }, { planId: 'bad' }, { academicYear: '2035-2037' }]) assert.equal((await send(invalid)).status, 400);
    const detail = await send({}, OWNER, 'ADVISOR', 'GET');
    assert.equal(detail.status, 200); assert.equal((await detail.json()).data.eligibility.eligible, true);
    assert.equal((await send({ courseCode: 'forged' })).status, 422);
    const response = await send({ status: 'Approved', requestedBy: OTHER, eligible: true });
    assert.equal(response.status, 201); assert.equal(saved.status, 'Pending'); assert.equal(saved.requestedBy, OWNER); assert.equal(saved.student, STUDENT);
    assert.equal(saved.graduationPlan, PLAN); assert.equal(saved.courseCode, 'A'); assert.equal(saved.courseName, 'A course');
    assert.equal(saved.eligibilityEvidence.strategy, 'all-course-term-placements-v1');
    assert.equal(events[0].action, 'EXIT_EXAM_REQUEST_SUBMITTED');
    assert.equal(events[0].idempotencyKey, 'fr120:exit-exam-request:000000000000000000000099:' + STUDENT);
    assert.equal(notices[0].recipientModel, 'User');
    assert.equal(notices[0].recipientId, COORD);
    assert.equal(notices[0].relatedEntityId, '000000000000000000000099');
    active = true; assert.equal((await send()).status, 409); active = false;
    duplicateRace = true; const duplicate = await send(); assert.equal(duplicate.status, 409); assert.equal((await duplicate.json()).error.code, 'EXIT_EXAM_ALREADY_REQUESTED'); duplicateRace = false;
    stale = true; assert.equal((await send()).status, 409); stale = false;
    plan.status = 'Submitted'; assert.equal((await send()).status, 422); plan.status = 'Draft';
    assert.equal((await send({ academicYear: '2036-2037' })).status, 409);
    storageFailure = true; const error = await send(); assert.equal(error.status, 500); assert.ok(!(await error.text()).includes('private database details')); storageFailure = false;
    records = []; assert.equal((await send({ eligible: true })).status, 422); records = [failed('A')];
    catalogue = [course('A', 4, 'Spring', ['B']), course('B', 4, 'Winter/Spring')];
    assert.equal((await send({ eligible: true })).status, 422);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); mock.restoreAll(); }
});
