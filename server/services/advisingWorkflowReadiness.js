import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import CourseRecord from '../models/CourseRecord.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { approvedExtraHoursFromRecords, calculateAllowance, isProbation, normalizeCode, selectedHoursOf } from './advisingAllowance.js';
import { getMandatoryCourses, loadAdvisingContext } from './advisingEligibility.js';
import { validateScheduleDetailed } from './advisingValidation.js';
import { assertCompleteCourses } from './schedulingRules.js';

export const OPEN_SETTLEMENT_STATUSES = new Set(['Unsettled', 'Pending', 'Failed', 'Cancelled']);

const idOf = (value) => String(value?._id ?? value ?? '');
const withSession = (query, session) => {
  if (session && typeof query?.session === 'function') query.session(session);
  return query;
};
const latestActionIsReopen = (schedule) => schedule?.status === 'Draft'
  && schedule.workflowHistory?.length > 0
  && schedule.workflowHistory[schedule.workflowHistory.length - 1].action === 'Reopened';
const normalizedCodes = (values = []) => new Set(values.map(normalizeCode).filter(Boolean));

function requestCourseCodes(request) {
  return normalizedCodes([
    request.courseCode,
    ...(request.courses || []).map((course) => course.courseCode),
    ...(request.itemizedCost || []).map((course) => course.courseCode),
  ]);
}

function scheduleDependsOnExtraHours(schedule, request, allowedHours) {
  const courses = schedule?.courses || [];
  if (courses.some((course) => idOf(course.extraHoursRequest) && idOf(course.extraHoursRequest) === idOf(request))) return true;
  if (selectedHoursOf(courses) <= (Number(allowedHours) || 0)) return false;
  const requestedCodes = requestCourseCodes(request);
  return requestedCodes.size > 0 && courses.some((course) => requestedCodes.has(normalizeCode(course.courseCode)));
}

function primaryStatus({ schedule, reopened, slotChanges, approvals, settlements, validationIssues, complete }) {
  if (schedule?.status === 'Processed') return 'Processed';
  if (slotChanges.length) return 'Change Request Pending';
  if (approvals.length) return 'Pending Approval';
  if (settlements.length) return 'Awaiting Payment Choice';
  if (!schedule) return 'Not Started';
  if (schedule.status === 'Draft') return reopened ? 'Reopened' : 'Draft';
  if (schedule.status === 'Ready for Student Review') {
    return complete && validationIssues.length === 0 ? 'Ready to Process' : 'Ready for Student Review';
  }
  return 'Draft';
}

function statusMessage(status, reasons) {
  if (reasons.length) return reasons.join(' ');
  if (status === 'Not Started') return 'Create the advising draft schedule.';
  if (status === 'Draft') return 'Complete and validate the draft schedule, then mark it ready for student review.';
  if (status === 'Reopened') return 'Complete and validate the reopened draft, then mark it ready for student review.';
  if (status === 'Ready for Student Review') return 'The schedule is visible to the student for review.';
  if (status === 'Ready to Process') return '';
  return '';
}

function isRequiredRemovalApproval(request, missingMandatoryCodes) {
  return request.requestType === 'Mandatory Course Removal'
    && request.status === 'Pending'
    && request.courseCode
    && missingMandatoryCodes.has(normalizeCode(request.courseCode));
}

