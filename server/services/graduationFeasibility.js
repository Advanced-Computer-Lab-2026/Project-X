import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { loadGraduationAcademicHistory } from './graduationAcademicHistory.js';
import { readActivatedGraduationAllowances } from './graduationAllowances.js';
import { checkGraduationPlan, PLAN_SEASONS } from './graduationPlanRules.js';
import { calculateAllowance, isProbation, normalizeCode } from './advisingAllowance.js';
import { searchGraduationPlacements } from './graduationPlacementSearch.js';
import { approvedExitExamForPlan } from './approvedExitExam.js';

// A complete prerequisite chain can prove impossibility before capacity search.
function prerequisiteObstruction(remaining, completed) {
  const passed = new Set(completed.map(item => normalizeCode(item.courseCode)));
  const pending = new Map(remaining.map(course => [normalizeCode(course.courseCode), course]));
  const placed = new Map();
  while (pending.size) {
    const ready = [...pending].find(([,course]) => (course.prerequisites || []).every(value => passed.has(normalizeCode(value)) || placed.has(normalizeCode(value))));
    if (!ready) return { data: true, message: 'Prerequisite records contain a cycle or an outstanding prerequisite is missing. Ask the Administrator to correct the academic data.' };
    const [code, course] = ready;
    const dependencies = (course.prerequisites || []).map(normalizeCode).filter(value => !passed.has(value));
    const latest = dependencies.map(value => placed.get(value)).sort((a,b) => b.index - a.index)[0];
    const normal = String(course.offeringSeason || '').toLowerCase().split(/[,/;|]+/).map(value => value.trim());
    const index = PLAN_SEASONS.findIndex((season,index) => index > (latest?.index ?? -1) && (season === 'Summer' || normal.includes(season.toLowerCase())));
    const chain = [...(latest?.chain || []), course.courseCode];
    if (index < 0) return { data: false, chain, message: `${chain.join(' → ')} cannot fit in the selected Winter, Spring and Summer: ${course.courseCode} needs a term after its prerequisite.` };
    placed.set(code, { index, chain }); pending.delete(code);
  }
  return null;
}

