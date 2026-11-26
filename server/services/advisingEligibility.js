// Req 63 (mandatory courses) and Req 70 (other eligible courses) for the advising draft schedule.
// NOTE: the passed/removalApproved/elective semantics follow server/services/remainingCourses.js on
// origin/graduation-plans (codes normalized by stripping whitespace and upper-casing, electives are options).
// Unify with it once graduation-plans is merged; it is intentionally not imported because it is not on this branch.
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import { resolveCreditHours } from './schedulingRules.js';
import { isGermanCourse } from './germanCourses.js';
import { normalizeCode, latestAttemptsByCode, passedCodeSet, curriculumSemester } from './advisingAllowance.js';

export { normalizeCode };

const CATALOGUE_FIELDS = 'code name creditHours contactHours type major recommendedSemester offeringSeason prerequisites curriculumPlacements';
const SEASONS = ['Winter', 'Spring', 'Summer'];

// DECIDED: "semester progression" means a student may take courses placed up to their own semester
// (earlier-semester courses they never passed remain eligible). Courses placed in a later semester are not offered yet.
export const SEMESTER_LOOKAHEAD = 0;

// Season of a term from its name ("Winter 2026" -> Winter), or null when the name carries no season.
export function termSeason(term) {
  const name = String(term?.name || '');
  return SEASONS.find(season => new RegExp(`\\b${season}\\b`, 'i').test(name)) || null;
}

// GUC curriculum semesters alternate: odd semesters run in Winter, even ones in Spring.
// Used only when the catalogue has no explicit offeringSeason for the course.
export function courseSeason(course, major) {
  if (isGermanCourse(course)) return 'All';
  if (course.offeringSeason) return String(course.offeringSeason).trim();
  const placement = (course.curriculumPlacements || []).find(p => p.scope === major)
    || (course.curriculumPlacements || []).find(p => p.scope === 'Common');
  if (!placement?.semester) return null;
  return placement.semester % 2 === 1 ? 'Winter' : 'Spring';
}

// Everything the eligibility and validation rules need, loaded once per request.
// `records` may be passed in when the caller already loaded them.
export async function loadAdvisingContext({ student, term, records = null, catalogue: suppliedCatalogue = null, offerings: suppliedOfferings = null, session = null }) {
  const termId = term._id;
  const courseRecordsQuery = records ?? CourseRecord.find({ student: student._id }).lean();
  const catalogueQuery = suppliedCatalogue ?? Course.find({}).select(CATALOGUE_FIELDS).lean();
  const offeringsQuery = suppliedOfferings ?? CourseOffering.find({ academicTerm: termId }).lean();
  for (const query of [courseRecordsQuery, catalogueQuery, offeringsQuery]) {
    if (session && typeof query?.session === 'function') query.session(session);
  }
  const [courseRecords, catalogue, offerings] = await Promise.all([
    courseRecordsQuery,
    catalogueQuery,
    offeringsQuery,
  ]);
  const courseByCode = new Map(catalogue.map(course => [normalizeCode(course.code), course]));
  const offeringsById = new Map(offerings.map(offering => [String(offering._id), offering]));
  const offeringByCourseId = new Map(offerings.map(offering => [String(offering.course), offering]));
  return {
    student, term, termId,
    records: courseRecords, catalogue, courseByCode, offeringsById, offeringByCourseId,
    passed: passedCodeSet(courseRecords),
    latestAttempts: latestAttemptsByCode(courseRecords),
  };
}

// Credit hours of a catalogue course; falls back to the hours stored on the student's own record, else null.
const hoursFor = (course, record) => {
  const resolved = resolveCreditHours(course);
  if (resolved !== null) return resolved;
  return Number(record?.creditHours) > 0 ? Number(record.creditHours) : null;
};

// Req 63: mandatory courses = latest attempt failed or unattended, not passed since, and removal not approved.
// Each carries whether a PUBLISHED (status Open) offering exists in the selected term, so the UI can flag it.
export function getMandatoryCourses(ctx, draftCodes = new Set()) {
  const items = [];
  for (const [code, record] of ctx.latestAttempts) {
    if (!['failed', 'unattended'].includes(record.status) || record.removalApproved) continue;
    if (ctx.passed.has(code)) continue;
    const course = ctx.courseByCode.get(code) || null;
    const offering = course ? ctx.offeringByCourseId.get(String(course._id)) || null : null;
    const published = offering?.status === 'Open';
    items.push({
      courseCode: course?.code || record.courseCode,
      courseName: course?.name || record.courseName,
      creditHours: hoursFor(course, record),
      status: record.status,
      semester: record.semester ?? null,
      academicYear: record.academicYear,
      term: record.term,
      grade: record.grade ?? null,
      selected: draftCodes.has(code),
      hasPublishedOffering: Boolean(published),
      offeringId: published ? offering._id : null,
      noOfferingReason: published ? null
        : !course ? 'This course is not in the catalogue.'
          : !offering ? 'No offering exists for this course in the selected term.'
            : `Its offering in this term is ${offering.status}, not published.`,
    });
  }
  return items.sort((a, b) => (a.semester ?? 99) - (b.semester ?? 99) || a.courseCode.localeCompare(b.courseCode));
}