function assessSchedule({ student, schedule, context, slotChanges, advisingRequests, extraHoursRequests }) {
  const blockers = [];
  const validationIssues = [];
  if (['Draft', 'Ready for Student Review'].includes(schedule?.status)) {
    if (schedule.status === 'Ready for Student Review' && schedule.complete !== true) validationIssues.push({ message: 'The schedule is not marked complete.' });
    if (schedule.status === 'Ready for Student Review') {
      try {
        assertCompleteCourses(schedule.courses || []);
      } catch (error) {
        validationIssues.push({ message: `The schedule is incomplete: ${error.message}` });
      }
    }
    validationIssues.push(...(context ? [] : [{ message: 'The student or academic term could not be loaded for validation.' }]));
    if (context) validationIssues.push(...(context.validationIssues || []));
  }

  const linkedPendingSlotChanges = slotChanges.filter((request) => request.status === 'Pending'
    && idOf(request.schedule) === idOf(schedule));
  const inconsistentSlotChanges = linkedPendingSlotChanges.filter((request) => (
    idOf(request.student) !== idOf(schedule?.student)
    || idOf(request.academicTerm) !== idOf(schedule?.academicTerm)
  ));
  const pendingSlotChanges = linkedPendingSlotChanges.filter((request) => !inconsistentSlotChanges.includes(request));
  if (schedule?.status === 'Ready for Student Review' && linkedPendingSlotChanges.length) {
    if (pendingSlotChanges.length) {
      blockers.push(`${pendingSlotChanges.length} slot-change request${pendingSlotChanges.length === 1 ? ' is' : 's are'} still pending.`);
    }
    if (inconsistentSlotChanges.length) {
      blockers.push('A pending slot-change request has inconsistent student or term references and requires staff review.');
    }
  }

  const mandatoryCodes = new Set();
  if (context && schedule) {
    const selectedCodes = normalizedCodes((schedule.courses || []).map((course) => course.courseCode));
    for (const course of getMandatoryCourses(context, selectedCodes)) {
      if (!course.selected) mandatoryCodes.add(normalizeCode(course.courseCode));
    }
  }
  const requiredApprovals = advisingRequests.filter((request) => isRequiredRemovalApproval(request, mandatoryCodes));
  const allowedHours = context?.allowedHours ?? calculateAllowance(student || {}).allowedHours ?? 0;
  const requiredExtraRequests = extraHoursRequests.filter((request) => scheduleDependsOnExtraHours(schedule, request, allowedHours));
  const pendingExtraApproval = requiredExtraRequests.filter((request) => request.coordinatorDecision === 'Pending');
  const unresolvedSettlements = requiredExtraRequests.filter((request) => request.coordinatorDecision === 'Approved'
    && OPEN_SETTLEMENT_STATUSES.has(request.settlementStatus || 'Unsettled'));
  const pendingLegacyExtra = advisingRequests.filter((request) => request.requestType === 'Extra Hours'
    && request.status === 'Pending'
    && request.courseCode
    && selectedHoursOf(schedule?.courses || []) > (Number(allowedHours) || 0)
    && (schedule?.courses || []).some((course) => normalizeCode(course.courseCode) === normalizeCode(request.courseCode)));

  for (const request of [...requiredApprovals, ...pendingExtraApproval, ...pendingLegacyExtra]) {
    const label = request.requestType || 'Extra Hours';
    blockers.push(`Coordinator approval for ${label} is still pending.`);
  }
  for (const request of unresolvedSettlements) {
    blockers.push('The student has not completed the required payment or deferral choice for extra hours.');
  }
  for (const issue of validationIssues) blockers.push(issue.message);

  const uniqueBlockers = [...new Set(blockers)];
  const reopened = latestActionIsReopen(schedule);
  const workflowStatus = primaryStatus({
    schedule, reopened, slotChanges: linkedPendingSlotChanges,
    approvals: [...requiredApprovals, ...pendingExtraApproval, ...pendingLegacyExtra],
    settlements: unresolvedSettlements, validationIssues, complete: schedule?.complete === true,
  });
  const canProcess = schedule?.status === 'Ready for Student Review'
    && schedule.complete === true
    && validationIssues.length === 0
    && linkedPendingSlotChanges.length === 0
    && requiredApprovals.length === 0
    && pendingExtraApproval.length === 0
    && pendingLegacyExtra.length === 0
    && unresolvedSettlements.length === 0;

  return {
    workflowStatus,
    blockingStep: statusMessage(workflowStatus, uniqueBlockers),
    blockingReasons: uniqueBlockers,
    canProcess,
    updatedAt: schedule?.updatedAt || null,
    validationIssues,
    pendingSlotChangeCount: pendingSlotChanges.length,
    inconsistentSlotChangeCount: inconsistentSlotChanges.length,
    requiredApprovalCount: requiredApprovals.length + pendingExtraApproval.length + pendingLegacyExtra.length,
    unresolvedSettlementCount: unresolvedSettlements.length,
    requiredApprovalIds: [...requiredApprovals, ...pendingExtraApproval, ...pendingLegacyExtra].map((request) => idOf(request._id)),
    unresolvedSettlementIds: unresolvedSettlements.map((request) => idOf(request._id)),
    deferredExtraHours: requiredExtraRequests.filter((request) => request.coordinatorDecision === 'Approved' && request.settlementStatus === 'Deferred'),
  };
}

export function assessScheduleReadiness(input = {}) {
  return assessSchedule({ slotChanges: [], advisingRequests: [], extraHoursRequests: [], ...input });
}

