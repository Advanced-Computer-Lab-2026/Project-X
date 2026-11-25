import Student from '../models/Student.js';
import CourseRecord from '../models/CourseRecord.js';
import { loadGraduationAcademicHistory } from './graduationAcademicHistory.js';
import { latestAttemptsByCode, normalizeCode, isProbation } from './advisingAllowance.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { checkGraduationPlan, PLAN_SEASONS } from './graduationPlanRules.js';
import { readActivatedGraduationAllowances } from './graduationAllowances.js';
import { searchGraduationPlacements } from './graduationPlacementSearch.js';

export function exitExamCandidate(remaining, records) {
  const latest = latestAttemptsByCode(records);
  const failed = remaining.filter(course => {
    const record = latest.get(normalizeCode(course.courseCode));
    return record?.status === 'failed' && !record.removalApproved;
  });
  return { eligible: failed.length === 1, course: failed.length === 1 ? failed[0] : null,
    message: failed.length === 1 ? '' : 'An exit-exam request requires exactly one remaining failed course.' };
}

export function checkExitExamPlacement({ student, remaining, completed, records, plan, calendar,
  activatedAllowances = [], now = new Date(), maxSearchStates = 20000 }) {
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
    return { term, ...checkGraduationPlan({ student, remaining, completed, assignments: trialAssignments, academicYear: plan.academicYear, calendar, activatedAllowances, now }) };
  });
  const setupCodes = new Set(['INVALID_YEAR', 'MISSING_TERM', 'AMBIGUOUS_TERM', 'INVALID_WINDOW', 'PAST_TERM', 'NOT_NEXT_WINDOW', 'UNKNOWN_LIMIT', 'MISSING_GPA', 'MISSING_CREDIT_HOURS', 'MISSING_OFFERING_SEASON', 'UNRESOLVED_CURRICULUM']);
  const issues = trials.flatMap(trial => trial.issues);
  const savedChecks = trials.map(trial => ({ term: trial.term, valid: trial.valid, reasons: [...new Set(trial.issues.map(issue => issue.message))] }));
  if (!candidate.course.courseName || issues.some(issue => setupCodes.has(issue.code))) return result('NEEDS_DATA', 'Eligibility cannot be confirmed. Complete the course names, term dates, credit hours and offering seasons shown in Check plan.', { termChecks: savedChecks });
  const passed = new Set(completed.map(course => normalizeCode(course.courseCode)));
  // An absent prerequisite record is missing evidence, not proof that repeating is impossible.
  if (remaining.some(course => (course.prerequisites || []).some(prerequisite => !passed.has(normalizeCode(prerequisite)) && !required.has(normalizeCode(prerequisite))))) {
    return result('NEEDS_DATA', 'Complete the missing prerequisite records before checking exit-exam eligibility.', { termChecks: savedChecks });
  }
  const budget = { remaining: Number.isFinite(maxSearchStates) ? Math.min(20000, Math.max(0, Math.floor(maxSearchStates))) : 20000 };
  const search = (term, limits, verifyGrants = true) => searchGraduationPlacements({ remaining, completed, targetCode: candidate.course.courseCode, targetTerm: term, limits, budget,
    acceptAssignments: verifyGrants ? assignments => checkGraduationPlan({ student, remaining, completed, assignments, academicYear: plan.academicYear, calendar, activatedAllowances, now }).valid : null });
  // Search may rearrange approved courses. Use the potential activated limit,
  // then verify each complete placement against the course-specific grants.
  const limits = trials[0].terms.map(term => {
    const termId = trials[0].planningWindow.find(item => item.season === term.term)?.id;
    const activation = activatedAllowances.find(item => termId && String(item.termId) === termId);
    return !isProbation(student) && activation?.verified === true && Number.isFinite(activation.extraHours) && activation.extraHours >= 0
      ? Math.min(34, term.standardLimit + activation.extraHours) : term.limit;
  });
  const searches = PLAN_SEASONS.map(term => ({ term, ...search(term, limits) }));
  if (searches.some(item => item.status === 'invalid-data')) return result('NEEDS_DATA', 'The curriculum prerequisites contain a cycle or missing evidence. Ask an Administrator to correct them.');
  const termChecks = searches.map(item => ({ term: item.term, valid: item.status === 'found', reasons: item.status === 'found' ? [] : [item.status === 'limit'
    ? 'The placement check could not finish. Eligibility has not been confirmed.'
    : 'No complete course placement satisfies the configured offering seasons, prerequisite order and verified credit limits with this course in this term.'] }));
  const availableTerms = searches.filter(item => item.status === 'found').map(item => item.term);
  if (availableTerms.length) {
    const suggestion = searches.find(item => item.status === 'found');
    return result('CAN_SCHEDULE', `A valid placement exists for ${candidate.course.courseCode} in ${availableTerms.join(' or ')}. Review the suggested course placements instead of requesting an exit exam.`, { availableTerms, termChecks, suggestedAssignments: suggestion.assignments });
  }
  if (searches.some(item => item.status === 'limit')) return result('SEARCH_LIMIT', 'The placement check could not finish. An exit exam cannot be confirmed; simplify the plan or ask the Coordinator to review the academic data.', { termChecks });
  const probation = isProbation(student);
  const possibleLimits = trials[0].terms.map((term, index) => {
    const termId = trials[0].planningWindow.find(item => item.season === term.term)?.id;
    const activation = activatedAllowances.find(item => termId && String(item.termId) === termId);
    const verified = activation?.verified === true && Number.isFinite(activation.extraHours) && activation.extraHours >= 0;
    return !probation && !verified ? 34 : limits[index];
  });
  if (possibleLimits.some((limit, index) => limit !== limits[index])) {
    const conditional = PLAN_SEASONS.map(term => search(term, possibleLimits, false));
    if (conditional.some(item => item.status === 'found')) return result('APPROVAL_CHECK_REQUIRED', 'A placement may be possible with extra hours. Connect and verify the student’s activated extra-hours allowance before confirming an exit exam; approval alone is insufficient.', { termChecks });
    if (conditional.some(item => item.status === 'limit')) return result('SEARCH_LIMIT', 'The extra-hours placement check could not finish. Eligibility has not been confirmed.', { termChecks });
  }
  // The failed course must be the obstruction, rather than an invalid unrelated
  // placement. The saved plan must pass when only this course is replaced.
  const replacement = checkGraduationPlan({ student, remaining, completed, assignments: assignments.map(item => normalizeCode(item.courseCode) === target ? { ...item, term: null } : item),
    academicYear: plan.academicYear, calendar, approvedExitExamCourseCode: candidate.course.courseCode, activatedAllowances, now });
  if (!replacement.valid) return result('PLAN_NOT_READY', 'Resolve the other course-placement issues in Check plan and save the draft before requesting an exit exam.', { termChecks });
  return result('ELIGIBLE', `No valid complete placement for ${candidate.course.courseCode} exists in the configured Winter, Spring or Summer terms, including rearrangements of the other remaining courses.`, { eligible: true, termChecks });
}

export async function loadExitExamEligibility(studentId, plan = null) {
  const student = await Student.findById(studentId).lean();
  if (!student || student.type !== 'Advising') return null;
  await loadGraduationAcademicHistory(student);
  const [records, calendar] = await Promise.all([CourseRecord.find({ student: studentId }).lean(), AcademicTerm.find().lean()]);
  const activatedAllowances = await readActivatedGraduationAllowances(student, calendar);
  if (student.courseRecord.requirementWarnings?.length) return { eligible: false, status: 'NEEDS_DATA', message: student.courseRecord.requirementWarnings.join(' ') };
  return checkExitExamPlacement({ student, remaining: student.courseRecord.remaining, completed: student.courseRecord.completed, records, plan, calendar, activatedAllowances });
}
