// FR60: add the Bachelor Project to an eligible student's schedule, in Winter or Spring, with up to four
// additional courses (at most 2 Core and 2 Humanities). Pure rules only; the controller loads the data.
//
// Classification comes from the catalogue course type, never from the course name:
//   type 'core' -> Core
//   type 'huma' -> Humanities (German, Seminar, Introduction to Management, Project Management are typed
//                  'huma' in the official curriculum import because requirement 60 lists them).
// Anything else (elective or an unclassified course) cannot be taken as an FR60 additional course.
//
// The additional courses are extra hours. They are stored on the bachelor project, NOT in the usable
// schedule (schedule.courses), until the extra-hours request is approved AND paid (Reqs 83-95). FR60 never
// approves or settles anything itself.
import { normalizeCode, curriculumSemester } from './advisingAllowance.js';
import { termSeason, courseSeason } from './advisingEligibility.js';
import { resolveCreditHours } from './schedulingRules.js';

export const PROJECT_SEASONS = ['Winter', 'Spring'];
export const MAX_CORE_COURSES = 2;
export const MAX_HUMANITIES_COURSES = 2;
export const MAX_ADDITIONAL_COURSES = 4;

export const CATEGORY = Object.freeze({ CORE: 'Core', HUMANITIES: 'Humanities' });
export const EXTRA_HOURS_APPROVAL = ['Not Required', 'Pending Approval', 'Approved', 'Rejected'];
export const EXTRA_HOURS_PAYMENT = ['Not Required', 'Not Started', 'Awaiting Payment', 'Paid'];

export class BachelorProjectError extends Error {
  constructor(status, code, message, hint, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.hint = hint;
    if (details) this.details = details;
  }
}

/** FR60 category of a catalogue course, or null when it is neither Core nor Humanities. */
export function classifyCourse(course) {
  if (course?.type === 'core') return CATEGORY.CORE;
  if (course?.type === 'huma') return CATEGORY.HUMANITIES;
  return null;
}

/** Normalise "winter"/"SPRING" to Winter/Spring, or null when it is not one of the two project seasons. */
export function normalizeProjectSeason(value) {
  if (typeof value !== 'string') return null;
  return PROJECT_SEASONS.find(season => season.toLowerCase() === value.trim().toLowerCase()) || null;
}

/**
 * The selected season must be Winter or Spring. It is chosen by the Advisor or Coordinator and stored on its
 * own: it does not have to match the season of the draft being planned.
 */
export function requireProjectSeason(projectSeason) {
  const season = normalizeProjectSeason(projectSeason);
  if (!season) {
    throw new BachelorProjectError(400, 'INVALID_PROJECT_SEASON', 'Choose Winter or Spring for the Bachelor Project.',
      'The Bachelor Project can only be taken in a Winter or Spring term.');
  }
  return season;
}

const startOf = (term) => {
  const time = new Date(term?.termStart).getTime();
  return Number.isNaN(time) ? null : time;
};

/**
 * The academic term in which a project of the selected season is taken: the draft's own term when its season
 * matches, otherwise the earliest term of that season starting after the draft's term. Null when no such term
 * exists yet (the project can still be recorded, but no additional course can be validated against offerings).
 */
export function findProjectTerm(terms = [], season, draftTerm) {
  if (termSeason(draftTerm) === season) return draftTerm;
  const from = startOf(draftTerm);
  return terms
    .filter(term => termSeason(term) === season && String(term._id) !== String(draftTerm?._id))
    .filter(term => from === null || (startOf(term) !== null && startOf(term) > from))
    .sort((a, b) => (startOf(a) ?? 0) - (startOf(b) ?? 0))[0] || null;
}

const offeringAcceptsMajor = (offering, major) => {
  if (offering.eligibleCohorts?.length) return offering.eligibleCohorts.some(cohort => cohort.major === major);
  return !offering.eligibleMajors?.length || offering.eligibleMajors.includes(major);
};

/**
 * Can this catalogue course be one of the project's additional courses? Uses the same catalogue, record,
 * season, offering, major and prerequisite rules as Req 70. The semester-progression rule is not applied:
 * a bachelor student takes these courses alongside the project, which is placed after every other semester.
 * Returns { eligible: true, category, creditHours, offering } or { eligible: false, code, reason, hint }.
 */