// Batch term data once, then derive each student's state. Callers can supply
// already-loaded workflow records (the FR-122 controller does) and a session.
export async function deriveTermWorkflowReadiness({
  students = [], academicTermId, schedules: suppliedSchedules = null,
  slotChanges: suppliedSlotChanges = null, advisingRequests: suppliedAdvisingRequests = null,
  extraHoursRequests: suppliedExtraHoursRequests = null, session = null,
} = {}) {
  if (!students.length) return new Map();
  const studentIds = students.map((student) => student._id);
  const schedulesQuery = suppliedSchedules ?? StudentSchedule.find({ student: { $in: studentIds }, academicTerm: academicTermId })
    .select('student academicTerm updatedAt status complete courses validationIssues workflowHistory.action');
  const advisingQuery = suppliedAdvisingRequests ?? AdvisingRequest.find({ student: { $in: studentIds }, academicTerm: academicTermId })
    .select('student academicTerm requestType status courseCode approvedHours createdAt updatedAt');
  const extraQuery = suppliedExtraHoursRequests ?? ExtraHoursRequest.find({ student: { $in: studentIds }, academicTerm: academicTermId })
    .select('student academicTerm coordinatorDecision settlementStatus requestedHours courses itemizedCost createdAt updatedAt');
  const [schedules, advisingRequests, extraHoursRequests] = await Promise.all([
    withSession(schedulesQuery, session), withSession(advisingQuery, session), withSession(extraQuery, session),
  ]);
  const scheduleIds = schedules.filter((schedule) => schedule.status === 'Ready for Student Review').map((schedule) => schedule._id);
  // Also query by schedule ID when callers supplied a term/student-filtered set.
  // This catches corrupt references whose student or term fields disagree with the schedule.
  const linkedSlotChangesQuery = scheduleIds.length
    ? AdvisingSlotChangeRequest.find({ schedule: { $in: scheduleIds }, status: 'Pending' }).select('student academicTerm schedule status')
    : Promise.resolve([]);
  const linkedSlotChanges = await withSession(linkedSlotChangesQuery, session);
  const slotChangeById = new Map();
  for (const request of [...(suppliedSlotChanges || []), ...linkedSlotChanges]) {
    const key = idOf(request._id) || `${idOf(request.schedule)}:${idOf(request.student)}:${idOf(request.academicTerm)}`;
    slotChangeById.set(key, request);
  }
  const slotChanges = [...slotChangeById.values()];
  const contextSchedules = schedules.filter((schedule) => ['Draft', 'Ready for Student Review'].includes(schedule.status));
  let contexts = new Map();

  if (contextSchedules.length) {
    const reviewStudentIds = [...new Set(contextSchedules.map((schedule) => idOf(schedule.student)))];
    const [termQuery, recordsQuery, catalogueQuery, offeringsQuery] = [
      AcademicTerm.findById(academicTermId).lean(),
      CourseRecord.find({ student: { $in: reviewStudentIds } }).lean(),
      Course.find({}).select('code name creditHours contactHours type major recommendedSemester offeringSeason prerequisites curriculumPlacements curriculumTiming').lean(),
      CourseOffering.find({ academicTerm: academicTermId }).lean(),
    ].map((query) => withSession(query, session));
    const [term, records, catalogue, offerings] = await Promise.all([termQuery, recordsQuery, catalogueQuery, offeringsQuery]);
    const recordsByStudent = new Map();
    for (const record of records) {
      const key = idOf(record.student);
      if (!recordsByStudent.has(key)) recordsByStudent.set(key, []);
      recordsByStudent.get(key).push(record);
    }
    const studentsById = new Map(students.map((student) => [idOf(student._id), student]));
    for (const studentId of reviewStudentIds) {
      const student = studentsById.get(studentId);
      if (!student || !term) continue;
      const context = await loadAdvisingContext({
        student, term,
        records: recordsByStudent.get(studentId) || [],
        catalogue, offerings, session,
      });
      const studentAdvising = advisingRequests.filter((request) => idOf(request.student) === studentId);
      const studentExtra = extraHoursRequests.filter((request) => idOf(request.student) === studentId);
      context.allowedHours = calculateAllowance(student).allowedHours;
      context.approvedExtraHours = isProbation(student) ? 0 : approvedExtraHoursFromRecords(studentExtra, studentAdvising);
      context.validationIssues = [];
      contexts.set(studentId, context);
    }
    await Promise.all(contextSchedules.map(async (schedule) => {
      const student = studentsById.get(idOf(schedule.student));
      const context = contexts.get(idOf(schedule.student));
      if (!student || !context) return;
      context.validationIssues = await validateScheduleDetailed(schedule, context);
    }));
  }

  const schedulesByStudent = new Map(schedules.map((schedule) => [idOf(schedule.student), schedule]));
  const result = new Map();
  for (const student of students) {
    const studentId = idOf(student._id);
    const schedule = schedulesByStudent.get(studentId) || null;
    const context = contexts.get(studentId) || null;
    result.set(studentId, assessSchedule({
      student, schedule, context,
      // A request is associated with this student's schedule by schedule ID.
      // The assessment checks the request's student/term references and blocks
      // inconsistent records rather than silently treating them as unrelated.
      slotChanges: slotChanges.filter((request) => idOf(request.schedule) === idOf(schedule)),
      advisingRequests: advisingRequests.filter((request) => idOf(request.student) === studentId),
      extraHoursRequests: extraHoursRequests.filter((request) => idOf(request.student) === studentId),
    }));
  }
  return result;
}

export async function deriveScheduleWorkflowReadiness({ student, schedule, session = null } = {}) {
  if (!schedule) return assessScheduleReadiness({ student, schedule: null, context: null });
  if (!student) {
    student = await withSession(Student.findById(schedule?.student).lean(), session);
  }
  if (!student) return assessScheduleReadiness({ student: null, schedule, context: null });
  const readiness = await deriveTermWorkflowReadiness({
    students: [student], academicTermId: schedule?.academicTerm,
    schedules: schedule ? [schedule] : [], session,
  });
  return readiness.get(idOf(student._id));
}
