import assert from 'node:assert/strict';
import test from 'node:test';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';
import GraduationPlan from '../models/GraduationPlan.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { User } from '../models/User.js';
import { getCoordinatorPendingWork, getCoordinatorFormalPendingWork, getCoordinatorLegacyReconciliation } from '../controllers/coordinatorPendingWorkController.js';
import adminRoutes from '../src/routes/adminRoutes.js';

const originalMethods = {
  term: AcademicTerm.findById, terms: AcademicTerm.find, students: Student.find, schedules: StudentSchedule.find,
  swaps: ScheduleSwapRequest.find, slotChanges: AdvisingSlotChangeRequest.find,
  advisingRequests: AdvisingRequest.find, extraHours: ExtraHoursRequest.find,
  users: User.find, settlements: ExtraHoursSettlement.find, plans: GraduationPlan.find, planYears: GraduationPlan.distinct,
  exitExams: ExitExamRequest.find, exitYears: ExitExamRequest.distinct, swapUpdateMany: ScheduleSwapRequest.updateMany,
};
const TERM = '64b000000000000000000001';
const STUDENT = '64b000000000000000000003';
test.afterEach(() => {
  AcademicTerm.findById = originalMethods.term; AcademicTerm.find = originalMethods.terms; Student.find = originalMethods.students;
  StudentSchedule.find = originalMethods.schedules; ScheduleSwapRequest.find = originalMethods.swaps;
  AdvisingSlotChangeRequest.find = originalMethods.slotChanges; AdvisingRequest.find = originalMethods.advisingRequests;
  ExtraHoursRequest.find = originalMethods.extraHours; User.find = originalMethods.users;
  ExtraHoursSettlement.find = originalMethods.settlements; GraduationPlan.find = originalMethods.plans;
  GraduationPlan.distinct = originalMethods.planYears; ExitExamRequest.find = originalMethods.exitExams;
  ExitExamRequest.distinct = originalMethods.exitYears;
  ScheduleSwapRequest.updateMany = originalMethods.swapUpdateMany;
});

const query = (value) => ({ select() { return this; }, lean: async () => value });
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test('FR-122 controller reads each workflow category in batches scoped to the requested term', async (t) => {
  const seen = {};
  t.mock.method(AcademicTerm, 'findById', (id) => { seen.term = id; return query({ _id: id, name: 'Fall 2026' }); });
  t.mock.method(Student, 'find', (filter) => { seen.studentFilter = filter; return query([
    { _id: STUDENT, studentId: '64-00123', fullName: 'Student One', email: 'one@student.guc.edu.eg', type: 'Normal', major: 'CS', semester: 2, advisor: null, workflowStatus: 'Not Started' },
    { _id: '64b000000000000000000004', studentId: '64-00124', fullName: 'Student Two', email: 'two@student.guc.edu.eg', type: 'Advising', major: 'CS', semester: 2, advisor: null, workflowStatus: 'Not Started' },
  ]); });
  t.mock.method(StudentSchedule, 'find', (filter) => { seen.schedule = filter; return query([]); });
  t.mock.method(ScheduleSwapRequest, 'find', (filter) => {
    if (filter.status === 'Open') { seen.expiry = filter; return { select: async () => [] }; }
    seen.swap = filter; return query([]);
  });
  t.mock.method(AdvisingSlotChangeRequest, 'find', (filter) => { seen.slot = filter; return query([]); });
  t.mock.method(AdvisingRequest, 'find', (filter) => { seen.advising = filter; return query([]); });
  t.mock.method(ExtraHoursRequest, 'find', (filter) => { seen.extra = filter; return query([]); });
  t.mock.method(ExtraHoursSettlement, 'find', (filter) => { seen.settlements = filter; return query([]); });
  t.mock.method(User, 'find', (filter) => { seen.users = filter; return query([]); });

  const res = response();
  await getCoordinatorPendingWork({ query: { academicTermId: TERM, groupBy: 'advisor', page: '1', pageSize: '25' } }, res, (error) => { throw error; });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.academicTerm.name, 'Fall 2026');
  assert.equal(res.body.data.total, 2);
  assert.equal(res.body.data.groups[0].label, 'Unassigned advisor');
  assert.deepEqual(seen.expiry, { status: 'Open', academicTerm: TERM });
  assert.deepEqual(seen.studentFilter, { type: { $in: ['Normal', 'Advising'] } });
  for (const key of ['schedule', 'swap', 'slot', 'advising', 'extra', 'settlements']) assert.equal(String(seen[key].academicTerm), TERM);
  assert.equal(seen.settlements['reversalRequest.status'], 'PENDING');
  assert.equal(seen.swap.status.$in.includes('Completed'), true);
});

