export class SchedulingError extends Error {
  constructor(status, message, hint = 'Review the selected term, group and slots, then retry.') {
    super(message); this.status = status; this.hint = hint;
  }
}
export const requireRule = (condition, message, status = 400, hint) => {
  if (!condition) throw new SchedulingError(status, message, hint);
};
export const DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const minutes = value => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value || '')) return null;
  const [hours, mins] = value.split(':').map(Number); return hours * 60 + mins;
};
export function assertNoClashes(slots) {
  for (let i = 0; i < slots.length; i++) {
    const a = slots[i];
    requireRule(DAYS.includes(a.day) && a.location, 'Every slot needs a day and room.');
    const start = minutes(a.startTime), end = minutes(a.endTime);
    requireRule(start !== null && end !== null && end > start, 'Every selected slot needs valid start and end times.');
    for (const b of slots.slice(0, i)) requireRule(a.day !== b.day || start >= minutes(b.endTime) || minutes(b.startTime) >= end,
      `Timetable clash on ${a.day}: ${a.courseCode || a.type} and ${b.courseCode || b.type}.`);
  }
}
// A component group may meet more than once per week: select all its meetings.
export function selectCourseSlots(offering, slotIds, major, semester, groupNumber) {
  requireRule(offering.course && offering.status === 'Open', 'Use an open published course offering.');
  if (offering.eligibleCohorts?.length) {
    requireRule(offering.eligibleCohorts.some(cohort => cohort.major === major && cohort.semester === semester), 'Offering is not eligible for this major and semester.');
  } else {
    requireRule(!offering.eligibleMajors?.length || offering.eligibleMajors.includes(major), 'Offering is not eligible for this major.');
    requireRule(!offering.eligibleSemesters?.length || offering.eligibleSemesters.includes(semester), 'Offering is not eligible for this semester.');
  }
  requireRule(Array.isArray(slotIds) && slotIds.length > 0 && new Set(slotIds.map(String)).size === slotIds.length, 'Select distinct lecture, tutorial and lab slots.');
  const all = offering.scheduleSlots || [];
  const selected = all.filter(slot => slotIds.map(String).includes(String(slot._id)));
  requireRule(selected.length === slotIds.length, 'A selected slot no longer exists.');
  requireRule(all.length > 0, 'This offering has no timetable slots.');
  if (groupNumber !== undefined && groupNumber !== null && String(groupNumber).trim()) {
    const targetGroup = String(groupNumber).trim();
    requireRule(selected.every(slot => (slot.group || 'All') === 'All' || String(slot.group) === targetGroup),
      `Group ${targetGroup} must use its matching course sections.`);
  }
  const hoursByType = { Lecture: offering.course.contactHours?.lecture, Tutorial: offering.course.contactHours?.tutorial, Lab: offering.course.contactHours?.lab };
  const requiredTypes = Object.entries(hoursByType).filter(([, hours]) => Number(hours) > 0).map(([type]) => type);
  for (const type of new Set([...all.map(slot => slot.type), ...requiredTypes])) {
    const chosen = selected.filter(slot => slot.type === type);
    requireRule(chosen.length > 0, `Select the required ${type} group for ${offering.course.code}.`);
    const groups = new Set(chosen.map(slot => slot.group || 'All'));
    requireRule(groups.size === 1, `Select only one ${type} group for ${offering.course.code}.`);
    const group = [...groups][0];
    requireRule(chosen.length === all.filter(slot => slot.type === type && (slot.group || 'All') === group).length, `Select every meeting of ${type} group ${group}.`);
    const hours = hoursByType[type];
    if (Number.isFinite(Number(hours)) && Number(hours) > 0 && Number(hours) % 2 === 0) {
      requireRule(chosen.length === Number(hours) / 2,
        `${offering.course.code} needs ${Number(hours) / 2} ${type.toLowerCase()} meeting${Number(hours) === 2 ? '' : 's'} per week according to the workbook.`);
    }
  }
  return { offeringId: offering._id, courseCode: offering.course.code, courseName: offering.course.name, creditHours: offering.course.creditHours,
    slots: selected.map(slot => ({ slotId: slot._id, type: slot.type, group: slot.group, day: slot.day, period: slot.period,
      startTime: slot.startTime, endTime: slot.endTime, location: slot.location })) };
}
export function assertCompleteCourses(courses) {
  requireRule(Array.isArray(courses) && courses.length > 0, 'The schedule must contain courses.');
  requireRule(new Set(courses.map(c => c.courseCode)).size === courses.length, 'A course can appear only once in a schedule.');
  for (const course of courses) requireRule(course.slots?.length > 0, 'Each course needs its required weekly meeting slots.');
  assertNoClashes(courses.flatMap(c => c.slots.map(s => ({ ...(s.toObject ? s.toObject() : s), courseCode: c.courseCode }))));
}
export function canViewSchedule(role, studentType, record) {
  if (role === 'NORMAL_STUDENT') return studentType === 'Normal' && record.status === 'Processed' && record.complete && !record.validationIssues?.length;
  if (role === 'ADVISING_STUDENT') return studentType === 'Advising' && record.complete && !record.validationIssues?.length && ['Ready for Student Review', 'Processed'].includes(record.status);
  if (role === 'ADVISOR') return studentType === 'Advising';
  return ['COORDINATOR', 'ADMINISTRATOR'].includes(role);
}
export const sameSubjects = (a, b) => {
  const codes = values => new Set(values.map(v => v.courseCode.trim().toUpperCase()));
  const x = codes(a), y = codes(b);
  return x.size > 0 && x.size === y.size && [...x].every(code => y.has(code));
};
export function scheduleView(student, term, record) {
  const courses = record.courses || [];
  const creditHoursKnown = courses.every(course => Number.isFinite(Number(course.creditHours)) && Number(course.creditHours) > 0);
  const schedule = courses.flatMap(c => c.slots.map(s => ({ ...(s.toObject ? s.toObject() : s), offeringId: c.offeringId, courseCode: c.courseCode, courseName: c.courseName })));
  schedule.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || String(a.startTime).localeCompare(String(b.startTime)));
  return { student: { studentId: student.studentId, fullName: student.fullName, major: student.major, semester: student.semester },
    academicTerm: { termId: term._id, name: term.name }, status: record.status, complete: record.complete,
    group: { templateId: record.template, name: record.groupNumber || 'Individual schedule' },
    registeredCourses: courses.map(c => ({ courseCode: c.courseCode, courseName: c.courseName, creditHours: Number.isFinite(Number(c.creditHours)) && Number(c.creditHours) > 0 ? Number(c.creditHours) : null })),
    totalCreditHours: creditHoursKnown ? courses.reduce((sum, c) => sum + Number(c.creditHours), 0) : null, creditHoursKnown, schedule,
    daysOff: DAYS.filter(day => !schedule.some(s => s.day === day)), validationIssues: record.validationIssues || [] };
}
