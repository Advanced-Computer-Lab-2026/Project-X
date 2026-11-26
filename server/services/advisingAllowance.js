// Advising draft schedule rules for Reqs 59 and 73: credit-hour allowance, advising reasons,
// bachelor-project eligibility, workflow-status projection and the hours summary.
// Everything here is a pure function except getApprovedExtraHours, which Reqs 83-87 will replace.
import { ADVISING_REASONS, WORKFLOW_STATUSES } from '../models/Student.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';

// GUC GPA scale: lower is better, and 3.70 or above is academic probation.
export const PROBATION_GPA = 3.7;
// Probation students get 25% fewer hours; decimals are rounded UP.
export const PROBATION_FACTOR = 0.75;
export const PROBATION_REDUCTION_PERCENT = 25;
export const MAX_ALLOWED_HOURS = 34;

export const normalizeCode = (code = '') => String(code ?? '').replace(/\s+/g, '').toUpperCase();

// The four English courses in the official MET/DMET curriculum, RPW included (German DE courses are not English).
export const ENGLISH_COURSE_CODES = ['AS102', 'SM101', 'CPS402', 'RPW401'];
export const BACHELOR_REQUIRED_SEMESTERS = 6;
// Up to this many failed semester 1-6 courses are tolerated when the English courses are done.
export const BACHELOR_MAX_TOLERATED_FAILED = 2;

// Base allowance by student semester (before the probation reduction).
// DECIDED: the spec defines tiers for semester 3-4 (34h), 5-6 (30h), 7 (28h) and 8+ (24h) and caps everyone
// at 34h in total. It defines nothing below semester 3, so semesters 1-2 also get 34h.
export function baseAllowedHours(semester) {
  const value = Number(semester);
  if (!Number.isFinite(value) || value < 1) return null;
  if (value <= 4) return 34;
  if (value <= 6) return 30;
  if (value === 7) return 28;
  return 24;
}

// Probation is decided by GPA (>= 3.70). Only when the GPA is missing do we fall back to the stored standing.
export function isProbation(student) {
  const gpa = student?.gpa;
  if (gpa !== null && gpa !== undefined && gpa !== '' && Number.isFinite(Number(gpa))) return Number(gpa) >= PROBATION_GPA;
  return student?.standing === 'Probation';
}

// Allowed hours for the student: base by semester, then 25% fewer (rounded up) on probation.
export function calculateAllowance(student) {
  const baseHours = baseAllowedHours(student?.semester);
  if (baseHours === null) return { baseHours: null, allowedHours: null, probation: isProbation(student) };
  const probation = isProbation(student);
  const allowedHours = probation ? Math.ceil(baseHours * PROBATION_FACTOR) : baseHours;
  return { baseHours, allowedHours, probation };
}

// Approved extra hours for a student in a term calculated dynamically from ExtraHoursRequest and AdvisingRequest records.
// Per Req 87, Approval alone does NOT activate extra hours; they activate upon settlement (or legacy approved AdvisingRequests).
export async function getApprovedExtraHours(studentId, termId) {
  if (!studentId) return 0;
  try {
    let total = 0;
    try {
      const extraQuery = {
        student: studentId,
        coordinatorDecision: 'Approved',
        settlementStatus: { $in: ['Settled', 'Deferred'] },
      };
      if (termId) extraQuery.academicTerm = termId;
      const extraHoursDocs = await ExtraHoursRequest.find(extraQuery).select('requestedHours').lean();
      total += (extraHoursDocs || []).reduce((sum, req) => sum + (Number(req.requestedHours) || 0), 0);
    } catch {}

    try {
      const query = {
        student: studentId,
        requestType: 'Extra Hours',
        status: 'Approved',
      };
      if (termId) query.academicTerm = termId;
      const requests = await AdvisingRequest.find(query).select('approvedHours').lean();
      total += (requests || []).reduce((sum, req) => sum + (Number(req.approvedHours) || 0), 0);
    } catch {}

    return total;
  } catch {
    return 0;
  }
}

// Probation students can never get more hours, so any approved extra hours are ignored for them.
export async function getEffectiveExtraHours(student, termId) {
  if (isProbation(student)) return 0;
  const extra = Number(await getApprovedExtraHours(student?._id, termId));
  return Number.isFinite(extra) && extra > 0 ? extra : 0;
}

