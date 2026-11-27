import { deriveStudentWorkflow, wasReopened } from './advisingStatus.js';

const idOf = (value) => String(value?._id ?? value ?? '');
const timeOf = (...values) => Math.max(0, ...values.map((value) => value ? new Date(value).getTime() : 0).filter(Number.isFinite));
const OPEN_SETTLEMENTS = new Set(['Unsettled', 'Pending', 'Failed', 'Cancelled']);

function studentSwapStatus(student, schedule, swaps) {
  const studentId = idOf(student._id);
  const related = swaps.filter((swap) => idOf(swap.requester) === studentId
    || (swap.status === 'Completed' && idOf(swap.completedBy) === studentId));
  const latest = related.sort((a, b) => timeOf(b.updatedAt, b.completedAt, b.withdrawnAt, b.expiredAt, b.createdAt)
    - timeOf(a.updatedAt, a.completedAt, a.withdrawnAt, a.expiredAt, a.createdAt))[0];
  const swapAt = latest ? timeOf(latest.updatedAt, latest.completedAt, latest.withdrawnAt, latest.expiredAt, latest.createdAt) : 0;
  const scheduleAt = timeOf(schedule?.updatedAt);
  // An open request remains actionable until its persisted state changes,
  // even if another workflow later touched the schedule record.
  if (latest && (latest.status === 'Open' || swapAt >= scheduleAt)) {
    return {
      status: ({ Open: 'Swap Request Open', Completed: 'Swap Completed', Withdrawn: 'Swap Withdrawn', Expired: 'Swap Expired' })[latest.status],
      blocker: latest.status === 'Open' ? 'Waiting for another eligible student to complete the group swap' : '',
      updatedAt: latest.updatedAt || latest.completedAt || latest.withdrawnAt || latest.expiredAt || latest.createdAt || null,
      openRequest: latest.status === 'Open' ? latest : null,
    };
  }
  if (schedule) return { status: 'Schedule Assigned', blocker: '', updatedAt: schedule.updatedAt || null, openRequest: null };
  return { status: 'Not Started', blocker: 'Waiting for a schedule to be assigned for this term', updatedAt: null, openRequest: null };
}

function requestView(request, { requestType, status, awaitingRole, blocksProcessing = null }) {
  return {
    id: idOf(request._id),
    requestType,
    status,
    createdAt: request.createdAt || null,
    updatedAt: request.updatedAt || request.createdAt || null,
    awaitingRole,
    ...(blocksProcessing === null ? {} : { blocksProcessing }),
  };
}

