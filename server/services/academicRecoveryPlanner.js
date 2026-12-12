import Student from '../models/Student.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import { calculateAllowance, isProbation, latestAttemptsByCode, normalizeCode, passedCodeSet, PROBATION_GPA } from './advisingAllowance.js';
import { graduationOfferingSeasons } from './graduationAcademicHistory.js';

const SEASONS = ['Winter', 'Spring', 'Summer'];
const MAX_TERMS = 12;
const MAX_STATES = 30000;
const codeOf = normalizeCode;
const termSeason = (name) => SEASONS.find((season) => new RegExp(`\\b${season}\\b`, 'i').test(name || '')) || null;
const hoursOf = (course, record) => {
  const explicit = Number(course?.creditHours ?? record?.creditHours);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const total = Number(course?.contactHours?.total ?? record?.contactHours?.total);
  return Number.isFinite(total) && total > 0 ? total : null;
};
const inMajor = (course, major) => {
  const placements = course.curriculumPlacements || [];
  if (placements.length) return placements.some((item) => item.scope === 'Common' || item.scope === major);
  return ['core', 'huma'].includes(course.type) && (!course.major || course.major === major);
};
const hasSeat = (offering) => Number(offering.capacity || 0) > Number(offering.enrolledCount || 0)
  || (offering.scheduleSlots || []).some((slot) => Number(slot.capacity || 0) > Number(slot.enrolledCount || 0));

function buildTermWindows(terms, now) {
  return terms.filter((term) => termSeason(term.name)
      && Number.isFinite(new Date(term.termStart).getTime())
      && new Date(term.termEnd) >= now)
    .sort((a, b) => new Date(a.termStart) - new Date(b.termStart))
    .slice(0, MAX_TERMS)
    .map((term) => ({ ...term, season: termSeason(term.name), id: String(term._id) }));
}

function candidateAvailability(course, terms, offerings, major) {
  const offeringSeason = String(graduationOfferingSeasons(course, major) || '')
    .split(/[,/;|]+/).map((value) => value.trim()).filter(Boolean);
  return terms.flatMap((term, index) => {
    if (!offeringSeason.some((season) => season.toLowerCase() === term.season.toLowerCase())) return [];
    const offering = offerings.find((item) => String(item.course) === String(course._id)
      && String(item.academicTerm) === term.id && item.status === 'Open' && hasSeat(item)
      && (!item.eligibleMajors?.length || item.eligibleMajors.includes(major))
      && (!item.eligibleCohorts?.length || item.eligibleCohorts.some((cohort) => cohort.major === major)));
    return offering ? [{ index, termId: term._id, termName: term.name, season: term.season }] : [];
  });
}

function searchStrategy(courses, limits, strategy) {
  if (courses.length === 0) return { assignments: [], termsUsed: 0, states: 0 };
  const byCode = new Map(courses.map((course) => [codeOf(course.code), course]));
  const prerequisites = new Map(courses.map((course) => [codeOf(course.code), (course.prerequisites || []).map(codeOf).filter((key) => byCode.has(key))]));
  const indegree = new Map(courses.map((course) => [codeOf(course.code), prerequisites.get(codeOf(course.code)).length]));
  const order = [];
  const remaining = new Set(byCode.keys());
  while (remaining.size) {
    const ready = [...remaining].filter((key) => indegree.get(key) === 0)
      .sort((a, b) => byCode.get(a).options.length - byCode.get(b).options.length
        || byCode.get(b).creditHours - byCode.get(a).creditHours || a.localeCompare(b));
    if (!ready.length) return { status: 'invalid', message: 'The prerequisite graph contains a cycle.' };
    const next = ready[0]; order.push(next); remaining.delete(next);
    for (const key of remaining) if (prerequisites.get(key).includes(next)) indegree.set(key, indegree.get(key) - 1);
  }
  const placed = new Map();
  const totals = Array(limits.length).fill(0);
  let best = null, states = 0, hitLimit = false;
  const evaluate = () => {
    const used = totals.reduce((last, total, index) => total > 0 ? index + 1 : last, 0);
    const loads = totals.slice(0, used);
    const mean = loads.reduce((sum, value) => sum + value, 0) / Math.max(1, loads.length);
    const variance = loads.reduce((sum, value) => sum + ((value - mean) ** 2), 0);
    const maxLoad = Math.max(0, ...loads);
    const weightedDelay = [...placed].reduce((sum, [key, index]) => sum + (byCode.get(key).creditHours * index), 0);
    // Lighter-load is the deliberate long-horizon option: unlike Balanced, it may
    // use more semesters when that meaningfully reduces the busiest term.
    const score = strategy === 'fastest' ? [used, weightedDelay, variance]
      : strategy === 'balanced' ? [used, variance, maxLoad]
        : [maxLoad, used, variance];
    if (!best || score.some((value, index) => value < best.score[index]
        && score.slice(0, index).every((prior, priorIndex) => prior === best.score[priorIndex]))) {
      best = { score, assignments: new Map(placed), termsUsed: used };
    }
  };
  const visit = (position) => {
    if (++states > MAX_STATES) { hitLimit = true; return; }
    if (position === order.length) { evaluate(); return; }
    const key = order[position], course = byCode.get(key);
    for (const option of course.options) {
      if (best && strategy === 'fastest' && option.index + 1 > best.termsUsed) continue;
      if (totals[option.index] + course.creditHours > limits[option.index]) continue;
      if (prerequisites.get(key).some((dependency) => placed.get(dependency) >= option.index)) continue;
      placed.set(key, option.index); totals[option.index] += course.creditHours;
      visit(position + 1);
      totals[option.index] -= course.creditHours; placed.delete(key);
      if (states > MAX_STATES) return;
    }
  };
  visit(0);
  if (!best) return { status: hitLimit ? 'limit' : 'blocked', states };
  return { status: 'found', states, searchComplete: !hitLimit, termsUsed: best.termsUsed,
    assignments: courses.map((course) => {
      const index = best.assignments.get(codeOf(course.code));
      const option = course.options.find((candidate) => candidate.index === index);
      return { courseCode: course.code, courseName: course.name, creditHours: course.creditHours,
        prerequisites: course.prerequisites || [], termId: option.termId, termName: option.termName, termIndex: index };
    }) };
}