export function evaluateAdditionalCourse(course, ctx, draftCodes = new Set()) {
  const { student } = ctx;
  const code = normalizeCode(course.code);
  const no = (reasonCode, reason, hint) => ({ eligible: false, code: reasonCode, reason, hint });

  const category = classifyCourse(course);
  if (!category) {
    return no('INVALID_COURSE_CLASSIFICATION',
      `${course.code} is ${course.type ? `a${course.type === 'elective' ? 'n' : ''} ${course.type} course` : 'not classified as Core or Humanities in the catalogue'}, so it cannot be taken with the Bachelor Project.`,
      'Only Core courses and Humanities courses (German, Seminar, Introduction to Management, Project Management) can be added with the project.');
  }
  if (ctx.passed.has(code)) return no('ALREADY_COMPLETED', `${course.code} is already passed.`, 'Choose a course the student has not completed.');
  const attempt = ctx.latestAttempts.get(code);
  if (attempt?.removalApproved) return no('REMOVAL_APPROVED', `${course.code} was removed from this student's requirements.`, 'Choose a different course.');
  if (attempt && ['failed', 'unattended'].includes(attempt.status)) {
    return no('MANDATORY_COURSE', `${course.code} is a mandatory course for this student (${attempt.status}).`, 'Add it from the mandatory courses step of the draft instead.');
  }
  if (draftCodes.has(code)) return no('ALREADY_IN_DRAFT', `${course.code} is already in the student's schedule for this term.`, 'Choose a course that is not in the schedule yet.');
  if (category === CATEGORY.CORE && (course.curriculumPlacements || []).length && curriculumSemester(course, student.major) === null) {
    return no('NOT_IN_CURRICULUM', `${course.code} is not part of the ${student.major} curriculum.`, 'Choose a Core course from the student\'s own major or the common courses.');
  }

  const termName = termSeason(ctx.term);
  const season = courseSeason(course, student.major);
  if (termName && season && termName.toLowerCase() !== season.toLowerCase()) {
    return no('NOT_OFFERED_IN_SEASON', `${course.code} is offered in ${season}, but the project term is ${termName}.`, 'Choose a course offered in the project term\'s season.');
  }
  const offering = ctx.offeringByCourseId.get(String(course._id));
  if (!offering) return no('NO_PUBLISHED_OFFERING', `${course.code} has no offering in the selected term.`, 'Ask the Coordinator to create and publish an offering, or choose another course.');
  if (offering.status !== 'Open') return no('NO_PUBLISHED_OFFERING', `${course.code} has an offering in this term, but it is ${offering.status}, not published.`, 'Ask the Coordinator to publish the offering, or choose another course.');
  if (!offeringAcceptsMajor(offering, student.major)) {
    return no('OFFERING_NOT_FOR_MAJOR', `The offering of ${course.code} is not open to the ${student.major} major.`, 'Choose a course that is open to the student\'s major.');
  }
  const missing = (course.prerequisites || []).map(normalizeCode).filter(p => p && !ctx.passed.has(p));
  if (missing.length) {
    return no('PREREQUISITES_NOT_MET', `${course.code} requires ${missing.join(', ')}, which the student has not passed.`, `Pass ${missing.join(', ')} first, or choose another course.`);
  }
  const creditHours = resolveCreditHours(course);
  if (creditHours === null) {
    return no('CREDIT_HOURS_UNKNOWN', `${course.code} has no credit hours in the catalogue, so its extra hours cannot be calculated.`, 'Ask the Coordinator to set the course\'s credit hours, or choose another course.');
  }
  return { eligible: true, category, creditHours, offering };
}

/** Every course that could be added with the project, split by category, for the selection screen. */
export function listAdditionalCandidates(ctx, draftCodes = new Set()) {
  const candidates = [];
  for (const course of ctx.catalogue) {
    const result = evaluateAdditionalCourse(course, ctx, draftCodes);
    if (!result.eligible) continue;
    candidates.push({
      courseCode: course.code,
      courseName: course.name,
      category: result.category,
      creditHours: result.creditHours,
      offeringId: result.offering._id,
    });
  }
  return candidates.sort((a, b) => a.category.localeCompare(b.category) || a.courseCode.localeCompare(b.courseCode));
}

/** Counts per category against the FR60 limits. */
export function countSelection(courses = []) {
  const core = courses.filter(c => c.category === CATEGORY.CORE).length;
  const humanities = courses.filter(c => c.category === CATEGORY.HUMANITIES).length;
  return {
    core, humanities, total: courses.length,
    limits: { core: MAX_CORE_COURSES, humanities: MAX_HUMANITIES_COURSES, total: MAX_ADDITIONAL_COURSES },
  };
}

/**
 * Validate the requested additional course codes and return the stored entries.
 * Every limit violation is reported together so the advisor can fix the selection in one go.
 */