function advisingDetails(student, schedule, slotChanges, advisingRequests, extraHoursRequests, financialReversals = [], readiness = null) {
  const base = deriveStudentWorkflow(student, schedule, slotChanges.length);
  // Only mandatory-course removal has a supported generic decision route. The
  // old generic graduation/exit/extra-hours rows remain visible below as legacy
  // records for reconciliation, never as actionable requests.
  const pendingApprovals = advisingRequests.filter((request) => request.status === 'Pending' && request.requestType === 'Mandatory Course Removal');
  const legacyRequests = advisingRequests.filter((request) => request.status === 'Pending'
    && ['Graduation Plan', 'Exit Exam', 'Extra Hours'].includes(request.requestType))
    .map((request) => ({
      id: idOf(request._id), requestType: request.requestType,
      status: 'Pending legacy record', createdAt: request.createdAt || null,
      awaitingRole: 'Administrative reconciliation',
    }));
  const decisionPendingExtra = extraHoursRequests.filter((request) => request.coordinatorDecision === 'Pending');
  const awaitingSettlement = extraHoursRequests.filter((request) => request.coordinatorDecision === 'Approved'
    && OPEN_SETTLEMENTS.has(request.settlementStatus || 'Unsettled'));
  const deferred = extraHoursRequests.filter((request) => request.coordinatorDecision === 'Approved'
    && request.settlementStatus === 'Deferred');

  const requests = [];
  for (const request of slotChanges) requests.push(requestView(request, {
    requestType: 'Slot Change', status: request.status, awaitingRole: 'Advisor or Coordinator', blocksProcessing: true,
  }));
  for (const request of pendingApprovals) requests.push(requestView(request, {
    requestType: request.requestType, status: request.status, awaitingRole: 'Coordinator or Advisor', blocksProcessing: readiness?.requiredApprovalIds?.includes(idOf(request._id)) || false,
  }));
  for (const request of decisionPendingExtra) requests.push(requestView(request, {
    requestType: 'Extra Hours', status: 'Pending Approval', awaitingRole: 'Coordinator', blocksProcessing: readiness?.requiredApprovalIds?.includes(idOf(request._id)) || false,
  }));
  for (const request of awaitingSettlement) requests.push(requestView(request, {
    requestType: 'Extra Hours Settlement', status: 'Awaiting Payment Choice', awaitingRole: 'Student', blocksProcessing: readiness?.unresolvedSettlementIds?.includes(idOf(request._id)) || false,
  }));
  for (const request of deferred) requests.push(requestView(request, {
    requestType: 'Deferred extra-hours charge', status: 'Deferred to Next Installment', awaitingRole: 'Next installment', blocksProcessing: false,
  }));
  for (const reversal of financialReversals) requests.push({
    id: idOf(reversal._id), requestType: 'Financial Reversal',
    status: 'Pending Coordinator Review', createdAt: reversal.reversalRequest?.requestedAt || null,
    updatedAt: reversal.reversalRequest?.requestedAt || null, awaitingRole: 'Coordinator',
    blocksProcessing: false, requestVersion: reversal.reversalRequest?.requestVersion ?? 0,
  });

  let workflowStatus = readiness?.workflowStatus ?? base.workflowStatus;
  let blockingStep = readiness?.blockingStep ?? base.blockingStep;
  if (schedule?.status !== 'Processed') {
    if (!readiness && slotChanges.length && schedule?.status === 'Ready for Student Review') {
      workflowStatus = 'Change Request Pending';
      blockingStep = `Approve or reject ${slotChanges.length} pending slot-change request${slotChanges.length === 1 ? '' : 's'}`;
    } else if (!readiness && (pendingApprovals.length || decisionPendingExtra.length)) {
      workflowStatus = 'Pending Approval';
      const categories = [...new Set([
        ...pendingApprovals.map((request) => request.requestType),
        ...decisionPendingExtra.map(() => 'Extra Hours'),
      ])];
      blockingStep = `Coordinator decision required: ${categories.join(', ')}`;
    } else if (!readiness && awaitingSettlement.length) {
      workflowStatus = 'Awaiting Payment Choice';
      blockingStep = 'Student must choose payment or deferral for the approved extra-hours request';
    } else if (!readiness && deferred.length) {
      workflowStatus = 'Deferred to Next Installment';
      blockingStep = 'Wait for the next installment to settle deferred extra-hours charges';
    } else if (!readiness) {
      // These request-owned statuses are derived above from live request records. Do not retain stale copies.
      const liveDerived = deriveStudentWorkflow({
        ...student,
        workflowStatus: ['Pending Approval', 'Awaiting Payment Choice', 'Deferred to Next Installment', 'Change Request Pending', 'Ready to Process'].includes(student.workflowStatus)
          ? 'Draft' : student.workflowStatus,
      }, schedule, 0);
      workflowStatus = liveDerived.workflowStatus;
      blockingStep = liveDerived.blockingStep;
      if (workflowStatus === 'Reopened' && !wasReopened(schedule)) workflowStatus = 'Draft';
    }
  }

  return {
    workflowStatus,
    blockingStep,
    blockingReasons: readiness?.blockingReasons || [],
    updatedAt: timeOf(schedule?.updatedAt, ...requests.map((request) => request.updatedAt))
      ? new Date(timeOf(schedule?.updatedAt, ...requests.map((request) => request.updatedAt))) : null,
    requests,
    legacyRequests,
  };
}

export function buildCoordinatorPendingWork({
  students = [], schedules = [], swaps = [], slotChanges = [], advisingRequests = [], extraHoursRequests = [], financialReversals = [], advisors = [], readinessByStudent = new Map(),
} = {}) {
  const schedulesByStudent = new Map(schedules.map((schedule) => [idOf(schedule.student), schedule]));
  const studentsById = new Map(students.map((student) => [idOf(student._id), student]));
  const advisorsById = new Map(advisors.map((advisor) => [idOf(advisor._id), advisor]));
  const rows = students.map((student) => {
    const studentId = idOf(student._id);
    const schedule = schedulesByStudent.get(studentId) || null;
    const advisorId = idOf(student.advisor) || null;
    const assignedAdvisor = advisorId ? advisorsById.get(advisorId) : null;
    let workflow;
    if (student.type === 'Normal') {
      const swap = studentSwapStatus(student, schedule, swaps);
      const requests = swap.openRequest ? [requestView(swap.openRequest, {
        requestType: 'Whole-schedule group swap', status: 'Open', awaitingRole: 'Another eligible student',
      })] : [];
      workflow = { workflowStatus: swap.status, blockingStep: swap.blocker, updatedAt: swap.updatedAt, requests };
    } else {
      workflow = advisingDetails(student, schedule,
        slotChanges.filter((request) => idOf(request.student) === studentId && request.status === 'Pending'),
        advisingRequests.filter((request) => idOf(request.student) === studentId && request.status === 'Pending'),
        extraHoursRequests.filter((request) => idOf(request.student) === studentId),
        financialReversals.filter((request) => idOf(request.student) === studentId),
        readinessByStudent.get(studentId) || null);
    }
    return {
      id: studentId,
      studentId: student.studentId,
      fullName: student.fullName,
      email: student.email,
      type: student.type,
      major: student.major,
      semester: student.semester,
      advisor: advisorId ? { id: advisorId, fullName: assignedAdvisor?.fullName || 'Advisor unavailable' } : null,
      workflowStatus: workflow.workflowStatus,
      blockingStep: workflow.blockingStep || '',
      blockingReasons: workflow.blockingReasons || [],
      lastUpdated: workflow.updatedAt,
      pendingRequests: workflow.requests,
      legacyRequests: workflow.legacyRequests || [],
    };
  });
  return rows.sort((a, b) => (b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0)
    - (a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0) || a.fullName.localeCompare(b.fullName));
}

