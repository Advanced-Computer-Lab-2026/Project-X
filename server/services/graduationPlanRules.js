const code = value => String(value || '').replace(/\s+/g, '').toUpperCase();
export const PLAN_SEASONS = ['Winter', 'Spring', 'Summer'];

// Only database data may supply rules/approvals; request bodies supply placements.
export function checkGraduationPlan({ student, remaining, completed, assignments, academicYear, calendar = [], approvedExitExamCourseCode = null }) {
  const issues = [];
  const add = (key, message, courseCode, term) => issues.push({ code: key, message, ...(courseCode ? { courseCode } : {}), ...(term ? { term } : {}) });
  const window = [];
  const [startYear, endYear] = String(academicYear || '').split('-').map(Number);
  const validYear = /^\d{4}-\d{4}$/.test(academicYear || '') && endYear === startYear + 1;
  if (!validYear) add('INVALID_YEAR', 'Enter a valid academic year, such as 2026–2027.');
  for (const season of PLAN_SEASONS) {
    if (!validYear) break;
    const year = season === 'Winter' ? startYear : endYear;
    const candidates = calendar.filter(item => new RegExp(`\\b${season}\\b`, 'i').test(item.name || '') && new Date(item.termStart).getUTCFullYear() === year)
      .sort((a, b) => new Date(a.termStart) - new Date(b.termStart));
    if (!candidates.length) add('MISSING_TERM', `${season} ${year} is not configured.`, null, season);
    else if (candidates.length > 1) add('AMBIGUOUS_TERM', `${season} ${year} has duplicate term records.`, null, season);
    else window.push({ season, year, name: candidates[0].name, startsAt: candidates[0].termStart });
  }
  if (window.length === 3) {
    if (new Date(window[2].startsAt) - new Date(window[0].startsAt) > 366 * 86400000) add('INVALID_WINDOW', 'Configure Winter, Spring and Summer terms within one year.');
    if (window.some((term,index) => index > 0 && new Date(term.startsAt) <= new Date(window[index-1].startsAt))) add('INVALID_WINDOW', 'Term dates must follow Winter, Spring, then Summer.');
  }
  const termOrder = new Map(PLAN_SEASONS.map((season,index) => [season,index]));
  const passed = new Set(completed.map(item => code(item.courseCode)));
  const required = new Map(remaining.map(item => [code(item.courseCode), item]));
  const placements = new Map(assignments.map(item => [code(item.courseCode), item.term]));
  for (const item of assignments) if (!required.has(code(item.courseCode))) add('COURSE_NOT_REMAINING', `${item.courseCode} is no longer required. Edit the draft to refresh its courses.`, item.courseCode);
  const semester = Number(student.semester);
  let allowance = semester >= 8 ? 24 : semester === 7 ? 28 : semester >= 5 ? 30 : semester >= 3 ? 34 : null;
  if (allowance === null) add('UNKNOWN_LIMIT', `Credit-hour limit missing for semester ${student.semester}.`);
  if (allowance !== null && (Number(student.gpa) >= 3.7 || student.standing === 'Probation')) allowance = Math.ceil(allowance * .75);
  const terms = PLAN_SEASONS.map(term => ({ term, year: validYear ? (term === 'Winter' ? startYear : endYear) : null, totalHours: 0, hoursKnown: true, limit: allowance }));
  for (const [key, course] of required) {
    const term = placements.get(key);
    if (!term) {
      if (approvedExitExamCourseCode && key === code(approvedExitExamCourseCode)) continue;
      add('UNASSIGNED_COURSE', `Choose a term for ${course.courseCode}.`, course.courseCode); continue;
    }
    const summary = terms.find(item => item.term === term);
    if (!summary) { add('INVALID_TERM', `Choose Winter, Spring or Summer for ${course.courseCode}.`, course.courseCode); continue; }
    if (!Number.isFinite(course.creditHours) || course.creditHours <= 0) {
      summary.hoursKnown = false;
      add('MISSING_CREDIT_HOURS', `Credit hours missing for ${course.courseCode}.`, course.courseCode, term);
    } else summary.totalHours += course.creditHours;
    const seasons = String(course.offeringSeason || '').split(/[,/;|]+/).map(value => value.trim().toLowerCase()).filter(Boolean);
    if (!seasons.length || seasons.some(value => !PLAN_SEASONS.some(season => season.toLowerCase() === value))) add('MISSING_OFFERING_SEASON', `Offering seasons missing or invalid for ${course.courseCode}.`, course.courseCode, term);
    else if (!seasons.includes(term.toLowerCase())) add('WRONG_SEASON', `Move ${course.courseCode} to ${seasons.map(season => PLAN_SEASONS.find(value => value.toLowerCase() === season)).join(' or ')}.`, course.courseCode, term);
    for (const prerequisite of course.prerequisites || []) {
      if (passed.has(code(prerequisite))) continue;
      const earlier = placements.get(code(prerequisite));
      if (!earlier || !required.has(code(prerequisite)) || !termOrder.has(earlier) || !termOrder.has(term) || termOrder.get(earlier) >= termOrder.get(term)) add('PREREQUISITE_ORDER', `Schedule ${prerequisite} before ${course.courseCode}.`, course.courseCode, term);
    }
  }
  for (const term of terms) {
    if (!term.hoursKnown) term.totalHours = null;
    if (term.hoursKnown && allowance !== null && term.totalHours > allowance) add('CREDIT_LIMIT', `Reduce ${term.term} by ${term.totalHours - allowance} credit hours (limit ${allowance}).`, null, term.term);
  }
  return { valid: issues.length === 0, issues, terms, planningWindow: window };
}