export function resolveAdditionalCourses(codes, ctx, draftCodes = new Set()) {
  if (codes === undefined || codes === null) codes = [];
  if (!Array.isArray(codes) || codes.some(c => typeof c !== 'string' || !c.trim() || c.trim().length > 30)) {
    throw new BachelorProjectError(400, 'INVALID_COURSE_CODES', 'additionalCourseCodes must be a list of course codes.',
      'Send the selected course codes, for example ["CSEN 702", "DE 404"], or an empty list for the project alone.');
  }
  const unique = [...new Set(codes.map(normalizeCode))];
  if (unique.length !== codes.length) {
    throw new BachelorProjectError(400, 'DUPLICATE_COURSE_CODES', 'The same course was selected more than once.', 'Select each additional course only once.');
  }

  const entries = [];
  for (const code of unique) {
    const course = ctx.courseByCode.get(code);
    if (!course) {
      throw new BachelorProjectError(404, 'COURSE_NOT_FOUND', `No course with code "${code}" exists in the catalogue.`, 'Pick the courses from the additional courses list.');
    }
    const result = evaluateAdditionalCourse(course, ctx, draftCodes);
    if (!result.eligible) throw new BachelorProjectError(422, result.code, result.reason, result.hint);
    entries.push({ offeringId: result.offering._id, courseCode: course.code, courseName: course.name, creditHours: result.creditHours, category: result.category });
  }

  const counts = countSelection(entries);
  const problems = [];
  if (counts.core > MAX_CORE_COURSES) problems.push(`${counts.core} Core courses were selected, but at most ${MAX_CORE_COURSES} are allowed`);
  if (counts.humanities > MAX_HUMANITIES_COURSES) problems.push(`${counts.humanities} Humanities courses were selected, but at most ${MAX_HUMANITIES_COURSES} are allowed`);
  if (counts.total > MAX_ADDITIONAL_COURSES) problems.push(`${counts.total} additional courses were selected, but at most ${MAX_ADDITIONAL_COURSES} are allowed`);
  if (problems.length) {
    const code = counts.total > MAX_ADDITIONAL_COURSES ? 'TOO_MANY_ADDITIONAL_COURSES'
      : counts.core > MAX_CORE_COURSES ? 'TOO_MANY_CORE_COURSES' : 'TOO_MANY_HUMANITIES_COURSES';
    throw new BachelorProjectError(422, code, `${problems.join('; ')}.`,
      `A bachelor student may take up to ${MAX_ADDITIONAL_COURSES} additional courses with the project: at most ${MAX_CORE_COURSES} Core and ${MAX_HUMANITIES_COURSES} Humanities. Deselect some courses.`,
      counts);
  }
  return entries;
}

const sameSelection = (a = [], b = []) => {
  const key = (list) => list.map(c => normalizeCode(c.courseCode)).sort().join('|');
  return key(a) === key(b);
};

/**
 * Extra-hours state of the project's additional courses. A new or changed selection (or a different project
 * season) always (re)starts at Pending Approval with payment Not Started: an approval or payment for a
 * different selection never carries over.
 */
export function nextExtraHours(previousProject, additionalCourses, season = previousProject?.season) {
  const requestedHours = additionalCourses.reduce((sum, c) => sum + (Number(c.creditHours) || 0), 0);
  if (!additionalCourses.length) return { requestedHours: 0, approvalStatus: 'Not Required', paymentStatus: 'Not Required' };
  const previous = previousProject?.extraHours;
  if (previous && previousProject.season === season && sameSelection(previousProject.additionalCourses, additionalCourses) && previous.requestedHours === requestedHours) {
    return { requestedHours, approvalStatus: previous.approvalStatus, paymentStatus: previous.paymentStatus };
  }
  return { requestedHours, approvalStatus: 'Pending Approval', paymentStatus: 'Not Started' };
}

/** The additional courses may join the usable schedule only once their extra hours are approved AND paid. */
export function canActivateAdditionalCourses(project) {
  if (!project?.additionalCourses?.length) return false;
  return project.extraHours?.approvalStatus === 'Approved' && project.extraHours?.paymentStatus === 'Paid';
}

/** What the advisor still has to wait for before the additional courses become usable. */
export function extraHoursBlocker(project) {
  if (!project?.additionalCourses?.length) return null;
  const { approvalStatus, paymentStatus } = project.extraHours || {};
  if (approvalStatus === 'Rejected') return 'The extra-hours request was rejected. Remove the additional courses or change the selection.';
  if (approvalStatus !== 'Approved') return 'Waiting for the extra-hours request to be approved.';
  if (paymentStatus !== 'Paid') return 'Waiting for the student to pay for the approved extra hours.';
  return null;
}