function summarizeStrategies(courses, terms, student) {
  const allowance = calculateAllowance(student).allowedHours;
  // Follow the existing graduation planner: current standing and stored semester allowance apply throughout the window.
  const limits = terms.map(() => allowance);
  return [
    { id: 'fastest', label: 'Fastest completion', description: 'Places every course as early as prerequisites, open offerings and credit limits allow.' },
    { id: 'balanced', label: 'Balanced recovery', description: 'Completes in the earliest possible horizon while smoothing the credit-hour load.' },
    { id: 'lighter-load', label: 'GPA-supportive · lighter loads', description: 'Prioritizes lower credit loads per term and may take longer. This does not predict GPA.' },
  ].map((strategy) => {
    const result = searchStrategy(courses, limits, strategy.id);
    const termLoads = result.assignments ? terms.map((term, index) => ({ termId: term.id, termName: term.name,
      creditHours: result.assignments.filter((item) => item.termIndex === index).reduce((sum, item) => sum + item.creditHours, 0),
      creditLimit: limits[index] })).filter((term) => term.creditHours > 0) : [];
    return { ...strategy, ...result, termLoads, limits };
  });
}

export function buildRecoveryAnalysis({ student, catalogue, records, terms, offerings, now = new Date() }) {
  const latest = latestAttemptsByCode(records);
  const passed = passedCodeSet(records); // Matches the existing graduation-history completion rule.
  const courseByCode = new Map(catalogue.map((course) => [codeOf(course.code), course]));
  const windows = buildTermWindows(terms, now);
  const warnings = [];
  const courseRows = [];

  for (const course of catalogue) {
    const code = codeOf(course.code), attempt = latest.get(code);
    const required = inMajor(course, student.major) || Boolean(attempt);
    if (!required || (course.type === 'elective' && !attempt) || passed.has(code)) continue;
    const hours = hoursOf(course, attempt);
    const options = candidateAvailability(course, windows, offerings, student.major);
    courseRows.push({ code: course.code, name: course.name, creditHours: hours,
      prerequisites: (course.prerequisites || []).filter((item) => !passed.has(codeOf(item))),
      status: attempt?.status || 'remaining', latestGrade: attempt?.grade || null,
      attempted: Boolean(attempt), removalApproved: Boolean(attempt?.removalApproved), options });
  }

  for (const record of latest.values()) {
    if (['failed', 'unattended'].includes(record.status) && passed.has(codeOf(record.courseCode))) {
      warnings.push(`${record.courseCode} has a later ${record.status} attempt after a pass. Existing graduation rules treat any passed attempt as completed; ask the Coordinator to confirm the repeated-course policy.`);
    }
    if (!passed.has(codeOf(record.courseCode)) && !courseByCode.has(codeOf(record.courseCode))) {
      warnings.push(`${record.courseCode} is in the academic history but missing from the course catalogue.`);
    }
  }
  const unresolved = courseRows.filter((course) => !Number.isFinite(course.creditHours) || course.creditHours <= 0);
  if (unresolved.length) warnings.push(`Credit hours are missing for ${unresolved.map((course) => course.code).join(', ')}.`);
  if (!Number.isInteger(Number(student.semester)) || Number(student.semester) < 1) {
    warnings.push('The current semester is missing, so the credit-hour allowance cannot be confirmed.');
  }
  if (windows.length === 0) warnings.push('No upcoming Winter, Spring or Summer terms are configured.');
  else if (windows.length < 3) warnings.push('Only the configured upcoming terms are considered; add more academic terms to explore a longer pathway.');
  if (courseRows.some((course) => course.options.length === 0)) {
    warnings.push('Some outstanding courses have no matching open offering with remaining capacity in the configured upcoming terms.');
  }
  const pending = new Map(courseRows.map((course) => [codeOf(course.code), course]));
  for (const course of courseRows) for (const prerequisite of course.prerequisites) {
    if (!passed.has(codeOf(prerequisite)) && !pending.has(codeOf(prerequisite))) {
      warnings.push(`${course.code} requires ${prerequisite}, which is neither passed nor available as a required course in this plan.`);
    }
  }
  const blocked = courseRows.filter((course) => course.prerequisites.some((prerequisite) => pending.has(codeOf(prerequisite))))
    .map((course) => ({ courseCode: course.code, blockedBy: course.prerequisites.filter((prerequisite) => pending.has(codeOf(prerequisite))) }));
  const graph = courseRows.map((course) => ({ courseCode: course.code, courseName: course.name,
    status: course.status, prerequisites: course.prerequisites,
    blocked: course.prerequisites.some((prerequisite) => pending.has(codeOf(prerequisite))) }));
  const readyToPlan = !warnings.some((warning) => warning.includes('Credit hours are missing'))
    && Number.isInteger(Number(student.semester)) && Number(student.semester) >= 1
    && windows.length > 0 && !courseRows.some((course) => course.prerequisites.some((prerequisite) =>
      !passed.has(codeOf(prerequisite)) && !pending.has(codeOf(prerequisite))));
  const planCourses = courseRows.filter((course) => Number.isFinite(course.creditHours) && course.creditHours > 0)
    .map((course) => ({ code: course.code, name: course.name, creditHours: course.creditHours,
      prerequisites: course.prerequisites, options: course.options }));
  const strategies = readyToPlan && planCourses.length ? summarizeStrategies(planCourses, windows, student) : [];
  const hasGpa = student.gpa !== null && student.gpa !== undefined && student.gpa !== '' && Number.isFinite(Number(student.gpa));
  const currentStanding = !hasGpa && !student.standing ? null : isProbation(student) ? 'Probation' : 'Good Academic Standing';
  return {
    student: { id: String(student._id), studentId: student.studentId, name: student.fullName,
      major: student.major, semester: student.semester, gpa: hasGpa ? Number(student.gpa) : null,
      standing: currentStanding, advisor: student.advisor ? { id: String(student.advisor._id || student.advisor), name: student.advisor.fullName || null } : null },
    standingThreshold: PROBATION_GPA,
    summary: { failed: courseRows.filter((course) => course.status === 'failed').length,
      unattended: courseRows.filter((course) => course.status === 'unattended').length,
      remaining: courseRows.length, completed: passed.size, blocked: blocked.length },
    courses: courseRows, graph, blocked, terms: windows.map((term) => ({ id: term.id, name: term.name,
      season: term.season, creditLimit: calculateAllowance(student).allowedHours })),
    strategies: strategies.map(({ limits, ...strategy }) => strategy),
    planningLimitations: [...new Set([...warnings,
      'The planner uses the existing completed-course rule and official curriculum, prerequisite, offering and credit-hour data.',
      'Term standing and semester progression are not predicted; the existing graduation-planner allowance from the current student record is applied throughout this pathway.',
      'Pathways are semester-level plans and do not reserve course seats or guarantee timetable compatibility.',
      'GPA projections are not calculated because the system has no approved grade-point conversion or repeated-course GPA policy.' ])],
    readOnly: true,
  };
}

