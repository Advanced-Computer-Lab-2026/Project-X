import assert from 'node:assert/strict';
import test from 'node:test';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { User } from '../models/User.js';
import { getCoordinatorPendingWork } from '../controllers/coordinatorPendingWorkController.js';
import adminRoutes from '../src/routes/adminRoutes.js';

const originalMethods = {
  term: AcademicTerm.findById, terms: AcademicTerm.find, students: Student.find, schedules: StudentSchedule.find,
  swaps: ScheduleSwapRequest.find, slotChanges: AdvisingSlotChangeRequest.find,
  advisingRequests: AdvisingRequest.find, extraHours: ExtraHoursRequest.find,
  users: User.find, swapUpdateMany: ScheduleSwapRequest.updateMany,
};
const TERM = '64b000000000000000000001';
const STUDENT = '64b000000000000000000003';
test.afterEach(() => {
  AcademicTerm.findById = originalMethods.term; AcademicTerm.find = originalMethods.terms; Student.find = originalMethods.students;
  StudentSchedule.find = originalMethods.schedules; ScheduleSwapRequest.find = originalMethods.swaps;
  AdvisingSlotChangeRequest.find = originalMethods.slotChanges; AdvisingRequest.find = originalMethods.advisingRequests;
  ExtraHoursRequest.find = originalMethods.extraHours; User.find = originalMethods.users;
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
  t.mock.method(User, 'find', (filter) => { seen.users = filter; return query([]); });

  const res = response();
  await getCoordinatorPendingWork({ query: { academicTermId: TERM, groupBy: 'advisor', page: '1', pageSize: '25' } }, res, (error) => { throw error; });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.academicTerm.name, 'Fall 2026');
  assert.equal(res.body.data.total, 2);
  assert.equal(res.body.data.groups[0].label, 'Unassigned advisor');
  assert.deepEqual(seen.expiry, { status: 'Open', academicTerm: TERM });
  assert.deepEqual(seen.studentFilter, { type: { $in: ['Normal', 'Advising'] } });
  for (const key of ['schedule', 'swap', 'slot', 'advising', 'extra']) assert.equal(String(seen[key].academicTerm), TERM);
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
});
