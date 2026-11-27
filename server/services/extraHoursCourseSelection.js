import StudentSchedule from '../models/StudentSchedule.js';
import { loadAdvisingContext, evaluateCourseEligibility } from './advisingEligibility.js';
import { graduationAcademicHistory } from './graduationAcademicHistory.js';
import { normalizeCode } from './advisingAllowance.js';
import { SchedulingError } from './schedulingRules.js';

const belongsToCurriculum = (course, student) => course.curriculumPlacements?.length
  ? course.curriculumPlacements.some(p => ['Common', student.major].includes(p.scope))
  : [student.major, student.faculty, 'MET'].some(major => major && String(course.major || '').toUpperCase() === String(major).toUpperCase());

export function buildExtraHoursCourseOptions(ctx, schedules = []) {
  const remaining = new Set(graduationAcademicHistory(ctx.student, ctx.catalogue, ctx.records, schedules).remaining.map(c => normalizeCode(c.courseCode)));
  const previous = new Set(ctx.records.map(r => normalizeCode(r.courseCode)));
  const schedule = schedules.find(s => String(s.academicTerm) === String(ctx.termId));
  return ctx.catalogue.filter(course => belongsToCurriculum(course, ctx.student) && remaining.has(normalizeCode(course.code))).map(course => {
    // Extra-hours requests explicitly allow retakes; the other advising eligibility
    // checks (prerequisites, semester, season, published offering) still apply.
    // Evaluate retakes through the same read-only eligibility checks without
    // changing FR63/70's rule that mandatory courses belong in their own step.
    const latestAttempts = new Map(ctx.latestAttempts);
    latestAttempts.delete(normalizeCode(course.code));
    const result = evaluateCourseEligibility(course, { ...ctx, latestAttempts });
    const row = schedule?.courses?.find(c => normalizeCode(c.courseCode) === normalizeCode(course.code));
    const hours = Number(course.creditHours) > 0 ? Number(course.creditHours) : Number(course.contactHours?.total);
    let reasonCode = result.code || null, blockedReason = result.reason || '';
    if (result.eligible && !(Number.isFinite(hours) && hours > 0)) {
      reasonCode = 'CREDIT_HOURS_UNKNOWN'; blockedReason = 'Course credit hours are missing. Ask the Administrator to correct the catalogue.';
    } else if (result.eligible && !row && result.offering.enrolledCount >= result.offering.capacity) {
      reasonCode = 'OFFERING_FULL'; blockedReason = 'This offering has no remaining seats. Choose another course or ask the Administrator to review capacity.';
    }
    if (row?.extraHoursRequest) { reasonCode = 'EXTRA_HOURS_COURSE_LOCKED'; blockedReason = 'This course is already linked to an extra-hours request.'; }
    if (schedule?.status === 'Processed') { reasonCode = 'SCHEDULE_PROCESSED'; blockedReason = 'Reopen the processed schedule before requesting additional courses.'; }
    const isRepeated = previous.has(normalizeCode(course.code));
    return { code: course.code, name: course.name, creditHours: Number.isFinite(hours) && hours > 0 ? hours : null,
      isRepeated, pricePerHour: isRepeated ? 1000 : 800, eligible: !reasonCode, reasonCode, blockedReason };
  }).sort((a, b) => a.code.localeCompare(b.code));
}

export async function loadExtraHoursCourseOptions(student, term, records = null, session = null) {
  let schedulesQuery = StudentSchedule.find({ student: student._id }).select('academicTerm status courses');
  if (session && typeof schedulesQuery.session === 'function') schedulesQuery = schedulesQuery.session(session);
  const [ctx, schedules] = await Promise.all([
    loadAdvisingContext({ student, term, records, session }),
    schedulesQuery.lean(),
  ]);
  return buildExtraHoursCourseOptions(ctx, schedules);
}

export function validateExtraHoursCourseSelection(courses, options) {
  const byCode = new Map(options.map(c => [normalizeCode(c.code), c]));
  const seen = new Set();
  return courses.map(item => {
    const code = normalizeCode(item?.courseCode);
    if (seen.has(code)) throw new SchedulingError(400, `Course ${code} appears more than once.`, 'Select each course only once in the request.');
    seen.add(code);
    const course = byCode.get(code);
    if (!course) throw new SchedulingError(422, `${code} is not one of this student's remaining curriculum courses.`, 'Refresh the course list and choose an uncompleted course from the student’s own curriculum.');
    if (!course.eligible) throw new SchedulingError(422, course.blockedReason, 'Choose an eligible course, or correct the prerequisite, offering, or schedule issue before retrying.');
    const hours = Number(item.creditHours);
    if (!Number.isFinite(hours) || hours < 1 || hours > course.creditHours) {
      throw new SchedulingError(400, `Requested hours for ${course.code} must be between 1 and ${course.creditHours}.`, 'Use the credit-hour limit shown beside the selected course.');
    }
    return { courseCode: course.code, courseName: course.name, creditHours: hours };
  });
}
