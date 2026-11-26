const codeOf = value => String(value || '').replace(/\s+/g, '').toUpperCase();
const terms = ['Winter', 'Spring', 'Summer'];

export function orderGraduationAssignments(assignments, courses, completed = []) {
  const passed = new Set(completed.map(course => codeOf(course.courseCode)));
  const catalogue = new Map(courses.map(course => [codeOf(course.courseCode), course]));
  const nodes = new Map(assignments.map(item => [codeOf(item.courseCode), item]));
  const remaining = new Set(nodes.keys()), ordered = [];
  while (remaining.size) {
    const next = [...remaining].find(key => (catalogue.get(key)?.prerequisites || []).every(prerequisite => {
      const dependency = codeOf(prerequisite);
      return passed.has(dependency) || !remaining.has(dependency);
    }));
    if (!next) break;
    ordered.push(nodes.get(next)); remaining.delete(next);
  }
  return { assignments: [...ordered, ...[...remaining].map(key => nodes.get(key))], unresolved: [...remaining] };
}

export function prerequisiteGuidance(course, assignments, completed = []) {
  const passed = new Set(completed.map(item => codeOf(item.courseCode)));
  const placements = new Map(assignments.map(item => [codeOf(item.courseCode), item.term]));
  const selected = placements.get(codeOf(course?.courseCode));
  return (course?.prerequisites || []).map(value => {
    const code = codeOf(value), term = placements.get(code);
    if (passed.has(code)) return { code, message: `${value}: completed`, blocked: false };
    if (!placements.has(code)) return { code, message: `${value}: prerequisite completion is not recorded; review the academic record`, blocked: true };
    if (!term) return { code, message: `${value}: choose an earlier term for this prerequisite first`, blocked: true };
    if (selected && terms.indexOf(term) >= terms.indexOf(selected)) return { code, message: `${value} is in ${term}; it must be completed before ${selected}`, blocked: true };
    return { code, message: `${value}: ${term}${selected ? `, before ${selected}` : ' (must be completed first)'}`, blocked: false };
  });
}
