// FR60: add the Bachelor Project to an eligible student's schedule, taken in Winter or Spring, with up to four
// additional courses (at most 2 Core and 2 Humanities). Pure rules only; the controller loads the data.
//
// Classification uses the catalogue, never a guess:
//   Core       -> catalogue type 'core'.
//   Humanities -> catalogue type 'huma' AND one of the Humanities courses FR60 recognises: German courses, Seminar,
//                 Introduction to Management, Project Management (matched by German "DE" code or by course name).
// Anything else (electives, unclassified courses, other 'huma' courses such as English) is not an FR60 course.
//
// The additional courses are extra hours. They go through the real extra-hours request (Reqs 83-95) and only join
// the usable schedule when that workflow activates them (services/extraHoursActivation.js).
import { normalizeCode, curriculumSemester } from './advisingAllowance.js';
import { termSeason, courseSeason } from './advisingEligibility.js';

export const PROJECT_SEASONS = ['Winter', 'Spring'];
export const MAX_CORE_COURSES = 2;
export const MAX_HUMANITIES_COURSES = 2;
export const MAX_ADDITIONAL_COURSES = 4;
export const CATEGORY = Object.freeze({ CORE: 'Core', HUMANITIES: 'Humanities' });

export class BachelorProjectError extends Error {
  constructor(status, code, message, hint, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.hint = hint;
    if (details) this.details = details;
  }
}

// The Humanities courses named by FR60. German courses are recognised by their DE code or "German" title.
const HUMANITIES_NAMES = [/\bgerman\b/i, /^\s*seminar\b/i, /\bintroduction to management\b/i, /\bproject management\b/i];
export function isRecognisedHumanities(course) {
  if (/^DE\d/.test(normalizeCode(course?.code))) return true;
  return HUMANITIES_NAMES.some((pattern) => pattern.test(String(course?.name || '')));
}

/** FR60 category of a catalogue course, or null when it is neither an FR60 Core nor an FR60 Humanities course. */
export function classifyCourse(course) {
  if (course?.type === 'core') return CATEGORY.CORE;
  if (course?.type === 'huma' && isRecognisedHumanities(course)) return CATEGORY.HUMANITIES;
  return null;
}

/** "winter"/"SPRING" -> Winter/Spring; Summer and anything else -> null. */
export function normalizeProjectSeason(value) {
  if (typeof value !== 'string') return null;
  return PROJECT_SEASONS.find((season) => season.toLowerCase() === value.trim().toLowerCase()) || null;
}

export function requireProjectSeason(value) {
  const season = normalizeProjectSeason(value);
  if (!season) {
    throw new BachelorProjectError(400, 'INVALID_PROJECT_SEASON', 'Choose Winter or Spring for the Bachelor Project.',
      'The Bachelor Project can only be taken in a Winter or Spring term; Summer is not allowed.');
  }
  return season;
}

const startOf = (term) => {
  const time = term?.termStart ? new Date(term.termStart).getTime() : NaN;
  return Number.isNaN(time) ? null : time;
};

/**
 * The academic term in which a project of the chosen season is taken. The season is independent of the draft's term:
 * - the draft's own term when its season matches;
 * - otherwise the EARLIEST term of that season that starts after the draft's term (never an older term).
 * Returns null when no such term exists; the caller reports it instead of guessing.
 */
export function findProjectTerm(terms = [], season, draftTerm) {
  if (termSeason(draftTerm) === season) return draftTerm;
  const from = startOf(draftTerm);
  if (from === null) return null;
  return terms
    .filter((term) => termSeason(term) === season && String(term._id) !== String(draftTerm?._id))
    .filter((term) => startOf(term) !== null && startOf(term) > from)
    .sort((a, b) => startOf(a) - startOf(b))[0] || null;
}

const offeringAcceptsMajor = (offering, major) => {
  if (offering.eligibleCohorts?.length) return offering.eligibleCohorts.some((cohort) => cohort.major === major);
  return !offering.eligibleMajors?.length || offering.eligibleMajors.includes(major);
};

