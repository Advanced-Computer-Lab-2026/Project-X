import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { latestAttemptsByCode, normalizeCode } from './advisingAllowance.js';
const planningCreditHours = course => {
  const explicit = Number(course.creditHours);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  // Project convention: MET/DMET Total Hours is the planning credit-hour value.
  const total = Number(course.contactHours?.total);
  return Number.isFinite(total) && total > 0 ? total : null;
};
export function graduationOfferingSeasons(course, major) {
  const placement = (course.curriculumPlacements || []).find(item => item.scope === major)
    || (course.curriculumPlacements || []).find(item => item.scope === 'Common');
  const number = /^(?:\D+)(\d{3,4})$/.exec(normalizeCode(course.code))?.[1];
  const semester = Number(placement?.semester ?? course.recommendedSemester ?? (number ? number.slice(0, -2) : NaN));
  if (Number.isInteger(semester) && semester >= 1 && semester <= 10) return `${semester % 2 ? 'Winter' : 'Spring'}/Summer`;
  // Legacy courses without a curriculum semester retain configured normal seasons.
  const configured = String(course.offeringSeason || '').split(/[,/;|]+/).map(value => value.trim().toLowerCase());
  return [...['Winter', 'Spring'].filter(season => configured.includes(season.toLowerCase())), 'Summer'].join('/');
}

// Graduation-specific obligations. Do not change the shared academic-record view.
export function graduationAcademicHistory(student, catalogue, records, schedules = []) {
  const warnings = [], latest = latestAttemptsByCode(records);
  const completed = records.filter(record => record.status === 'passed');
  const passed = new Set(completed.map(record => normalizeCode(record.courseCode)));
  const selected = new Set(schedules.flatMap(schedule => (schedule.courses || []).map(course => normalizeCode(course.courseCode))));
  const current = schedules.flatMap(schedule => schedule.courses || []);
  const byCode = new Map(), remaining = [];
  const matches = course => (course.curriculumPlacements || []).length
    ? course.curriculumPlacements.some(item => item.scope === 'Common' || item.scope === student.major)
    : [student.major, student.faculty].some(value => value && String(course.major || '').toUpperCase() === String(value).toUpperCase());
  for (const course of catalogue) {
    const code = normalizeCode(course.code);
    if (byCode.has(code) && (matches(course) || latest.has(code) || selected.has(code))) warnings.push(`Duplicate catalogue code ${code}. Ask the Administrator to resolve it.`);
    byCode.set(code, course);
    const attempt = latest.get(code);
    if (passed.has(code) || attempt?.removalApproved) continue;
    const obligation = Boolean(attempt) || selected.has(code);
    if (!matches(course) && !obligation) continue;
    if (course.type === 'elective' && !obligation) continue;
    remaining.push({ _id: course._id, courseCode: course.code, courseName: course.name,
      creditHours: planningCreditHours(course),
      prerequisites: course.prerequisites || [], offeringSeason: graduationOfferingSeasons(course, student.major) });
  }
  for (const [code, attempt] of latest) {
    if (!byCode.has(code) && !passed.has(code) && !attempt.removalApproved) warnings.push(`Outstanding course ${code} is missing from the catalogue. Ask the Administrator to restore it.`);
  }
  for (const code of selected) if (!byCode.has(code) && !passed.has(code) && !latest.get(code)?.removalApproved) warnings.push(`Selected course ${code} is missing from the catalogue. Ask the Administrator to restore it.`);
  if (!catalogue.some(matches)) warnings.push('No curriculum is configured for this student. Ask the Administrator to restore the catalogue.');
  if (!['CS', 'DMET'].includes(student.major)) warnings.push('The student major must be declared before graduation requirements can be confirmed. Ask the Administrator to correct it.');
  return { completed, current, remaining: remaining.sort((a, b) => a.courseCode.localeCompare(b.courseCode)), requirementWarnings: [...new Set(warnings)] };
}

export async function loadGraduationAcademicHistory(student, { courses = Course, records = CourseRecord, schedules = StudentSchedule } = {}) {
  const [catalogue, history, scheduleRows] = await Promise.all([
    courses.find().lean(), records.find({ student: student._id }).lean(),
    schedules.find({ student: student._id }).select('courses').lean(),
  ]);
  student.courseRecord = graduationAcademicHistory(student, catalogue, history, scheduleRows);
  return student;
}
