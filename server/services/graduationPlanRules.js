const code = value => String(value || '').replace(/\s+/g, '').toUpperCase();
export const PLAN_SEASONS = ['Winter', 'Spring', 'Summer'];

// Only database data may supply rules/approvals; request bodies supply placements.
export function checkGraduationPlan({ student, remaining, completed, assignments, academicYear, calendar = [], now = new Date() }) {
  const issues = [];
  const add = (key, message, courseCode, term) => issues.push({ code: key, message, ...(courseCode ? { courseCode } : {}), ...(term ? { term } : {}) });
  const window = [];
  for (const season of PLAN_SEASONS) {
    const candidates = calendar.filter(item => new RegExp(`\\b${season}\\b`, 'i').test(item.name || '') && new Date(item.termStart) > now)
      .sort((a, b) => new Date(a.termStart) - new Date(b.termStart));
    if (!candidates.length) add('MISSING_TERM', `Ask an Administrator to configure the next ${season} term.`, null, season);
    else if (candidates[1] && new Date(candidates[0].termStart).getTime() === new Date(candidates[1].termStart).getTime()) add('AMBIGUOUS_TERM', `Ask an Administrator to resolve duplicate ${season} terms.`, null, season);
    else window.push({ season, name: candidates[0].name, startsAt: candidates[0].termStart });
  }
  window.sort((a,b) => new Date(a.startsAt) - new Date(b.startsAt));
  if (window.length === 3) {
    if (new Date(window[2].startsAt) - new Date(window[0].startsAt) > 366 * 86400000) add('INVALID_WINDOW', 'Configure Winter, Spring and Summer terms within one year.');
    const startYear = new Date(window[0].startsAt).getUTCFullYear();
    if (Number(academicYear.slice(0, 4)) !== startYear) add('WRONG_YEAR', `Set the planning year to ${startYear} for the next available terms.`);
  }
  const termOrder = new Map(window.map((item,index) => [item.season,index]));
  const passed = new Set(completed.map(item => code(item.courseCode)));
  const required = new Map(remaining.map(item => [code(item.courseCode), item]));
  const placements = new Map(assignments.map(item => [code(item.courseCode), item.term]));
  for (const item of assignments) if (!required.has(code(item.courseCode))) add('COURSE_NOT_REMAINING', `${item.courseCode} is not a remaining course. Remove it from the plan.`, item.courseCode);
  const semester = Number(student.semester);
  let allowance = semester >= 8 ? 24 : semester === 7 ? 28 : semester >= 5 ? 30 : semester >= 3 ? 34 : null;
  if (allowance === null) add('UNKNOWN_LIMIT', 'A credit-hour allowance must be configured for this student’s semester.');
  if (allowance !== null && (Number(student.gpa) >= 3.7 || student.standing === 'Probation')) allowance = Math.ceil(allowance * .75);
  const terms = PLAN_SEASONS.map(term => ({ term, totalHours: 0, hoursKnown: true, limit: allowance }));
  for (const [key, course] of required) {
    const term = placements.get(key);
    if (!term) { add('UNASSIGNED_COURSE', `Assign ${course.courseCode} to a term. An exit-exam exception requires a verified approval.`, course.courseCode); continue; }
    const summary = terms.find(item => item.term === term);
    if (!summary) { add('INVALID_TERM', `Choose Winter, Spring or Summer for ${course.courseCode}.`, course.courseCode); continue; }
    if (!Number.isFinite(course.creditHours) || course.creditHours <= 0) {
      summary.hoursKnown = false;
      add('MISSING_CREDIT_HOURS', `Ask an Administrator to set credit hours for ${course.courseCode}.`, course.courseCode, term);
    } else summary.totalHours += course.creditHours;
    const seasons = String(course.offeringSeason || '').split(/[,/;|]+/).map(value => value.trim().toLowerCase()).filter(Boolean);
    if (!seasons.length || seasons.some(value => !PLAN_SEASONS.some(season => season.toLowerCase() === value))) add('MISSING_OFFERING_SEASON', `Ask an Administrator to configure offering seasons for ${course.courseCode}.`, course.courseCode, term);
    else if (!seasons.includes(term.toLowerCase())) add('WRONG_SEASON', `${course.courseCode} is not offered in ${term}.`, course.courseCode, term);
    for (const prerequisite of course.prerequisites || []) {
      if (passed.has(code(prerequisite))) continue;
      const earlier = placements.get(code(prerequisite));
      if (!earlier || !required.has(code(prerequisite)) || !termOrder.has(earlier) || !termOrder.has(term) || termOrder.get(earlier) >= termOrder.get(term)) add('PREREQUISITE_ORDER', `Complete ${prerequisite} before ${course.courseCode}; prerequisites cannot be taken in the same term.`, course.courseCode, term);
    }
  }
  for (const term of terms) {
    if (!term.hoursKnown) term.totalHours = null;
    if (term.hoursKnown && allowance !== null && term.totalHours > allowance) add('CREDIT_LIMIT', `${term.term} exceeds the ${allowance}-hour standard limit. Reduce the load or obtain a verified extra-hours approval.`, null, term.term);
  }
  return { valid: issues.length === 0, issues, terms, planningWindow: window };
}