export function checkGraduationFeasibility({ student, remaining, completed, calendar, activatedAllowances = [], academicYear, approvedExitExam = null, requirementWarnings = [], now = new Date(), maxSearchStates = 20000 }) {
  const allRemaining = remaining;
  const exitCourse = approvedExitExam && remaining.find(course => normalizeCode(course.courseCode) === normalizeCode(approvedExitExam.courseCode));
  if (exitCourse) remaining = remaining.filter(course => course !== exitCourse);
  const result = (status, message, reasons = [], extra = {}) => ({ status, message, reasons, academicYear, readOnly: true, ...extra });
  const validate = assignments => checkGraduationPlan({ student, remaining: allRemaining, completed, assignments, calendar, activatedAllowances, academicYear, approvedExitExamCourseCode: exitCourse?.courseCode, now, checkExtraHours: true });
  const baseline = validate(remaining.map(course => ({ courseCode: course.courseCode, term: 'Summer' })));
  const setupCodes = new Set(['INVALID_YEAR','MISSING_TERM','AMBIGUOUS_TERM','INVALID_WINDOW','PAST_TERM','NOT_NEXT_WINDOW','UNKNOWN_LIMIT','MISSING_GPA','MISSING_CREDIT_HOURS','UNRESOLVED_CURRICULUM','DUPLICATE_COURSE']);
  const reasons = baseline.issues.filter(issue => setupCodes.has(issue.code)).map(issue => issue.message);
  reasons.push(...requirementWarnings);
  if (remaining.length > 250) reasons.push('The remaining-course list exceeds the plan limit. Ask the Administrator to review it.');
  if (reasons.length) return result('NEEDS_DATA', 'Feasibility cannot be confirmed until academic data or university setup is corrected.', [...new Set(reasons)]);
  const obstruction = prerequisiteObstruction(remaining, completed);
  if (obstruction) return result(obstruction.data ? 'NEEDS_DATA' : 'NOT_FEASIBLE', obstruction.data ? 'Feasibility cannot be confirmed from the prerequisite records.' : 'No complete plan fits the selected three terms.', [obstruction.message], { blockingChain: obstruction.chain || [] });
  const standard = calculateAllowance(student).allowedHours;
  const limits = baseline.terms.map(term => {
    const termId = baseline.planningWindow.find(slot => slot.season === term.term)?.id;
    const grant = activatedAllowances.find(item => String(item.termId) === String(termId));
    return !isProbation(student) && grant?.verified === true && Number.isFinite(grant.extraHours) && grant.extraHours >= 0 ? Math.min(34, standard + grant.extraHours) : standard;
  });
  const budget = { remaining: Number.isFinite(maxSearchStates) ? Math.min(20000, Math.max(0, Math.floor(maxSearchStates))) : 20000 };
  const search = searchGraduationPlacements({ remaining, completed, limits, budget, acceptAssignments: assignments => validate(assignments).valid });
  if (search.status === 'found') {
    const validation = validate(search.assignments);
    if (exitCourse) validation.exitExam = approvedExitExam;
    const courses = new Map(remaining.map(course => [normalizeCode(course.courseCode), course]));
    return result('FEASIBLE', 'A complete graduation plan fits the selected Winter, Spring and Summer.', [], {
      assignments: [...search.assignments.map(item => ({ ...item, courseName: courses.get(normalizeCode(item.courseCode))?.courseName || null, creditHours: courses.get(normalizeCode(item.courseCode))?.creditHours })), ...(exitCourse ? [{ courseCode: exitCourse.courseCode, courseName: exitCourse.courseName, term: null, creditHours: null }] : [])], validation,
    });
  }
  if (search.status === 'limit') return result('SEARCH_LIMIT', 'The search reached its limit; feasibility has not been confirmed.', ['Ask your Advisor to review the prerequisite chains and term loads. This is not proof that a plan is impossible.']);
  if (search.status === 'invalid-data') return result('NEEDS_DATA', 'The prerequisite data needs correction before feasibility can be confirmed.');
  const unknown = !isProbation(student) && baseline.terms.some(term => {
    const termId = baseline.planningWindow.find(slot => slot.season === term.term)?.id;
    return activatedAllowances.find(item => String(item.termId) === String(termId))?.verified !== true;
  });
  if (unknown) {
    const conditional = searchGraduationPlacements({ remaining, completed, limits: [34,34,34], budget });
    if (conditional.status === 'found') return result('APPROVAL_CHECK_REQUIRED', 'A plan may fit with additional hours, but usable activated allowances could not be verified.', ['Confirm the exact term approvals and successful payment or installment deferral, then check again.']);
    if (conditional.status === 'limit') return result('SEARCH_LIMIT', 'The additional-hours search did not finish; feasibility has not been confirmed.');
  }
  const total = remaining.reduce((sum,course) => sum + course.creditHours, 0);
  return result('NOT_FEASIBLE', 'No complete placement fits the current offering, prerequisite and activated credit-limit rules.', [total > limits.reduce((sum,value) => sum + value, 0)
    ? `${total} remaining hours exceed the ${limits.reduce((sum,value) => sum + value, 0)} hours currently available across the three terms.`
    : 'The permitted seasons and term credit limits cannot accommodate all remaining courses together. Review the term-specific allowances or plan graduation later.']);
}

export async function loadGraduationFeasibility(studentId, academicYear, { students = Student, terms = AcademicTerm, loadHistory = loadGraduationAcademicHistory, loadAllowances = readActivatedGraduationAllowances, loadExitExam = approvedExitExamForPlan, plan = null, now = new Date(), maxSearchStates = 20000 } = {}) {
  const student = await students.findById(studentId).lean();
  if (!student || student.type !== 'Advising') return null;
  await loadHistory(student);
  const calendar = await terms.find().lean();
  const activatedAllowances = await loadAllowances(student, calendar);
  const approvedExitExam = plan ? await loadExitExam(plan, student.courseRecord.remaining) : null;
  return checkGraduationFeasibility({ student, ...student.courseRecord, calendar, activatedAllowances, academicYear, approvedExitExam, now, maxSearchStates });
}