/**
 * Can this catalogue course be one of the project's additional courses in the project term (ctx.term)?
 * Same record, curriculum, season, offering, major and prerequisite rules as Req 70, except the semester-progression
 * rule: a bachelor student takes these courses alongside the project (e.g. Project Management, semester 10).
 * Returns { eligible: true, category, creditHours, offering } or { eligible: false, code, reason, hint }.
 */
export function evaluateAdditionalCourse(course, ctx, draftCodes = new Set()) {
  const { student } = ctx;
  const code = normalizeCode(course.code);
  const no = (reasonCode, reason, hint) => ({ eligible: false, code: reasonCode, reason, hint });

  const category = classifyCourse(course);
  if (!category) {
    return no('INVALID_COURSE_CLASSIFICATION',
      `${course.code} is not a Core course or one of the FR60 Humanities courses (catalogue type: ${course.type || 'not set'}).`,
      'Only Core courses and the Humanities courses German, Seminar, Introduction to Management and Project Management can be taken with the project.');
  }
  if (ctx.passed.has(code)) return no('ALREADY_COMPLETED', `${course.code} is already passed.`, 'Choose a course the student has not completed.');
  const attempt = ctx.latestAttempts.get(code);
  if (attempt?.removalApproved) return no('REMOVAL_APPROVED', `${course.code} was removed from this student's requirements.`, 'Choose a different course.');
  if (attempt && ['failed', 'unattended'].includes(attempt.status)) {
    return no('MANDATORY_COURSE', `${course.code} is a mandatory course for this student (${attempt.status}).`, 'Add it from the mandatory courses step of the draft instead.');
  }
  if (draftCodes.has(code)) return no('ALREADY_IN_SCHEDULE', `${course.code} is already in the student's schedule for this term.`, 'Choose a course that is not in the schedule yet.');
  if (category === CATEGORY.CORE && (course.curriculumPlacements || []).length && curriculumSemester(course, student.major) === null) {
    return no('NOT_IN_CURRICULUM', `${course.code} is not part of the ${student.major} curriculum.`, 'Choose a Core course from the student\'s own major or the common courses.');
  }
  const projectSeason = termSeason(ctx.term);
  const season = courseSeason(course, student.major);
  // courseSeason returns 'All' for courses offered every term (German courses, see services/germanCourses.js).
  if (projectSeason && season && season.toLowerCase() !== 'all' && projectSeason.toLowerCase() !== season.toLowerCase()) {
    return no('NOT_OFFERED_IN_SEASON', `${course.code} is offered in ${season}, but the project is taken in ${projectSeason}.`, 'Choose a course offered in the project season.');
  }
  const offering = ctx.offeringByCourseId.get(String(course._id));
  if (!offering) return no('NO_OFFERING', `${course.code} has no offering in ${ctx.term.name}.`, 'Ask the Coordinator to create and publish an offering, or choose another course.');
  if (offering.status !== 'Open') return no('OFFERING_NOT_PUBLISHED', `${course.code} has an offering in ${ctx.term.name}, but it is ${offering.status}, not published.`, 'Ask the Coordinator to publish the offering, or choose another course.');
  if (!offeringAcceptsMajor(offering, student.major)) {
    return no('OFFERING_NOT_FOR_MAJOR', `The offering of ${course.code} is not open to the ${student.major} major.`, 'Choose a course that is open to the student\'s major.');
  }
  const missing = (course.prerequisites || []).map(normalizeCode).filter((p) => p && !ctx.passed.has(p));
  if (missing.length) {
    return no('PREREQUISITES_NOT_MET', `${course.code} requires ${missing.join(', ')}, which the student has not passed.`, `Pass ${missing.join(', ')} first, or choose another course.`);
  }
  const { creditHours, contactHours, officialCreditHoursMissing } = courseHours(course);
  if (creditHours === null && contactHours === null) {
    return no('CREDIT_HOURS_UNKNOWN', `${course.code} has no credit hours in the catalogue, so its extra hours cannot be calculated.`, 'Ask the Coordinator to set the course\'s credit hours, or choose another course.');
  }
  // creditHours is ONLY the catalogue's official value (null when missing). Contact hours are reported separately and
  // are never used here as a financial basis; a course without official credit hours is listed but flagged.
  return { eligible: true, category, creditHours, contactHours, officialCreditHoursMissing, offering };
}

