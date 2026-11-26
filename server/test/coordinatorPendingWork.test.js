import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCoordinatorPendingWork,
  groupCoordinatorPendingWork,
  paginateCoordinatorPendingWork,
} from '../services/coordinatorPendingWork.js';

const student = (id, type, extra = {}) => ({
  _id: id, studentId: `ID-${id}`, fullName: `Student ${id}`, email: `${id}@student.guc.edu.eg`,
  type, major: 'CS', semester: 3, advisor: null, workflowStatus: 'Not Started', blockingStep: '',
  ...extra,
});
const schedule = (studentId, status = 'Draft', extra = {}) => ({
  _id: `schedule-${studentId}`, student: studentId, academicTerm: 'term-1', status,
  courses: [{ courseCode: 'CSEN101' }], validationIssues: [], updatedAt: new Date('2026-10-01T10:00:00Z'),
  workflowHistory: [], ...extra,
});

test('FR-122 derives Normal student swap statuses from term records for both completed participants', () => {
  const students = [student('open', 'Normal'), student('requester', 'Normal'), student('completer', 'Normal'),
    student('withdrawn', 'Normal'), student('expired', 'Normal'), student('assigned', 'Normal'), student('unstarted', 'Normal')];
  const swaps = [
    { _id: 'swap-open', requester: 'open', status: 'Open', createdAt: new Date('2026-10-06'), updatedAt: new Date('2026-10-06') },
    { _id: 'swap-complete', requester: 'requester', completedBy: 'completer', status: 'Completed', createdAt: new Date('2026-10-05'), updatedAt: new Date('2026-10-07'), completedAt: new Date('2026-10-07') },
    { _id: 'swap-withdrawn', requester: 'withdrawn', status: 'Withdrawn', createdAt: new Date('2026-10-03'), updatedAt: new Date('2026-10-04') },
    { _id: 'swap-expired', requester: 'expired', status: 'Expired', createdAt: new Date('2026-10-02'), updatedAt: new Date('2026-10-08') },
  ];
  const rows = buildCoordinatorPendingWork({ students, swaps, schedules: [
    schedule('open', 'Processed', { updatedAt: new Date('2026-10-09') }),
    schedule('assigned', 'Processed'),
  ] });
  const byId = new Map(rows.map((row) => [row.id, row]));
  assert.deepEqual(['Swap Request Open', 'Swap Completed', 'Swap Completed', 'Swap Withdrawn', 'Swap Expired', 'Schedule Assigned', 'Not Started'],
    students.map(({ _id }) => byId.get(_id).workflowStatus));
  assert.match(byId.get('open').blockingStep, /another eligible student/);
  assert.equal(byId.get('open').pendingRequests[0].id, 'swap-open');
  assert.equal(byId.get('requester').pendingRequests.length, 0);
  assert.equal(byId.get('unstarted').blockingStep.length > 0, true);
});