test('FR-122 uses the scheduling workflow expiry check and displays a persisted expired swap', async (t) => {
  const expiredSwapId = '64b000000000000000000005';
  const expiredAt = new Date('2026-10-02T00:00:00Z');
  const updated = {};
  t.mock.method(AcademicTerm, 'findById', (id) => query({ _id: id, name: 'Fall 2026' }));
  t.mock.method(AcademicTerm, 'find', () => ({ select: async () => [{ _id: TERM, swapDeadline: new Date('2026-10-01T00:00:00Z') }] }));
  t.mock.method(Student, 'find', () => query([
    { _id: STUDENT, studentId: '64-00123', fullName: 'Student One', email: 'one@student.guc.edu.eg', type: 'Normal', major: 'CS', semester: 2, advisor: null, workflowStatus: 'Not Started' },
  ]));
  t.mock.method(ScheduleSwapRequest, 'find', (filter) => {
    if (filter.status === 'Open') return { select: async () => [{ _id: expiredSwapId, academicTerm: TERM }] };
    return query([{ _id: expiredSwapId, requester: STUDENT, academicTerm: TERM, status: 'Expired', expiredAt, updatedAt: expiredAt }]);
  });
  t.mock.method(ScheduleSwapRequest, 'updateMany', async (filter, update) => { updated.filter = filter; updated.update = update; });
  t.mock.method(StudentSchedule, 'find', () => query([]));
  t.mock.method(ExtraHoursSettlement, 'find', () => query([]));
  const res = response();
  await getCoordinatorPendingWork({ query: { academicTermId: TERM } }, res, (error) => { throw error; });
  assert.deepEqual(updated.filter, { _id: { $in: [expiredSwapId] }, status: 'Open' });
  assert.equal(updated.update.$set.status, 'Expired');
  assert.equal(res.body.data.groups[0].students[0].workflowStatus, 'Swap Expired');
  assert.equal(res.body.data.groups[0].students[0].pendingRequests.length, 0);
});

test('FR-122 rejects invalid term, pagination and grouping before reading workflow data', async (t) => {
  t.mock.method(AcademicTerm, 'findById', () => { throw new Error('Must not read an invalid term'); });
  for (const queryValue of [
    { academicTermId: 'bad' },
    { academicTermId: TERM, page: '0' },
    { academicTermId: TERM, groupBy: 'studentEmail' },
  ]) {
    const res = response();
    await getCoordinatorPendingWork({ query: queryValue }, res, (error) => { throw error; });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
  }
});