const typeLabel = (type) => ({ Normal: 'Normal students', Advising: 'Advising students' })[type] || type;

export function groupCoordinatorPendingWork(rows, groupBy = 'studentType') {
  const bucketMap = new Map();
  for (const row of rows) {
    const keys = groupBy === 'requestType'
      ? [...new Set(row.pendingRequests.map((request) => request.requestType))].map((type) => ({ key: type, label: type }))
      : groupBy === 'advisor'
        ? [{ key: row.advisor?.id || 'unassigned', label: row.advisor?.fullName || 'Unassigned advisor' }]
        : [{ key: row.type, label: typeLabel(row.type) }];
    const effectiveKeys = keys.length ? keys : [{ key: 'No pending request', label: 'No pending request' }];
    for (const group of effectiveKeys) {
      if (!bucketMap.has(group.key)) bucketMap.set(group.key, { ...group, studentIds: new Set(), requestCount: 0 });
      const bucket = bucketMap.get(group.key);
      bucket.studentIds.add(row.id);
      bucket.requestCount += groupBy === 'requestType'
        ? row.pendingRequests.filter((request) => request.requestType === group.key).length
        : row.pendingRequests.length;
    }
  }
  return [...bucketMap.values()].map(({ studentIds, ...group }) => ({ ...group, studentCount: studentIds.size }));
}

export function paginateCoordinatorPendingWork(rows, { page, pageSize, groupBy }) {
  const groupCounts = groupCoordinatorPendingWork(rows, groupBy);
  const start = (page - 1) * pageSize;
  const items = rows.slice(start, start + pageSize);
  const groupedPage = new Map();
  for (const row of items) {
    const keys = groupBy === 'requestType'
      ? [...new Set(row.pendingRequests.map((request) => request.requestType))].map((type) => ({ key: type, label: type }))
      : groupBy === 'advisor'
        ? [{ key: row.advisor?.id || 'unassigned', label: row.advisor?.fullName || 'Unassigned advisor' }]
        : [{ key: row.type, label: typeLabel(row.type) }];
    const effectiveKeys = keys.length ? keys : [{ key: 'No pending request', label: 'No pending request' }];
    for (const group of effectiveKeys) {
      if (!groupedPage.has(group.key)) groupedPage.set(group.key, { ...group, students: [] });
      groupedPage.get(group.key).students.push(row);
    }
  }
  return {
    groups: [...groupedPage.values()],
    groupCounts,
    total: rows.length,
    page,
    pageSize,
    hasMore: start + items.length < rows.length,
    totalPendingRequests: rows.reduce((total, row) => total + row.pendingRequests.length, 0),
    totalLegacyRecords: rows.reduce((total, row) => total + row.legacyRequests.length, 0),
  };
}