export async function loadRecoveryAnalysis(studentId, { now = new Date() } = {}) {
  const student = await Student.findOne({ _id: studentId, type: 'Advising', active: true }).populate('advisor', 'fullName email').lean();
  if (!student) return null;
  const [catalogue, records, terms] = await Promise.all([
    Course.find().select('code name creditHours contactHours type major recommendedSemester offeringSeason prerequisites curriculumPlacements').lean(),
    CourseRecord.find({ student: student._id }).lean(),
    AcademicTerm.find().select('name termStart termEnd').lean(),
  ]);
  const upcomingTerms = buildTermWindows(terms, now);
  const offerings = upcomingTerms.length ? await CourseOffering.find({ academicTerm: { $in: upcomingTerms.map((term) => term._id) } })
    .select('course academicTerm status capacity enrolledCount eligibleMajors eligibleCohorts scheduleSlots').lean() : [];
  return buildRecoveryAnalysis({ student, catalogue, records, terms, offerings, now });
}

export function strategyFromAnalysis(analysis, strategyId) {
  if (!analysis?.summary?.remaining) return null;
  const strategy = ['fastest', 'balanced', 'lighter-load'].includes(strategyId)
    ? analysis.strategies.find((item) => item.id === strategyId) : null;
  if (!strategy) return null;
  return strategy;
}

export const recoveryPlannerLimits = Object.freeze({ maxTerms: MAX_TERMS, maxSearchStates: MAX_STATES });
