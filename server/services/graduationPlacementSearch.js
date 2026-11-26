import { normalizeCode } from './advisingAllowance.js';
import { PLAN_SEASONS } from './graduationPlanRules.js';

// A bounded, exhaustive search of term placements, not a timetable-slot solver.
// A budget exhaustion is inconclusive and must never establish exit-exam eligibility.
export function searchGraduationPlacements({ remaining, completed, targetCode, targetTerm, limits, budget, acceptAssignments = null }) {
  const passed = new Set(completed.map(course => normalizeCode(course.courseCode)));
  const courses = new Map(remaining.map(course => [normalizeCode(course.courseCode), {
    ...course,
    prerequisites: (course.prerequisites || []).map(normalizeCode).filter(code => !passed.has(code)),
    options: [...new Set([...String(course.offeringSeason || '').split(/[,/;|]+/).map(value => PLAN_SEASONS.findIndex(term => term.toLowerCase() === value.trim().toLowerCase())).filter(index => index >= 0), 2])],
  }]));
  const target = normalizeCode(targetCode);
  const order = [], queued = new Set();
  while (order.length < courses.size) {
    const ready = [...courses].filter(([key, course]) => !queued.has(key) && course.prerequisites.every(code => queued.has(code)))
      .sort((a, b) => a[1].options.length - b[1].options.length || b[1].creditHours - a[1].creditHours || a[0].localeCompare(b[0]));
    if (!ready.length) return { status: 'invalid-data' }; // Cycle or missing prerequisite evidence.
    queued.add(ready[0][0]); order.push(ready[0]);
  }
  const placements = new Map(), totals = [0, 0, 0], exhausted = new Set();
  const futurePrerequisites = order.map((_, index) => new Set(order.slice(index).flatMap(([, course]) => course.prerequisites)));
  const visit = index => {
    if (index === order.length) {
      const assignments = remaining.map(course => ({ courseCode: course.courseCode, term: PLAN_SEASONS[placements.get(normalizeCode(course.courseCode))] }));
      return !acceptAssignments || acceptAssignments(assignments) ? assignments : null;
    }
    if (budget.remaining-- <= 0) return 'limit';
    const frontier = [...placements].filter(([key]) => acceptAssignments || futurePrerequisites[index].has(key));
    const state = JSON.stringify([index, totals, frontier]);
    if (exhausted.has(state)) return null;
    const [key, course] = order[index];
    for (const term of [...new Set(course.options)]) {
      if (key === target && PLAN_SEASONS[term] !== targetTerm) continue;
      if (totals[term] + course.creditHours > limits[term]) continue;
      if (course.prerequisites.some(code => placements.get(code) >= term)) continue;
      placements.set(key, term); totals[term] += course.creditHours;
      const result = visit(index + 1);
      totals[term] -= course.creditHours; placements.delete(key);
      if (result) return result;
    }
    exhausted.add(state);
    return null;
  };
  const result = visit(0);
  return result === 'limit' ? { status: 'limit' } : result ? { status: 'found', assignments: result } : { status: 'impossible' };
}