export function buildFormalAcademicYearRequests({ graduationPlans = [], exitExamRequests = [], students = [], advisors = [] } = {}) {
  const studentsById = new Map(students.map((student) => [idOf(student._id), student]));
  const advisorsById = new Map(advisors.map((advisor) => [idOf(advisor._id), advisor]));
  const rows = [
    ...graduationPlans.filter((plan) => plan.status === 'Submitted').map((plan) => ({
      id: idOf(plan._id), studentId: idOf(plan.student), academicYear: plan.academicYear,
      requestType: 'Graduation Plan', status: plan.status, requestVersion: plan.submissionVersion ?? 0,
      submittedAt: plan.submittedAt || plan.updatedAt || plan.createdAt || null,
    })),
    ...exitExamRequests.filter((request) => request.status === 'Pending').map((request) => ({
      id: idOf(request._id), studentId: idOf(request.student), academicYear: request.academicYear,
      requestType: 'Exit Exam', status: request.status, submittedAt: request.createdAt || request.updatedAt || null,
    })),
  ].map((row) => {
    const student = studentsById.get(row.studentId);
    const advisorId = student?.advisor ? idOf(student.advisor) : null;
    const advisor = advisorId ? advisorsById.get(advisorId) : null;
    return {
      id: row.id,
      student: {
        id: row.studentId,
        studentId: student?.studentId || 'Student unavailable',
        fullName: student?.fullName || 'Student record unavailable',
        type: student?.type || 'Unknown',
      },
      studentType: student?.type || 'Unknown',
      advisor: advisorId ? { id: advisorId, fullName: advisor?.fullName || 'Advisor unavailable' } : null,
      academicYear: row.academicYear,
      requestType: row.requestType,
      status: row.status,
      requestVersion: row.requestVersion,
      submittedAt: row.submittedAt,
    };
  });
  return rows.sort((a, b) => (b.submittedAt ? new Date(b.submittedAt).getTime() : 0)
    - (a.submittedAt ? new Date(a.submittedAt).getTime() : 0)
    || a.academicYear.localeCompare(b.academicYear)
    || a.student.studentId.localeCompare(b.student.studentId)
    || a.requestType.localeCompare(b.requestType)
    || a.id.localeCompare(b.id));
}

export function buildLegacyReconciliationRows({ requests = [], students = [], advisors = [] } = {}) {
  const studentsById = new Map(students.map((student) => [idOf(student._id), student]));
  const advisorsById = new Map(advisors.map((advisor) => [idOf(advisor._id), advisor]));
  return requests.filter((request) => request.status === 'Pending'
    && ['Graduation Plan', 'Exit Exam', 'Extra Hours'].includes(request.requestType))
    .map((request) => {
      const studentId = idOf(request.student);
      const student = studentsById.get(studentId);
      const advisorId = student?.advisor ? idOf(student.advisor) : null;
      const advisor = advisorId ? advisorsById.get(advisorId) : null;
      return {
        id: idOf(request._id),
        student: {
          id: studentId,
          studentId: student?.studentId || 'Student unavailable',
          fullName: student?.fullName || 'Student record unavailable',
          type: student?.type || 'Unknown',
        },
        studentType: student?.type || 'Unknown',
        advisor: advisorId ? { id: advisorId, fullName: advisor?.fullName || 'Advisor unavailable' } : null,
        requestType: request.requestType,
        status: 'Pending legacy record',
        submittedAt: request.createdAt || request.updatedAt || null,
        awaitingRole: 'Administrative reconciliation',
      };
    })
    .sort((a, b) => (b.submittedAt ? new Date(b.submittedAt).getTime() : 0)
      - (a.submittedAt ? new Date(a.submittedAt).getTime() : 0)
      || a.student.studentId.localeCompare(b.student.studentId)
      || a.requestType.localeCompare(b.requestType)
      || a.id.localeCompare(b.id));
}

export function groupFormalAcademicYearRequests(rows, groupBy = 'studentType') {
  const buckets = new Map();
  for (const row of rows) {
    const key = groupBy === 'requestType' ? row.requestType
      : groupBy === 'advisor' ? row.advisor?.id || 'unassigned'
        : row.studentType;
    const label = groupBy === 'requestType' ? row.requestType
      : groupBy === 'advisor' ? row.advisor?.fullName || 'Unassigned advisor'
        : ({ Normal: 'Normal students', Advising: 'Advising students', Unknown: 'Student unavailable' }[row.studentType] || row.studentType);
    if (!buckets.has(key)) buckets.set(key, { key, label, requests: [], studentIds: new Set() });
    const bucket = buckets.get(key);
    bucket.requests.push(row);
    bucket.studentIds.add(row.student.id);
  }
  return [...buckets.values()].map(({ studentIds, ...group }) => ({
    ...group, studentCount: studentIds.size, requestCount: group.requests.length,
  }));
}

export function paginateFormalAcademicYearRequests(rows, { page, pageSize, groupBy }) {
  const groupCounts = groupFormalAcademicYearRequests(rows, groupBy).map(({ key, label, studentCount, requestCount }) => ({
    key, label, studentCount, requestCount,
  }));
  const start = (page - 1) * pageSize;
  const items = rows.slice(start, start + pageSize);
  return {
    groups: groupFormalAcademicYearRequests(items, groupBy), groupCounts,
    totalRequests: rows.length, totalStudents: new Set(rows.map((row) => row.student.id)).size,
    page, pageSize, hasMore: start + items.length < rows.length,
  };
}