// Req 73: selected = sum of course credit hours, remaining = allowed + extra - selected.
export function hoursSummary(allowedHours, approvedExtraHours, selectedHours) {
  const allowed = Number(allowedHours) || 0;
  const extra = Number(approvedExtraHours) || 0;
  const selected = Number(selectedHours) || 0;
  return { allowedHours: allowed, approvedExtraHours: extra, selectedHours: selected, remainingHours: allowed + extra - selected };
}

export const selectedHoursOf = (courses = []) => courses.reduce((sum, course) => {
  const hours = Number(course?.creditHours);
  return sum + (Number.isFinite(hours) && hours > 0 ? hours : 0);
}, 0);

const TERM_ORDER = ['Winter', 'Spring', 'Summer', 'First-Makeup', 'Second-Makeup'];
const attemptOrder = (record) => `${record.academicYear || ''}#${TERM_ORDER.indexOf(record.term)}`;

// Latest attempt per course code, newest first inside the group, so retaken courses are judged by their last result.
export function latestAttemptsByCode(records = []) {
  const byCode = new Map();
  for (const record of [...records].sort((a, b) => attemptOrder(b).localeCompare(attemptOrder(a)))) {
    const key = normalizeCode(record.courseCode);
    if (!byCode.has(key)) byCode.set(key, record);
  }
  return byCode;
}

export const passedCodeSet = (records = []) => new Set(records.filter(r => r.status === 'passed').map(r => normalizeCode(r.courseCode)));

// Req 59: why the student is in advising. A student can have several reasons.
// Probation, failed-in-a-season and unattended are calculated from the records. "Undeclared major" is calculated
// from the major field, and "Transfer student" has no data source except the stored advisingReason.
export function deriveAdvisingReasons(student, records = []) {
  const reasons = new Set();
  if (isProbation(student)) reasons.add('Probation');

  const failedPerSeason = new Map();
  for (const record of records) {
    if (record.status !== 'failed') continue;
    const season = `${record.academicYear}|${record.term}`;
    failedPerSeason.set(season, (failedPerSeason.get(season) || 0) + 1);
  }
  if ([...failedPerSeason.values()].some(count => count > 2)) reasons.add('More than two failed courses');

  if (records.some(record => record.status === 'unattended' && !record.removalApproved)) reasons.add('Unattended courses');
  if (!['CS', 'DMET'].includes(student?.major)) reasons.add('Undeclared CS/DMET major');
  if (student?.advisingReason && ADVISING_REASONS.includes(student.advisingReason)) reasons.add(student.advisingReason);

  return ADVISING_REASONS.filter(reason => reasons.has(reason));
}

const relevantPlacement = (course, major) => (course.curriculumPlacements || [])
  .filter(p => p.scope === 'Common' || p.scope === major)
  .reduce((best, p) => (best === null || p.semester < best ? p.semester : best), null);

// Curriculum semester of a course for the student's major, or null when the catalogue does not say.
export function curriculumSemester(course, major) {
  if ((course.curriculumPlacements || []).length) return relevantPlacement(course, major);
  const recommended = Number(course.recommendedSemester);
  return Number.isInteger(recommended) && recommended > 0 ? recommended : null;
}