// Does the offering accept the student's major? Semester restrictions are NOT applied here because a student
// in semester 6 may legitimately retake a semester 3 course.
const offeringAcceptsMajor = (offering, major) => {
  if (offering.eligibleCohorts?.length) return offering.eligibleCohorts.some(cohort => cohort.major === major);
  return !offering.eligibleMajors?.length || offering.eligibleMajors.includes(major);
};

// Req 70/71: decides whether ONE catalogue course can be added as an "other" (non-mandatory) course.
// Returns { eligible: true, offering } or { eligible: false, code, reason, hint }.
export function evaluateCourseEligibility(course, ctx, draftCodes = new Set()) {
  const { student } = ctx;
  const code = normalizeCode(course.code);
  const no = (reasonCode, reason, hint) => ({ eligible: false, code: reasonCode, reason, hint });

  if (ctx.passed.has(code)) return no('ALREADY_COMPLETED', `${course.code} is already passed.`, 'Choose a course the student has not completed.');
  const attempt = ctx.latestAttempts.get(code);
  if (attempt?.removalApproved) return no('REMOVAL_APPROVED', `${course.code} was removed from this student's requirements.`, 'Choose a different course.');
  if (attempt && ['failed', 'unattended'].includes(attempt.status)) {
    return no('MANDATORY_COURSE', `${course.code} is a mandatory course for this student (${attempt.status}).`, 'Add it from the mandatory courses step instead.');
  }
  if (draftCodes.has(code)) return no('ALREADY_IN_DRAFT', `${course.code} is already in the draft.`, 'Pick a course that is not in the draft yet.');

  // Curriculum membership and semester progression.
  const placements = course.curriculumPlacements || [];
  if (placements.length) {
    const semester = curriculumSemester(course, student.major);
    if (semester === null) return no('NOT_IN_CURRICULUM', `${course.code} is not part of the ${student.major} curriculum.`, 'Choose a course from the student\'s own major or the common courses.');
    if (semester > Number(student.semester) + SEMESTER_LOOKAHEAD) {
      return no('SEMESTER_NOT_REACHED', `${course.code} belongs to semester ${semester}, but the student is in semester ${student.semester}.`, 'Choose a course from the student\'s current or earlier semesters.');
    }
  } else if (course.type !== 'elective') {
    const major = String(course.major || '').toUpperCase();
    if (!['core', 'huma'].includes(course.type) || !(major === String(student.major).toUpperCase() || major === 'MET')) {
      return no('NOT_IN_CURRICULUM', `${course.code} is not a required course for the ${student.major} major.`, 'Choose a course from the student\'s own major or an elective.');
    }
    const semester = curriculumSemester(course, student.major);
    if (semester !== null && semester > Number(student.semester) + SEMESTER_LOOKAHEAD) {
      return no('SEMESTER_NOT_REACHED', `${course.code} is recommended for semester ${semester}, but the student is in semester ${student.semester}.`, 'Choose a course from the student\'s current or earlier semesters.');
    }
  }

  // Offered in the selected season?
  const termName = termSeason(ctx.term);
  const season = courseSeason(course, student.major);
  if (termName && season && season.toLowerCase() !== 'all' && termName.toLowerCase() !== season.toLowerCase()) {
    return no('NOT_OFFERED_IN_SEASON', `${course.code} is offered in ${season}, but the selected term is ${termName}.`, 'Choose a course offered in the selected term\'s season.');
  }

  // Published offering in the selected term.
  const offering = ctx.offeringByCourseId.get(String(course._id));
  if (!offering) return no('NO_PUBLISHED_OFFERING', `${course.code} has no offering in the selected term.`, 'Ask the Coordinator to create and publish an offering, or choose another course.');
  if (offering.status !== 'Open') return no('NO_PUBLISHED_OFFERING', `${course.code} has an offering in this term, but it is ${offering.status}, not published.`, 'Ask the Coordinator to publish the offering, or choose another course.');
  if (!offeringAcceptsMajor(offering, student.major)) {
    return no('OFFERING_NOT_FOR_MAJOR', `The offering of ${course.code} is not open to the ${student.major} major.`, 'Choose a course that is open to the student\'s major.');
  }

  // Prerequisites must be passed (a course in the same draft does not count).
  const missing = (course.prerequisites || []).map(normalizeCode).filter(p => p && !ctx.passed.has(p));
  if (missing.length) {
    return no('PREREQUISITES_NOT_MET', `${course.code} requires ${missing.join(', ')}, which the student has not passed.`, `Pass ${missing.join(', ')} first, or choose another course.`);
  }
  return { eligible: true, offering };
}

// Req 70: other eligible courses in the selected term (mandatory courses are handled by Req 63).
export function listEligibleCourses(ctx, draftCodes = new Set()) {
  const items = [];
  for (const course of ctx.catalogue) {
    const result = evaluateCourseEligibility(course, ctx, draftCodes);
    if (!result.eligible) continue;
    const creditHours = resolveCreditHours(course);
    items.push({
      courseId: course._id,
      courseCode: course.code,
      courseName: course.name,
      creditHours,
      creditHoursKnown: creditHours !== null,
      type: course.type ?? null,
      semester: curriculumSemester(course, ctx.student.major),
      prerequisites: course.prerequisites || [],
      offeringId: result.offering._id,
    });
  }
  return items.sort((a, b) => (a.semester ?? 99) - (b.semester ?? 99) || a.courseCode.localeCompare(b.courseCode));
}
