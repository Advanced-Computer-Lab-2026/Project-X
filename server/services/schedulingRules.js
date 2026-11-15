export class SchedulingError extends Error {
  constructor(status, message, hint = 'Review the selected term, group and slots, then retry.') {
    super(message); this.status = status; this.hint = hint;
  }
}
export const requireRule = (condition, message, status = 400, hint) => {
  if (!condition) throw new SchedulingError(status, message, hint);
};

export function inclusiveDeadline(dateValue) {
  if (!dateValue) return NaN;
  const date = new Date(dateValue);
  const time = date.getTime();
  if (!Number.isFinite(time)) return NaN;
  const isMidnightUtc = (date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0);
  const isMidnightLocal = (date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0 && date.getMilliseconds() === 0);
  return (isMidnightUtc || isMidnightLocal) ? time + 86400000 : time;
}

export function isDeadlinePassed(dateValue, now = new Date()) {
  const deadlineTime = inclusiveDeadline(dateValue);
  if (!Number.isFinite(deadlineTime)) return true;
  const currentTime = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return deadlineTime <= currentTime;
}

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
      `Timetable clash on ${a.day}: ${a.courseCode || a.type} and ${b.courseCode || b.type}.`, 400,
      'Pick a slot on another day or at another time, or change the clashing slot first.');
  }
}
// Credit hours of a course: explicit creditHours > 0, else the workbook's total contact hours > 0, else null.
// The provided curriculum workbook has a Total Hours column and no separate
// credit-hours column; the curriculum import maps that total into creditHours.
export const resolveCreditHours = (course) => {
  const explicitCredits = Number(course?.creditHours);
  const workbookTotalHours = Number(course?.contactHours?.total);
  return Number.isFinite(explicitCredits) && explicitCredits > 0 ? explicitCredits
    : Number.isFinite(workbookTotalHours) && workbookTotalHours > 0 ? workbookTotalHours : null;
};
// A schedule selects one time option for each required weekly meeting.
export function selectCourseSlots(offering, slotIds, major, semester, groupNumber = '') {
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
  if (groupNumber) requireRule(selected.every(slot => !slot.group || slot.group === 'All' || String(slot.group) === String(groupNumber)),
    `Choose only Group ${groupNumber} options for ${offering.course.code}.`);
  const hoursByType = { Lecture: offering.course.contactHours?.lecture, Tutorial: offering.course.contactHours?.tutorial, Lab: offering.course.contactHours?.lab };
  const requiredTypes = Object.entries(hoursByType).filter(([, hours]) => Number(hours) > 0).map(([type]) => type);
  for (const type of new Set([...all.map(slot => slot.type), ...requiredTypes])) {
    const chosen = selected.filter(slot => slot.type === type);
    const hours = Number(hoursByType[type]);
    const expected = Number.isFinite(hours) && hours > 0 ? Math.ceil(hours / 2) : 1;
    requireRule(chosen.length === expected, `Select exactly one ${type} slot and room for each required meeting of ${offering.course.code}.`, 400,
      `Edit the schedule and choose ${expected} ${type.toLowerCase()} time option${expected === 1 ? '' : 's'}, one for each required meeting.`);
    if (expected > 1 || chosen.some(slot => slot.meetingNumber != null)) {
      const meetingNumbers = chosen.map(slot => Number(slot.meetingNumber));
      requireRule(meetingNumbers.every(Number.isInteger) && new Set(meetingNumbers).size === expected
        && meetingNumbers.every(number => number >= 1 && number <= expected),
      `Select one distinct ${type} time option for each numbered meeting of ${offering.course.code}.`);
    }
  }
  const creditHours = resolveCreditHours(offering.course);
  return { offeringId: offering._id, courseCode: offering.course.code, courseName: offering.course.name, creditHours,
    slots: selected.map(slot => ({ slotId: slot._id, type: slot.type, group: slot.group, day: slot.day, period: slot.period,
      meetingNumber: slot.meetingNumber, startTime: slot.startTime, endTime: slot.endTime, location: slot.location })) };
}
export function assertCompleteCourses(courses) {
  requireRule(Array.isArray(courses) && courses.length > 0, 'The schedule must contain courses.');
  requireRule(new Set(courses.map(c => c.courseCode)).size === courses.length, 'A course can appear only once in a schedule.');
  for (const course of courses) {
    requireRule(course.slots?.length > 0, 'Each course needs its required timetable slots.');
    requireRule(new Set(course.slots.map(slot => `${slot.type}:${slot.meetingNumber ?? 1}`)).size === course.slots.length,
      `Choose only one slot and room for each component of ${course.courseCode}.`);
  }
  assertNoClashes(courses.flatMap(c => (c.slots || []).map(s => ({ ...(s.toObject ? s.toObject() : s), courseCode: c.courseCode }))));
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
export function scheduleCourseView(courses = []) {
  const creditHoursKnown = courses.every(course => Number.isFinite(Number(course.creditHours)) && Number(course.creditHours) > 0);
  const schedule = courses.flatMap(c => (c.slots || []).map(s => ({ ...(s.toObject ? s.toObject() : s), offeringId: c.offeringId, courseCode: c.courseCode, courseName: c.courseName })));
  schedule.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || String(a.startTime).localeCompare(String(b.startTime)));
  return { registeredCourses: courses.map(c => ({ courseCode: c.courseCode, courseName: c.courseName, creditHours: Number.isFinite(Number(c.creditHours)) && Number(c.creditHours) > 0 ? Number(c.creditHours) : null })),
    totalCreditHours: creditHoursKnown ? courses.reduce((sum, c) => sum + Number(c.creditHours), 0) : null, creditHoursKnown, schedule,
    daysOff: DAYS.filter(day => !schedule.some(s => s.day === day)) };
}

export function scheduleView(student, term, record) {
  return { student: { studentId: student.studentId, fullName: student.fullName, major: student.major, semester: student.semester },
    academicTerm: { termId: term._id, name: term.name }, status: record.status, complete: record.complete,
    group: { templateId: record.template, name: record.groupNumber || 'Individual schedule' },
    ...scheduleCourseView(record.courses), validationIssues: record.validationIssues || [] };
}
