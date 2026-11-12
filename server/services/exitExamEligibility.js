import Student from '../models/Student.js';
import CourseRecord from '../models/CourseRecord.js';
import { attachAcademicHistory } from '../controllers/advisingStudentController.js';
import { latestAttemptsByCode, normalizeCode } from './advisingAllowance.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { checkGraduationPlan, PLAN_SEASONS } from './graduationPlanRules.js';

export function exitExamCandidate(remaining, records) {
  const latest = latestAttemptsByCode(records);
  const failed = remaining.filter(course => {
    const record = latest.get(normalizeCode(course.courseCode));
    return record?.status === 'failed' && !record.removalApproved;
  });
  return { eligible: failed.length === 1, course: failed.length === 1 ? failed[0] : null,
    message: failed.length === 1 ? '' : 'An exit-exam request requires exactly one remaining failed course.' };
}

export function checkExitExamPlacement({ student, remaining, completed, records, plan, calendar }) {
  const candidate = exitExamCandidate(remaining, records);
  const result = (status, message, extra = {}) => ({ ...candidate, eligible: false, status, message, ...extra });
  if (!candidate.eligible) return result('NOT_ELIGIBLE', candidate.message);
  if (!plan) return result('PLAN_REQUIRED', 'Open a saved graduation draft to check possible placements.');
  if (plan.status !== 'Draft') return result('PLAN_NOT_READY', 'Use an unsubmitted graduation draft for this request.');
  const target = normalizeCode(candidate.course.courseCode);
  const required = new Set(remaining.map(course => normalizeCode(course.courseCode)));
  const assignments = plan.assignments || [];
  const placements = new Map(assignments.map(item => [normalizeCode(item.courseCode), item.term]));
  if (placements.size !== assignments.length || assignments.some(item => !required.has(normalizeCode(item.courseCode)) || ![null, ...PLAN_SEASONS].includes(item.term)) || remaining.some(course => normalizeCode(course.courseCode) !== target && !placements.get(normalizeCode(course.courseCode)))) {
    return result('PLAN_NOT_READY', 'Assign every other remaining course and save the refreshed draft before checking the exit exam.');
  }
  const trials = PLAN_SEASONS.map(term => {
    const trialAssignments = remaining.map(course => ({ courseCode: course.courseCode, term: normalizeCode(course.courseCode) === target ? term : placements.get(normalizeCode(course.courseCode)) }));
    return { term, ...checkGraduationPlan({ student, remaining, completed, assignments: trialAssignments, academicYear: plan.academicYear, calendar }) };
  });
  const termChecks = trials.map(trial => ({ term: trial.term, valid: trial.valid, reasons: [...new Set(trial.issues.map(issue => issue.message))] }));
  const availableTerms = trials.filter(trial => trial.valid).map(trial => trial.term);
  if (availableTerms.length) return result('CAN_SCHEDULE', `Schedule ${candidate.course.courseCode} in ${availableTerms.join(' or ')} instead of requesting an exit exam.`, { availableTerms, termChecks });
  const setupCodes = new Set(['INVALID_YEAR', 'MISSING_TERM', 'AMBIGUOUS_TERM', 'INVALID_WINDOW', 'UNKNOWN_LIMIT', 'MISSING_CREDIT_HOURS', 'MISSING_OFFERING_SEASON']);
  const issues = trials.flatMap(trial => trial.issues);
  if (issues.some(issue => setupCodes.has(issue.code))) return result('NEEDS_DATA', 'Eligibility cannot be confirmed. Complete the term, course and credit-limit details shown in Check plan.', { termChecks });
  const passed = new Set(completed.map(course => normalizeCode(course.courseCode)));
  // An absent prerequisite record is missing evidence, not proof that repeating is impossible.
  if (remaining.some(course => (course.prerequisites || []).some(prerequisite => !passed.has(normalizeCode(prerequisite)) && !required.has(normalizeCode(prerequisite))))) {
    return result('NEEDS_DATA', 'Complete the missing prerequisite records before checking exit-exam eligibility.', { termChecks });
  }
  const order = new Map(PLAN_SEASONS.map((term, index) => [term, index]));
  const otherPrerequisiteInvalid = remaining.some(course => normalizeCode(course.courseCode) !== target && (course.prerequisites || []).some(prerequisite => {
    const key = normalizeCode(prerequisite);
    return key !== target && !passed.has(key) && order.get(placements.get(key)) >= order.get(placements.get(normalizeCode(course.courseCode)));
  }));
  const unrelatedIssue = trials.some(trial => trial.issues.some(issue => {
    if (issue.code === 'CREDIT_LIMIT') {
      const summary = trial.terms.find(item => item.term === issue.term);
      const withoutTarget = summary.totalHours - (issue.term === trial.term ? candidate.course.creditHours : 0);
      return withoutTarget > summary.limit;
    }
    if (issue.code === 'PREREQUISITE_ORDER') {
      const course = remaining.find(item => normalizeCode(item.courseCode) === normalizeCode(issue.courseCode));
      return normalizeCode(issue.courseCode) !== target && !(course?.prerequisites || []).some(prerequisite => normalizeCode(prerequisite) === target);
    }
    return normalizeCode(issue.courseCode) !== target;
  }));
  if (otherPrerequisiteInvalid || unrelatedIssue) return result('PLAN_NOT_READY', 'Resolve the other course-placement issues and save the draft before checking the exit exam.', { termChecks });
  const probation = Number(student.gpa) >= 3.7 || student.standing === 'Probation';
  if (!probation && trials.some(trial => trial.issues.length && trial.issues.every(issue => issue.code === 'CREDIT_LIMIT'))) {
    // Extra-hours integration is owned by FR83/87/91/92. Approval alone is insufficient.
    return result('APPROVAL_CHECK_REQUIRED', 'A placement exceeds the standard credit limit. Activated extra-hours approvals must be checked before an exit exam can be confirmed.', { termChecks });
  }
  return result('ELIGIBLE', `No valid placement for ${candidate.course.courseCode} exists in this saved draft's Winter, Spring or Summer terms.`, { eligible: true, termChecks });
}

export async function loadExitExamEligibility(studentId, plan = null) {
  const student = await Student.findById(studentId).lean();
  if (!student || student.type !== 'Advising') return null;
  await attachAcademicHistory(student);
  const [records, calendar] = await Promise.all([CourseRecord.find({ student: studentId }).lean(), AcademicTerm.find().lean()]);
  return checkExitExamPlacement({ student, remaining: student.courseRecord.remaining, completed: student.courseRecord.completed, records, plan, calendar });
}