/** Courses of the project term that can be taken with the project, for the selection list. */
export function listAdditionalCandidates(ctx, draftCodes = new Set()) {
  const candidates = [];
  for (const course of ctx.catalogue) {
    const result = evaluateAdditionalCourse(course, ctx, draftCodes);
    if (!result.eligible) continue;
    candidates.push({
      offeringId: String(result.offering._id),
      courseCode: course.code,
      courseName: course.name,
      category: result.category,
      creditHours: result.creditHours,
      contactHours: result.contactHours,
      officialCreditHoursMissing: result.officialCreditHoursMissing,
      semester: curriculumSemester(course, ctx.student.major),
    });
  }
  return candidates.sort((a, b) => a.category.localeCompare(b.category) || a.courseCode.localeCompare(b.courseCode));
}

/**
 * Official credit hours and contact hours of a catalogue course, kept apart. The shared resolveCreditHours
 * (schedulingRules.js) falls back to contact hours for other requirements; FR60 deliberately does not, because the
 * additional courses are priced as extra hours.
 */
export function courseHours(course) {
  const official = Number(course?.creditHours);
  const contact = Number(course?.contactHours?.total);
  const creditHours = Number.isFinite(official) && official > 0 ? official : null;
  return { creditHours, contactHours: Number.isFinite(contact) && contact > 0 ? contact : null, officialCreditHoursMissing: creditHours === null };
}

/** Courses whose official credit hours are missing: no new or changed extra-hours request may be built from them. */
export const coursesMissingCreditHours = (courses = []) => courses.filter((course) => !(Number(course.creditHours) > 0));

export function countSelection(courses = []) {
  const core = courses.filter((c) => c.category === CATEGORY.CORE).length;
  const humanities = courses.filter((c) => c.category === CATEGORY.HUMANITIES).length;
  return {
    core, humanities, total: courses.length,
    limits: { core: MAX_CORE_COURSES, humanities: MAX_HUMANITIES_COURSES, total: MAX_ADDITIONAL_COURSES },
  };
}

const isHexId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

/**
 * Validate the submitted offering ids against the project term and the FR60 rules. Returns the course entries.
 * Every check is done here on the server; nothing the browser sends about eligibility or category is trusted.
 */
