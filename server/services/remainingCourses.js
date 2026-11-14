const normalize = value => String(value || '').replace(/\s+/g, '').toUpperCase();
// The shared language requirements in the supplied MET/DMET curriculum.
const languages = new Set(['AS102', 'SM101', 'CPS402', 'RPW401', 'DE101', 'DE202', 'DE303', 'DE404']);

export function remainingCoursesForStudent(student, catalogue, records, current) {
  const passed = new Set(records.filter(item => item.status === 'passed').map(item => normalize(item.courseCode)));
  const enrolled = new Set(current.map(item => normalize(item.courseCode)));
  const attempted = new Set(records.filter(item => ['failed', 'unattended'].includes(item.status) && !item.removalApproved).map(item => normalize(item.courseCode)));
  const removed = new Set(records.filter(item => item.removalApproved).map(item => normalize(item.courseCode)));
  const remaining = catalogue.filter(course => {
    const key = normalize(course.code);
    if (passed.has(key) || enrolled.has(key)) return false;
    // Failed/unattended courses are student-specific obligations, including selected electives.
    if (attempted.has(key)) return true;
    if (removed.has(key)) return false;
    // A catalogue elective is an option, not an individual student's selection.
    if (course.type === 'elective') return false;
    const placements = course.curriculumPlacements || [];
    if (placements.length) return placements.some(item => item.scope === 'Common' || item.scope === student.major);
    if (languages.has(key)) return true;
    // Legacy operational courses need an explicit matching major and required-course type.
    return ['core', 'huma'].includes(course.type) && String(course.major || '').toUpperCase() === String(student.major).toUpperCase();
  }).map(course => ({ _id: course._id, courseCode: course.code, courseName: course.name, creditHours: course.creditHours, prerequisites: course.prerequisites || [], offeringSeason: course.offeringSeason }))
    .sort((a,b) => a.courseCode.localeCompare(b.courseCode));
  return remaining;
}