test('FR-122 advising states use schedule, pending request and settlement records and retain every simultaneous request', () => {
  const students = [
    student('draft', 'Advising', { workflowStatus: 'Draft' }),
    student('review', 'Advising', { workflowStatus: 'Ready for Student Review' }),
    student('change', 'Advising', { workflowStatus: 'Ready for Student Review' }),
    student('approval', 'Advising', { workflowStatus: 'Ready to Process' }),
    student('settlement', 'Advising', { workflowStatus: 'Ready to Process' }),
    student('deferred', 'Advising', { workflowStatus: 'Draft' }),
    student('processed', 'Advising', { workflowStatus: 'Processed' }),
    student('reopened', 'Advising', { workflowStatus: 'Reopened' }),
    student('no-schedule', 'Advising', { workflowStatus: 'Not Started' }),
  ];
  const schedules = [
    schedule('draft'), schedule('review', 'Ready for Student Review'), schedule('change', 'Ready for Student Review'),
    schedule('approval'), schedule('settlement'), schedule('deferred'), schedule('processed', 'Processed'),
    schedule('reopened', 'Draft', { workflowHistory: [{ action: 'Reopened' }] }),
  ];
  const requests = ['Mandatory Course Removal', 'Graduation Plan', 'Exit Exam'].map((requestType, n) => ({
    _id: `approval-${n}`, student: 'approval', requestType, status: 'Pending', createdAt: new Date(`2026-10-0${n + 1}`),
  }));
  const rows = buildCoordinatorPendingWork({
    students, schedules,
    slotChanges: [{ _id: 'slot-1', student: 'change', status: 'Pending' }, { _id: 'slot-2', student: 'change', status: 'Pending' }],
    advisingRequests: requests,
    extraHoursRequests: [
      { _id: 'extra-pending', student: 'approval', coordinatorDecision: 'Pending', settlementStatus: 'Unsettled' },
      { _id: 'extra-failed', student: 'settlement', coordinatorDecision: 'Approved', settlementStatus: 'Failed' },
      { _id: 'extra-deferred', student: 'deferred', coordinatorDecision: 'Approved', settlementStatus: 'Deferred' },
    ],
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  assert.deepEqual(students.map(({ _id }) => byId.get(_id).workflowStatus), [
    'Draft', 'Ready for Student Review', 'Change Request Pending', 'Pending Approval',
    'Awaiting Payment Choice', 'Deferred to Next Installment', 'Processed', 'Reopened', 'Not Started',
  ]);
  assert.match(byId.get('change').blockingStep, /2 pending slot-change requests/);
  assert.equal(byId.get('approval').pendingRequests.length, 4);
  assert.equal(byId.get('approval').pendingRequests.some((item) => item.requestType === 'Exit Exam'), true);
  assert.equal(byId.get('approval').pendingRequests.some((item) => item.requestType === 'Graduation Plan'), true);
  assert.equal(byId.get('settlement').pendingRequests[0].status, 'Awaiting Payment Choice');
  assert.equal(byId.get('deferred').pendingRequests[0].status, 'Deferred to Next Installment');
});

test('FR-122 groups unassigned advisors and request types without losing students with multiple requests', () => {
  const students = [
    student('multi', 'Advising', { advisor: 'advisor-1', workflowStatus: 'Draft' }),
    student('normal', 'Normal'), student('none', 'Advising'),
  ];
  const rows = buildCoordinatorPendingWork({
    students,
    schedules: [schedule('multi'), schedule('none')],
    advisors: [{ _id: 'advisor-1', fullName: 'Advisor One' }],
    advisingRequests: [
      { _id: 'mandatory', student: 'multi', requestType: 'Mandatory Course Removal', status: 'Pending' },
      { _id: 'exam', student: 'multi', requestType: 'Exit Exam', status: 'Pending' },
    ],
  });
  const advisorGroups = groupCoordinatorPendingWork(rows, 'advisor');
  assert.ok(advisorGroups.some((group) => group.label === 'Advisor One' && group.studentCount === 1));
  assert.ok(advisorGroups.some((group) => group.label === 'Unassigned advisor' && group.studentCount === 2));
  const requestGroups = groupCoordinatorPendingWork(rows, 'requestType');
  assert.ok(requestGroups.some((group) => group.key === 'Mandatory Course Removal' && group.studentCount === 1 && group.requestCount === 1));
  assert.ok(requestGroups.some((group) => group.key === 'Exit Exam' && group.studentCount === 1 && group.requestCount === 1));
  assert.ok(requestGroups.some((group) => group.key === 'No pending request' && group.studentCount === 2));
});

test('FR-122 pagination is over the full student result and grouping totals stay independent of the current page', () => {
  const rows = buildCoordinatorPendingWork({ students: [
    student('a', 'Normal'), student('b', 'Advising'), student('c', 'Normal'), student('d', 'Advising'),
  ] });
  const page = paginateCoordinatorPendingWork(rows, { page: 1, pageSize: 2, groupBy: 'studentType' });
  assert.equal(page.total, 4);
  assert.equal(page.groups.reduce((sum, group) => sum + group.students.length, 0), 2);
  assert.deepEqual(page.groupCounts.map(({ key, studentCount }) => [key, studentCount]).sort(), [['Advising', 2], ['Normal', 2]]);
  assert.equal(page.hasMore, true);
  assert.equal(page.totalPendingRequests, 0);
});

test('FR-122 derives a view without mutating student workflow fields', () => {
  const source = student('safe', 'Advising', { workflowStatus: 'Pending Approval', blockingStep: 'Old stored text' });
  const before = structuredClone(source);
  const row = buildCoordinatorPendingWork({ students: [source], schedules: [schedule('safe')] })[0];
  assert.equal(row.workflowStatus, 'Draft');
  assert.deepEqual(source, before);
});

test('FR-122 does not treat an unproduced Ready to Process value as authoritative', () => {
  const students = [
    student('no-schedule', 'Advising', { workflowStatus: 'Ready to Process' }),
    student('review-ready', 'Advising', { workflowStatus: 'Ready to Process' }),
    student('draft', 'Advising', { workflowStatus: 'Ready to Process' }),
  ];
  const rows = buildCoordinatorPendingWork({
    students,
    schedules: [schedule('review-ready', 'Ready for Student Review'), schedule('draft', 'Draft')],
  });
  assert.deepEqual(rows.map(({ workflowStatus }) => workflowStatus), [
    'Draft', 'Ready for Student Review', 'Not Started',
  ]);
});