test('FR-122 route guard permits only Coordinator and Administrator roles without opening a server', () => {
  const routeLayer = adminRoutes.stack.find((layer) => layer.route?.path === '/pending-work');
  assert.ok(routeLayer, 'pending-work route is registered');
  const roleGuard = routeLayer.route.stack[0].handle;
  for (const role of ['COORDINATOR', 'ADMINISTRATOR']) {
    let advanced = false;
    const res = response();
    roleGuard({ auth: { role } }, res, () => { advanced = true; });
    assert.equal(advanced, true, `${role} reaches the controller`);
  }
  for (const role of ['ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
    let advanced = false;
    const res = response();
    roleGuard({ auth: { role } }, res, () => { advanced = true; });
    assert.equal(advanced, false, `${role} is denied`);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error.code, 'FORBIDDEN');
  }
  assert.equal(routeLayer.route.stack.length, 2, 'the route contains only the role guard and dashboard controller');
  const formalRoute = adminRoutes.stack.find((layer) => layer.route?.path === '/pending-work/formal-requests');
  assert.ok(formalRoute, 'formal academic-year request route is registered');
  for (const role of ['COORDINATOR', 'ADMINISTRATOR']) {
    let advanced = false;
    formalRoute.route.stack[0].handle({ auth: { role } }, response(), () => { advanced = true; });
    assert.equal(advanced, true);
  }
  for (const role of ['ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
    let advanced = false; const denied = response();
    formalRoute.route.stack[0].handle({ auth: { role } }, denied, () => { advanced = true; });
    assert.equal(advanced, false);
    assert.equal(denied.statusCode, 403);
  }
  const legacyRoute = adminRoutes.stack.find((layer) => layer.route?.path === '/pending-work/legacy-reconciliation');
  assert.ok(legacyRoute, 'unscoped legacy reconciliation route is registered');
  for (const role of ['COORDINATOR', 'ADMINISTRATOR']) {
    let advanced = false;
    legacyRoute.route.stack[0].handle({ auth: { role } }, response(), () => { advanced = true; });
    assert.equal(advanced, true);
  }
  for (const role of ['ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
    let advanced = false; const denied = response();
    legacyRoute.route.stack[0].handle({ auth: { role } }, denied, () => { advanced = true; });
    assert.equal(advanced, false);
    assert.equal(denied.statusCode, 403);
  }
});

test('FR-122 term endpoint includes only pending reversal settlements linked to the same student and term', async (t) => {
  const requestId = '64b000000000000000000008';
  const settlement = { _id: '64b000000000000000000009', student: STUDENT, request: requestId, academicTerm: TERM,
    status: 'SUCCEEDED', reversalRequest: { status: 'PENDING', requestedAt: new Date(), requestVersion: 2 } };
  t.mock.method(AcademicTerm, 'findById', (id) => query({ _id: id, name: 'Fall 2026' }));
  t.mock.method(Student, 'find', () => query([{ _id: STUDENT, studentId: '64-00123', fullName: 'Student One', email: 'one@student.guc.edu.eg', type: 'Advising', major: 'CS', semester: 2, advisor: null }]));
  t.mock.method(StudentSchedule, 'find', () => query([]));
  t.mock.method(ScheduleSwapRequest, 'find', () => query([]));
  t.mock.method(AdvisingSlotChangeRequest, 'find', () => query([]));
  t.mock.method(AdvisingRequest, 'find', () => query([]));
  t.mock.method(ExtraHoursRequest, 'find', (filter) => {
    if (filter._id) return query([{ _id: requestId, student: STUDENT, academicTerm: TERM, coordinatorDecision: 'Approved' }]);
    return query([]);
  });
  t.mock.method(ExtraHoursSettlement, 'find', (filter) => {
    assert.equal(filter['reversalRequest.status'], 'PENDING');
    assert.deepEqual(filter.status, { $in: ['SUCCEEDED', 'OUTSTANDING'] });
    return query([settlement, { ...settlement, _id: '64b000000000000000000010', student: '64b000000000000000000011' }]);
  });
  const res = response();
  await getCoordinatorPendingWork({ query: { academicTermId: TERM, groupBy: 'requestType' } }, res, (error) => { throw error; });
  const studentRow = res.body.data.groups.flatMap(({ students }) => students).find(({ id }) => id === STUDENT);
  assert.equal(studentRow.pendingRequests.length, 1);
  assert.equal(studentRow.pendingRequests[0].id, settlement._id);
  assert.equal(studentRow.pendingRequests[0].requestVersion, 2);
  assert.equal(studentRow.pendingRequests[0].blocksProcessing, false);
  assert.equal(res.body.data.totalPendingRequests, 1);
});

test('FR-122 formal academic-year endpoint works without a term and excludes private or decided records', async (t) => {
  const planFilters = [], exitFilters = [];
  t.mock.method(GraduationPlan, 'find', (filter) => { planFilters.push(filter); return query([
    { _id: 'plan-1', student: STUDENT, academicYear: '2026-2027', status: 'Submitted', submissionVersion: 1, submittedAt: new Date('2026-11-02') },
  ]); });
  t.mock.method(ExitExamRequest, 'find', (filter) => { exitFilters.push(filter); return query([
    { _id: 'exam-1', student: STUDENT, academicYear: '2026-2027', status: 'Pending', createdAt: new Date('2026-11-01') },
  ]); });
  t.mock.method(GraduationPlan, 'distinct', async () => ['2026-2027']);
  t.mock.method(ExitExamRequest, 'distinct', async () => ['2026-2027']);
  t.mock.method(Student, 'find', (filter) => { assert.deepEqual(filter, { _id: { $in: [STUDENT] } }); return query([
    { _id: STUDENT, studentId: '64-00123', fullName: 'Student One', type: 'Advising', advisor: null },
  ]); });
  t.mock.method(User, 'find', () => query([]));
  const res = response();
  await getCoordinatorFormalPendingWork({ query: { groupBy: 'studentType', page: '1', pageSize: '25' } }, res, (error) => { throw error; });
  assert.deepEqual(planFilters[0], { status: 'Submitted' });
  assert.deepEqual(exitFilters[0], { status: 'Pending' });
  assert.equal(res.body.data.academicYear, null);
  assert.deepEqual(res.body.data.academicYears, ['2026-2027']);
  assert.equal(res.body.data.totalRequests, 2);
  assert.equal(res.body.data.totalStudents, 1);
  assert.ok(res.body.data.groups[0].requests.every(({ status }) => ['Submitted', 'Pending'].includes(status)));
  assert.equal(JSON.stringify(res.body).includes('reason'), false);

  const filtered = response();
  await getCoordinatorFormalPendingWork({ query: { academicYear: '2026-2027', groupBy: 'advisor', page: '1', pageSize: '1' } }, filtered, (error) => { throw error; });
  assert.deepEqual(planFilters[1], { academicYear: '2026-2027', status: 'Submitted' });
  assert.deepEqual(exitFilters[1], { academicYear: '2026-2027', status: 'Pending' });
  assert.equal(filtered.body.data.totalRequests, 2);
});

test('FR-122 formal academic-year filters validate year, grouping and pagination before database reads', async (t) => {
  t.mock.method(GraduationPlan, 'find', () => { throw new Error('must not query invalid input'); });
  for (const queryValue of [
    { academicYear: '2026-2028' }, { groupBy: 'email' }, { page: '0' },
  ]) {
    const res = response();
    await getCoordinatorFormalPendingWork({ query: queryValue }, res, (error) => { throw error; });
    assert.equal(res.statusCode, 400);
  }
});

test('FR-122 unscoped legacy endpoint isolates null-term records and separates them from actionable totals', async (t) => {
  let capturedFilter;
  t.mock.method(AdvisingRequest, 'find', (filter) => {
    capturedFilter = filter;
    return query([{ _id: 'legacy', student: STUDENT, requestType: 'Graduation Plan', status: 'Pending', createdAt: new Date() }]);
  });
  t.mock.method(Student, 'find', () => query([{ _id: STUDENT, studentId: '64-00123', fullName: 'Student One', type: 'Advising', advisor: null }]));
  t.mock.method(User, 'find', () => query([]));
  const res = response();
  await getCoordinatorLegacyReconciliation({ query: { groupBy: 'requestType' } }, res, (error) => { throw error; });
  assert.deepEqual(capturedFilter, { academicTerm: null, status: 'Pending', requestType: { $in: ['Graduation Plan', 'Exit Exam', 'Extra Hours'] } });
  assert.equal(res.body.data.totalRequests, 1);
  assert.equal(res.body.data.groups[0].requests[0].status, 'Pending legacy record');
  assert.equal(JSON.stringify(res.body).includes('reason'), false);
});