export function resolveAdditionalCourses(offeringIds, ctx, draftCodes = new Set()) {
  if (offeringIds === undefined || offeringIds === null) offeringIds = [];
  if (!Array.isArray(offeringIds)) {
    throw new BachelorProjectError(400, 'INVALID_COURSE_SELECTION', 'additionalOfferingIds must be a list of offering ids.', 'Select the additional courses from the list.');
  }
  const invalid = offeringIds.filter((value) => !isHexId(value));
  if (invalid.length) {
    throw new BachelorProjectError(400, 'INVALID_COURSE_SELECTION', `${invalid.length} selected course id(s) are not valid.`, 'Refresh the list of additional courses and select them again.');
  }
  const ids = offeringIds.map((value) => value.toLowerCase());
  if (new Set(ids).size !== ids.length) {
    throw new BachelorProjectError(400, 'DUPLICATE_COURSE_SELECTION', 'The same course was selected more than once.', 'Select each additional course only once.');
  }

  const offeringsById = new Map([...ctx.offeringByCourseId.values()].map((o) => [String(o._id).toLowerCase(), o]));
  const courseById = new Map(ctx.catalogue.map((c) => [String(c._id), c]));
  const entries = [];
  const seenCourses = new Set();
  for (const id of ids) {
    const offering = offeringsById.get(id);
    const course = offering ? courseById.get(String(offering.course)) : null;
    if (!offering || !course) {
      throw new BachelorProjectError(422, 'OFFERING_NOT_IN_PROJECT_TERM', `A selected course is not offered in ${ctx.term.name}.`,
        `Only offerings of the project term (${ctx.term.name}) can be selected. Refresh the list and select again.`);
    }
    if (seenCourses.has(String(course._id))) {
      throw new BachelorProjectError(400, 'DUPLICATE_COURSE_SELECTION', `${course.code} was selected more than once.`, 'Select each additional course only once.');
    }
    seenCourses.add(String(course._id));
    const result = evaluateAdditionalCourse(course, ctx, draftCodes);
    if (!result.eligible) throw new BachelorProjectError(422, result.code, result.reason, result.hint);
    entries.push({ offeringId: String(offering._id), courseCode: course.code, courseName: course.name, creditHours: result.creditHours, contactHours: result.contactHours, category: result.category });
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

/** Same set of course codes, regardless of order. */
export function sameCourseSelection(a = [], b = []) {
  const key = (list) => list.map((c) => normalizeCode(c.courseCode)).sort().join('|');
  return key(a) === key(b);
}

/**
 * Whether the additional courses are in the usable schedule, decided only from the real request and schedule:
 * the Coordinator approved the request, the extra-hours workflow settled it (Settled = paid, Deferred = the
 * workflow's next-installment option, Reqs 90-95), AND every course sits in the project-term schedule locked to
 * that request (the activation step did run).
 */
export function additionalCoursesUsable(request, projectSchedule, courses = []) {
  if (!request || !courses.length) return false;
  if (request.coordinatorDecision !== 'Approved') return false;
  if (!['Settled', 'Deferred'].includes(request.settlementStatus)) return false;
  const locked = new Set((projectSchedule?.courses || [])
    .filter((c) => String(c.extraHoursRequest || '') === String(request._id))
    .map((c) => normalizeCode(c.courseCode)));
  return courses.every((c) => locked.has(normalizeCode(c.courseCode)));
}

/**
 * A request that no longer holds the selection: rejected by the Coordinator, withdrawn by the Advisor (FR96) or
 * refunded (FR102). A new request may then be submitted for the project's courses.
 */
export const requestClosed = (request) => Boolean(request && (request.coordinatorDecision === 'Rejected' || request.withdrawnAt || request.settlementStatus === 'Refunded'));
/** Undecided and not withdrawn: the selection may still update this same request. */
export const requestPendingOpen = (request) => Boolean(request && request.coordinatorDecision === 'Pending' && !request.withdrawnAt && !request.decidedAt);

/** What the additional courses are waiting for, for the panel. */
export function activationBlocker(request, usable) {
  if (!request) return null;
  if (usable) return null;
  if (request.withdrawnAt) return 'The extra-hours request was withdrawn. Save the Bachelor Project again to submit a new request, or remove the additional courses.';
  if (request.settlementStatus === 'Refunded') return 'The extra hours were refunded, so the courses left the schedule. Save the Bachelor Project again to submit a new request, or remove the additional courses.';
  if (request.coordinatorDecision === 'Pending') return 'Waiting for the Coordinator to approve the extra-hours request.';
  if (request.coordinatorDecision === 'Rejected') return 'The Coordinator rejected the extra-hours request. Change the selection to submit a new request, or remove the additional courses.';
  if (!['Settled', 'Deferred'].includes(request.settlementStatus)) return 'Approved. Waiting for the student to pay (or choose the next installment) for the extra hours.';
  return 'The extra-hours request is settled, but the courses are not in the project-term schedule. Ask the Coordinator to check the activation.';
}