// Req 59: bachelor-project eligibility.
// Needs every non-elective course of semesters 1-6 for the student's major plus all English courses (RPW included).
// A student who is missing only 1-2 semester 1-6 courses that they FAILED is still eligible if the English courses are done.
// NOTE: semantics follow server/services/remainingCourses.js on origin/graduation-plans (codes normalized by
// stripping whitespace and upper-casing, electives are options). Unify with it once graduation-plans is merged.
export function bachelorEligibility({ student, records = [], catalogue = [] }) {
  const passed = passedCodeSet(records);
  const latest = latestAttemptsByCode(records);

  const englishOutstanding = ENGLISH_COURSE_CODES.filter(code => !passed.has(code));

  const required = catalogue.filter((course) => {
    if (course.type === 'elective') return false;
    if ((course.curriculumPlacements || []).length) {
      const semester = relevantPlacement(course, student?.major);
      return semester !== null && semester <= BACHELOR_REQUIRED_SEMESTERS;
    }
    // Legacy catalogue rows without placements: core/huma of the student's major with a recommended semester.
    const semester = curriculumSemester(course, student?.major);
    return semester !== null && semester <= BACHELOR_REQUIRED_SEMESTERS
      && ['core', 'huma'].includes(course.type) && String(course.major || '').toUpperCase() === String(student?.major || '').toUpperCase();
  });
  const requiredCodes = new Set(required.map(c => normalizeCode(c.code)));
  const outstanding = [...requiredCodes].filter(code => !passed.has(code) && !ENGLISH_COURSE_CODES.includes(code)).sort();
  const outstandingFailed = outstanding.filter(code => latest.get(code)?.status === 'failed');

  let eligible = false;
  let reason;
  if (!requiredCodes.size) {
    reason = 'The curriculum for this major has no semester 1-6 courses in the catalogue, so eligibility cannot be calculated. Ask the Coordinator to import the curriculum.';
  } else if (englishOutstanding.length) {
    reason = `English courses are not complete (${englishOutstanding.join(', ')}). The student must pass all English courses including RPW 401 first.`;
  } else if (outstanding.length === 0) {
    eligible = true;
    reason = 'All semester 1-6 courses and all English courses (including RPW) are complete.';
  } else if (outstanding.length <= BACHELOR_MAX_TOLERATED_FAILED && outstandingFailed.length === outstanding.length) {
    eligible = true;
    reason = `Eligible: only ${outstanding.length} failed semester 1-6 course(s) remain and all English courses including RPW are complete.`;
  } else {
    reason = `${outstanding.length} semester 1-6 course(s) are not passed (${outstanding.join(', ')}). Only 1-2 failed courses are tolerated, and every missing course must have been failed rather than skipped.`;
  }

  return {
    eligible,
    reason,
    englishOutstanding,
    outstandingSemester1to6: outstanding,
    failedOutstandingCount: outstandingFailed.length,
  };
}

// Req 59: the schedule status is derived from the persisted schedule, never picked by hand.
// No schedule for the term -> Not Started. Otherwise the schedule status, which other modules own for later states.
export function projectWorkflowStatus(schedule) {
  if (!schedule) return 'Not Started';
  if (WORKFLOW_STATUSES.includes(schedule.status)) return schedule.status;
  return 'Draft';
}

// Student.blockingStep text that matches the draft's current state.
export function deriveBlockingStep({ courseCount = 0, issueCount = 0 } = {}) {
  if (!courseCount) return 'Select courses for the draft';
  if (issueCount) return `Resolve ${issueCount} validation issue${issueCount === 1 ? '' : 's'}`;
  return 'Mark the schedule ready for student review';
}

// Statuses that the request/approval/payment modules set while their request is open (FR40-48, FR83-95).
// They are not visible in the schedule itself, so the stored value stays authoritative for them.
const REQUEST_OWNED_STATUSES = ['Change Request Pending', 'Pending Approval', 'Awaiting Payment Choice', 'Deferred to Next Installment', 'Ready to Process', 'Reopened'];

// Req 59: the workflow status and blocking step shown to staff, calculated from the persisted schedule
// for the selected term instead of trusting the copy stored on the student (which can be stale).
// `student` needs workflowStatus/blockingStep; `schedule` is the student's StudentSchedule for the term or null.
export function deriveAdvisingWorkflow(student, schedule) {
  const updatedAt = schedule?.updatedAt || null;
  if (schedule?.status === 'Processed') return { workflowStatus: 'Processed', blockingStep: '', updatedAt };
  if (REQUEST_OWNED_STATUSES.includes(student.workflowStatus)) {
    return { workflowStatus: student.workflowStatus, blockingStep: student.blockingStep || '', updatedAt };
  }
  if (!schedule) return { workflowStatus: 'Not Started', blockingStep: 'Create the advising draft schedule', updatedAt: null };
  if (schedule.status === 'Ready for Student Review') {
    return { workflowStatus: 'Ready for Student Review', blockingStep: 'Process the schedule after the student review', updatedAt };
  }
  return {
    workflowStatus: 'Draft',
    blockingStep: deriveBlockingStep({ courseCount: schedule.courses?.length || 0, issueCount: schedule.validationIssues?.length || 0 }),
    updatedAt,
  };
}
