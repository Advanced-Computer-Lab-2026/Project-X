import { createHash } from 'node:crypto';
import Student from '../models/Student.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import { bachelorEligibility, calculateAllowance, isProbation, latestAttemptsByCode, normalizeCode, passedCodeSet, PROBATION_GPA } from './advisingAllowance.js';
import { graduationAcademicHistory, graduationOfferingSeasons } from './graduationAcademicHistory.js';
import { readActivatedGraduationAllowances } from './graduationAllowances.js';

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

function canonical(value) {
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value.toHexString === 'function') return value.toHexString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

export function recoverySourceFingerprint({ student, catalogue, records, terms, offerings, schedules, activatedAllowances, approvedExitExams }) {
  const snapshot = {
    student: { id: String(student._id), major: student.major, semester: student.semester, gpa: student.gpa, standing: student.standing },
    catalogue: catalogue.map((item) => ({ id: item._id, code: item.code, creditHours: item.creditHours,
      contactHours: item.contactHours, type: item.type, major: item.major, offeringSeason: item.offeringSeason,
      prerequisites: item.prerequisites, curriculumPlacements: item.curriculumPlacements })).sort((a, b) => codeOf(a.code).localeCompare(codeOf(b.code))),
    records: records.map((item) => ({ courseCode: item.courseCode, courseName: item.courseName, creditHours: item.creditHours,
      semester: item.semester, academicYear: item.academicYear, term: item.term, status: item.status, grade: item.grade,
      removalApproved: item.removalApproved })).sort((a, b) => `${a.courseCode}|${a.academicYear}|${a.term}`.localeCompare(`${b.courseCode}|${b.academicYear}|${b.term}`)),
    terms: terms.map((item) => ({ id: item._id, name: item.name, termStart: item.termStart, termEnd: item.termEnd })),
    offerings: offerings.map((item) => ({ id: item._id, course: item.course, academicTerm: item.academicTerm, status: item.status,
      capacity: item.capacity, enrolledCount: item.enrolledCount, eligibleMajors: item.eligibleMajors,
      eligibleCohorts: item.eligibleCohorts, scheduleSlots: item.scheduleSlots })).sort((a, b) => String(a.id).localeCompare(String(b.id))),
    schedules: schedules.map((item) => ({ academicTerm: item.academicTerm, status: item.status, courses: item.courses })),
    activatedAllowances, approvedExitExams,
  };
  return createHash('sha256').update(JSON.stringify(canonical(snapshot))).digest('hex');
}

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

function searchStrategy(courses, limits, strategy, validateAssignments = null, initialTermLoads = []) {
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
  const totals = limits.map((_, index) => Number(initialTermLoads[index]) || 0);
  let best = null, bestPartial = null, states = 0, hitLimit = false;
  const scoreForCurrent = () => {
    const used = totals.reduce((last, total, index) => total > 0 ? index + 1 : last, 0);
    const loads = totals.slice(0, used);
    const mean = loads.reduce((sum, value) => sum + value, 0) / Math.max(1, loads.length);
    const variance = loads.reduce((sum, value) => sum + ((value - mean) ** 2), 0);
    const maxLoad = Math.max(0, ...loads);
    const weightedDelay = [...placed].reduce((sum, [key, index]) => sum + (byCode.get(key).creditHours * index), 0);
    // Lighter-load is a load-balancing objective, not a GPA prediction.
    const objective = strategy === 'fastest' ? [used, weightedDelay, variance]
      : strategy === 'balanced' ? [used, variance, maxLoad]
        : [maxLoad, used, variance];
    return { used, objective };
  };
  const isBetter = (candidate, current) => !current || candidate.score.some((value, index) => value < current.score[index]
    && candidate.score.slice(0, index).every((prior, priorIndex) => prior === current.score[priorIndex]));
  const evaluate = () => {
    const metrics = scoreForCurrent();
    const candidate = { score: metrics.objective, assignments: new Map(placed), termsUsed: metrics.used };
    if (isBetter(candidate, best)) best = candidate;
  };
  const evaluatePartial = () => {
    if (!placed.size || placed.size === courses.length) return;
    if (validateAssignments && !validateAssignments({ placed, byCode, prerequisites })) return;
    const metrics = scoreForCurrent();
    const candidate = { score: [-placed.size, ...metrics.objective], assignments: new Map(placed), termsUsed: metrics.used };
    if (isBetter(candidate, bestPartial)) bestPartial = candidate;
  };
  const makeAssignments = (source) => courses.map((course) => {
    const index = source.get(codeOf(course.code));
    if (index === undefined) return null;
    const option = course.options.find((candidate) => candidate.index === index);
    return { courseCode: course.code, courseName: course.name, creditHours: course.creditHours,
      prerequisites: course.prerequisites || [], termId: option.termId, termName: option.termName, termIndex: index };
  }).filter(Boolean);
  const unresolved = (source) => courses.filter((course) => !source.has(codeOf(course.code))).map((course) => {
    const waiting = (course.prerequisites || []).filter((dependency) => byCode.has(codeOf(dependency)) && !source.has(codeOf(dependency)));
    const reason = waiting.length ? `Waiting for prerequisite course(s): ${waiting.join(', ')}.`
      : !course.options.length ? 'No confirmed open offering with remaining capacity is configured within the planning horizon.'
        : 'No placement fits the currently verified term credit limits and prerequisite order.';
    return { courseCode: course.code, courseName: course.name, reason };
  });
  const resultFor = (candidate, status, complete) => ({ status, states, searchComplete: complete,
    searchBudgetExhausted: hitLimit, termsUsed: candidate.termsUsed, assignments: makeAssignments(candidate.assignments),
    unresolvedCourses: status === 'partial' ? unresolved(candidate.assignments) : [] });
  const visit = (position) => {
    if (states >= MAX_STATES) { hitLimit = true; return; }
    states += 1;
    if (position === order.length) {
      if (placed.size === courses.length && (!validateAssignments || validateAssignments({ placed, byCode, prerequisites }))) evaluate();
      else evaluatePartial();
      return;
    }
    const key = order[position], course = byCode.get(key);
    for (const option of course.options) {
      if (best && strategy === 'fastest' && option.index + 1 > best.termsUsed) continue;
      if (totals[option.index] + course.creditHours > limits[option.index]) continue;
      if (prerequisites.get(key).some((dependency) => placed.get(dependency) >= option.index)) continue;
      placed.set(key, option.index); totals[option.index] += course.creditHours;
      visit(position + 1);
      totals[option.index] -= course.creditHours; placed.delete(key);
      if (hitLimit) return;
    }
    if (!best) {
      evaluatePartial();
      visit(position + 1);
    }
  };
  visit(0);
  if (best) return resultFor(best, 'found', !hitLimit);
  if (bestPartial) return resultFor(bestPartial, 'partial', !hitLimit);
  return { status: hitLimit ? 'limit' : 'blocked', states, searchComplete: !hitLimit, searchBudgetExhausted: hitLimit, assignments: [], unresolvedCourses: courses.map((course) => ({
    courseCode: course.code, courseName: course.name, reason: !course.options.length
      ? 'No confirmed open offering with remaining capacity is configured within the planning horizon.'
      : 'No placement fits the currently verified term credit limits and prerequisite order.',
  })) };
}

function summarizeStrategies(courses, terms, student, activatedAllowances, currentScheduleByTerm) {
  const baseAllowance = calculateAllowance(student).allowedHours;
  const probation = isProbation(student);
  const allowanceByTerm = new Map(activatedAllowances.map((item) => [String(item.termId), item]));
  // Keep the current official base allowance for each future term. Extra hours are usable only
  // when the authoritative settlement service confirms their activation.
  const limits = terms.map((term) => {
    const activation = allowanceByTerm.get(String(term._id));
    const extra = !probation && activation?.verified === true && Number.isFinite(activation.extraHours)
      ? Math.max(0, activation.extraHours) : 0;
    return baseAllowance == null ? 0 : Math.min(34, baseAllowance + extra);
  });
  const validateAssignments = ({ placed, byCode }) => {
    const totals = currentScheduleByTerm.map((term) => term.hours);
    const assignedByTerm = Array.from({ length: terms.length }, () => new Set());
    currentScheduleByTerm.forEach((term, index) => term.codes.forEach((key) => assignedByTerm[index].add(key)));
    for (const [key, index] of placed) {
      const course = byCode.get(key);
      totals[index] += course.creditHours;
      assignedByTerm[index].add(key);
    }
    return terms.every((term, index) => {
      const base = baseAllowance ?? 0;
      if (totals[index] <= base) return true;
      if (probation || baseAllowance == null) return false;
      const activation = allowanceByTerm.get(String(term._id));
      if (activation?.verified !== true) return false;
      const usableGrantHours = (activation.grants || []).filter((grant) => grant.courseCodes?.length
        && grant.courseCodes.every((courseCode) => assignedByTerm[index].has(codeOf(courseCode))))
        .reduce((sum, grant) => sum + (Number(grant.extraHours) || 0), 0);
      return totals[index] <= Math.min(34, base + usableGrantHours);
    });
  };
  return [
    { id: 'fastest', label: 'Fastest completion', description: 'Places every course as early as prerequisites, open offerings and credit limits allow.' },
    { id: 'balanced', label: 'Balanced recovery', description: 'Completes in the earliest possible horizon while smoothing the credit-hour load.' },
    { id: 'lighter-load', label: 'Lighter term loads', description: 'Prioritizes lower credit loads per term and may take longer. This is not a GPA forecast.' },
  ].map((strategy) => {
    const result = searchStrategy(courses, limits, strategy.id, validateAssignments, currentScheduleByTerm.map((term) => term.hours));
    const termLoads = result.assignments ? terms.map((term, index) => {
      const assigned = result.assignments.filter((item) => item.termIndex === index);
      const current = currentScheduleByTerm[index];
      return { termId: term.id, termName: term.name,
        creditHours: current.hours + assigned.reduce((sum, item) => sum + item.creditHours, 0),
        currentCourses: current.courseCodes,
        plannedCourses: assigned.map((item) => item.courseCode),
        creditLimit: limits[index] };
    }).filter((term) => term.creditHours > 0) : [];
    return { ...strategy, ...result, termLoads, limits };
  });
}

export function buildRecoveryAnalysis({ student, catalogue, records, terms, offerings, schedules = [], activatedAllowances = [], approvedExitExams = [], now = new Date() }) {
  const latest = latestAttemptsByCode(records);
  const passed = passedCodeSet(records); // Matches the existing graduation-history completion rule.
  const courseByCode = new Map(catalogue.map((course) => [codeOf(course.code), course]));
  const windows = buildTermWindows(terms, now);
  const academic = graduationAcademicHistory(student, catalogue, records, schedules);
  const sourceFingerprint = recoverySourceFingerprint({ student, catalogue, records, terms, offerings, schedules, activatedAllowances, approvedExitExams });
  const warnings = [...academic.requirementWarnings];
  const courseRows = [];

  const scheduledByCode = new Map();
  const currentScheduleByTerm = windows.map((term) => ({ hours: 0, codes: new Set(), courseCodes: [] }));
  for (const schedule of schedules) {
    const termIndex = windows.findIndex((item) => String(item._id) === String(schedule.academicTerm));
    const term = windows[termIndex];
    if (!term) continue;
    for (const item of schedule.courses || []) {
      const key = codeOf(item.courseCode);
      currentScheduleByTerm[termIndex].hours += Number(item.creditHours) > 0 ? Number(item.creditHours) : 0;
      currentScheduleByTerm[termIndex].codes.add(key);
      currentScheduleByTerm[termIndex].courseCodes.push(item.courseCode);
      if (!scheduledByCode.has(key)) scheduledByCode.set(key, []);
      scheduledByCode.get(key).push({ termId: String(term._id), termName: term.name, scheduleStatus: schedule.status,
        courseCode: item.courseCode, courseName: item.courseName, creditHours: Number(item.creditHours) || null });
      if (passed.has(key)) warnings.push(`${item.courseCode} is scheduled in ${term.name} but already has a passed history record. Ask the Coordinator to reconcile the schedule and history.`);
      if (!(Number(item.creditHours) > 0)) warnings.push(`${item.courseCode} is already in ${term.name}, but its scheduled credit hours are missing; term capacity cannot be fully confirmed.`);
    }
  }

  const completedByCode = new Map();
  for (const record of academic.completed) {
    const key = codeOf(record.courseCode);
    const course = courseByCode.get(key);
    const hours = hoursOf(course, record);
    if (!completedByCode.has(key) || (hours && hours > completedByCode.get(key).creditHours)) {
      completedByCode.set(key, { code: course?.code || record.courseCode, name: course?.name || record.courseName || record.courseCode,
        creditHours: hours, latestGrade: record.grade || null });
    }
  }
  const completedCourses = [...completedByCode.values()].sort((a, b) => a.code.localeCompare(b.code));
  const completedCreditHours = completedCourses.reduce((sum, course) => sum + (course.creditHours || 0), 0);
  if (completedCourses.some((course) => !course.creditHours)) warnings.push('Completed credit hours are incomplete because one or more passed courses have no authoritative hours value.');
  const currentCourses = [...scheduledByCode.values()].flat().sort((a, b) => a.termName.localeCompare(b.termName) || a.courseCode.localeCompare(b.courseCode));
  const currentCourseKeys = new Set(currentCourses.map((course) => codeOf(course.courseCode)));

  for (const requirement of academic.remaining) {
    const code = codeOf(requirement.courseCode), attempt = latest.get(code), course = courseByCode.get(code);
    if (!course) continue;
    if (scheduledByCode.has(code)) continue;
    const hours = hoursOf(course, attempt);
    const options = candidateAvailability(course, windows, offerings, student.major);
    courseRows.push({ code: course.code, name: course.name, creditHours: hours,
      prerequisites: (requirement.prerequisites || []).filter((item) => !passed.has(codeOf(item))),
      status: attempt?.status || 'remaining', latestGrade: attempt?.grade || null,
      attempted: Boolean(attempt), removalApproved: Boolean(attempt?.removalApproved), options });
    if (attempt?.removalApproved) warnings.push(`${course.code} has an approved scheduling removal, but the existing rule does not erase the degree requirement. It remains in this recovery analysis.`);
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
  if (activatedAllowances.some((item) => item.verified !== true)) warnings.push('One or more term allowance records could not be verified. No extra hours are used in those terms; only the standard allowance is considered.');
  const bachelor = bachelorEligibility({ student, records, catalogue });
  if (approvedExitExams.length) warnings.push('Approved exit-exam exceptions are tied to their formal GraduationPlan and academic year. They are displayed as context but are not transferred to this independent recovery plan.');
  if (currentCourses.length) warnings.push('Courses already scheduled in configured upcoming terms are shown separately and are not treated as completed or assigned again. Any dependent course remains subject to the prerequisite result.');
  const pending = new Map(courseRows.map((course) => [codeOf(course.code), course]));
  for (const course of courseRows) for (const prerequisite of course.prerequisites) {
    if (!passed.has(codeOf(prerequisite)) && !pending.has(codeOf(prerequisite))) {
      warnings.push(`${course.code} requires ${prerequisite}, which is neither passed nor available as a required course in this plan.`);
    }
  }
  for (const course of courseRows) for (const prerequisite of course.prerequisites) {
    if (currentCourseKeys.has(codeOf(prerequisite)) && !passed.has(codeOf(prerequisite))) {
      warnings.push(`${course.code} depends on ${prerequisite}, which is currently scheduled but has not been recorded as passed. The planner will not assume that course will pass.`);
    }
  }
  const blocked = courseRows.filter((course) => course.prerequisites.some((prerequisite) => pending.has(codeOf(prerequisite))))
    .map((course) => ({ courseCode: course.code, blockedBy: course.prerequisites.filter((prerequisite) => pending.has(codeOf(prerequisite))) }));
  const graph = courseRows.map((course) => ({ courseCode: course.code, courseName: course.name,
    status: course.status, prerequisites: course.prerequisites,
    blocked: course.prerequisites.some((prerequisite) => pending.has(codeOf(prerequisite))) }));
  const readyToPlan = !warnings.some((warning) => warning.includes('Credit hours are missing') || warning.includes('scheduled credit hours are missing'))
    && Number.isInteger(Number(student.semester)) && Number(student.semester) >= 1
    && windows.length > 0 && !courseRows.some((course) => course.prerequisites.some((prerequisite) =>
      !passed.has(codeOf(prerequisite)) && (!pending.has(codeOf(prerequisite)) || currentCourseKeys.has(codeOf(prerequisite)))));
  const planCourses = courseRows.filter((course) => Number.isFinite(course.creditHours) && course.creditHours > 0)
    .map((course) => ({ code: course.code, name: course.name, creditHours: course.creditHours,
      prerequisites: course.prerequisites, options: course.options }));
  let strategies = readyToPlan && planCourses.length ? summarizeStrategies(planCourses, windows, student, activatedAllowances, currentScheduleByTerm) : [];
  const uniqueStrategies = new Set();
  strategies = strategies.filter((strategy) => {
    if (strategy.status !== 'found') return true;
    const signature = strategy.assignments.map((item) => `${codeOf(item.courseCode)}@${item.termId}`).sort().join('|');
    if (uniqueStrategies.has(signature)) return false;
    uniqueStrategies.add(signature); return true;
  });
  const hasGpa = student.gpa !== null && student.gpa !== undefined && student.gpa !== '' && Number.isFinite(Number(student.gpa));
  const currentStanding = !hasGpa && !student.standing ? null : isProbation(student) ? 'Probation' : 'Good Academic Standing';
  return {
    student: { id: String(student._id), studentId: student.studentId, name: student.fullName,
      major: student.major, semester: student.semester, gpa: hasGpa ? Number(student.gpa) : null,
      standing: currentStanding, advisor: student.advisor ? { id: String(student.advisor._id || student.advisor), name: student.advisor.fullName || null } : null },
    standingThreshold: PROBATION_GPA,
    sourceFingerprint,
    summary: { failed: courseRows.filter((course) => course.status === 'failed').length,
      unattended: courseRows.filter((course) => course.status === 'unattended').length,
      remaining: academic.remaining.length, planned: courseRows.length, current: currentCourses.length,
      completed: completedByCode.size, completedCreditHours, blocked: blocked.length },
    completedCreditHoursComplete: completedCourses.every((course) => Number.isFinite(course.creditHours) && course.creditHours > 0),
    courses: courseRows, completedCourses, currentCourses, graph, blocked,
    bachelorProjectEligibility: bachelor,
    approvedExitExams: approvedExitExams.map((request) => ({ courseCode: request.courseCode, academicYear: request.academicYear, formalPlanLinked: true })),
    activatedAllowances: activatedAllowances.map((item) => ({ termId: String(item.termId), verified: item.verified === true,
      extraHours: item.verified === true ? item.extraHours : 0, grants: item.verified === true ? item.grants : [] })),
    terms: windows.map((term) => {
      const activation = activatedAllowances.find((item) => String(item.termId) === String(term._id));
      const base = calculateAllowance(student).allowedHours;
      const extra = !isProbation(student) && activation?.verified === true ? Math.max(0, Number(activation.extraHours) || 0) : 0;
      return { id: term.id, name: term.name, season: term.season, standardCreditLimit: base,
        activatedExtraHours: extra, creditLimit: base == null ? null : Math.min(34, base + extra) };
    }),
    strategies: strategies.map(({ limits, ...strategy }) => strategy),
    planningLimitations: [...new Set([...warnings,
      'The planner uses the existing graduation academic-history service, completed-course rule, official curriculum, prerequisite, offering and credit-hour data.',
      'Term standing and semester progression are not predicted; the existing graduation-planner allowance from the current student record is applied throughout this pathway.',
      'Pathways are semester-level plans and do not reserve course seats or guarantee timetable compatibility.',
      'Bachelor Project eligibility is calculated with the existing advising rule, but the project itself is not assigned as a course in these multi-term recovery strategies.',
      'GPA projections are not calculated because the system has no approved grade-point conversion or repeated-course GPA policy.' ])],
    readOnly: true,
  };
}

export async function loadRecoveryAnalysis(studentId, { now = new Date(), session = null } = {}) {
  let studentQuery = Student.findOne({ _id: studentId, type: 'Advising', active: true }).populate('advisor', 'fullName email');
  if (session) studentQuery = studentQuery.session(session);
  const student = await studentQuery.lean();
  if (!student) return null;
  const useSession = (query) => session ? query.session(session) : query;
  const readSources = async () => {
    if (session) {
      return [
        await useSession(Course.find().select('code name creditHours contactHours type major recommendedSemester offeringSeason prerequisites curriculumPlacements')).lean(),
        await useSession(CourseRecord.find({ student: student._id })).lean(),
        await useSession(AcademicTerm.find().select('name termStart termEnd')).lean(),
        await useSession(StudentSchedule.find({ student: student._id }).select('academicTerm status courses')).lean(),
        await useSession(ExitExamRequest.find({ student: student._id, status: 'Approved', 'decisionValidation.status': 'ELIGIBLE' })
          .select('courseCode academicYear graduationPlan')).lean(),
      ];
    }
    return Promise.all([
      Course.find().select('code name creditHours contactHours type major recommendedSemester offeringSeason prerequisites curriculumPlacements').lean(),
      CourseRecord.find({ student: student._id }).lean(),
      AcademicTerm.find().select('name termStart termEnd').lean(),
      StudentSchedule.find({ student: student._id }).select('academicTerm status courses').lean(),
      ExitExamRequest.find({ student: student._id, status: 'Approved', 'decisionValidation.status': 'ELIGIBLE' })
        .select('courseCode academicYear graduationPlan').lean(),
    ]);
  };
  const [catalogue, records, terms, schedules, approvedExitExams] = await readSources();
  const upcomingTerms = buildTermWindows(terms, now);
  const windowIds = new Set(upcomingTerms.map((term) => String(term._id)));
  const planningSchedules = schedules.filter((schedule) => windowIds.has(String(schedule.academicTerm)));
  let offerings, activatedAllowances;
  if (session) {
    offerings = upcomingTerms.length ? await useSession(CourseOffering.find({ academicTerm: { $in: upcomingTerms.map((term) => term._id) } })
      .select('course academicTerm status capacity enrolledCount eligibleMajors eligibleCohorts scheduleSlots')).lean() : [];
    activatedAllowances = await readActivatedGraduationAllowances(student, upcomingTerms, { session });
  } else {
    [offerings, activatedAllowances] = await Promise.all([
      upcomingTerms.length ? CourseOffering.find({ academicTerm: { $in: upcomingTerms.map((term) => term._id) } })
        .select('course academicTerm status capacity enrolledCount eligibleMajors eligibleCohorts scheduleSlots').lean() : [],
      readActivatedGraduationAllowances(student, upcomingTerms),
    ]);
  }
  return buildRecoveryAnalysis({ student, catalogue, records, terms, offerings, schedules: planningSchedules,
    activatedAllowances, approvedExitExams, now });
}

export function strategyFromAnalysis(analysis, strategyId) {
  if (!analysis?.summary?.remaining) return null;
  const strategy = ['fastest', 'balanced', 'lighter-load'].includes(strategyId)
    ? analysis.strategies.find((item) => item.id === strategyId) : null;
  if (!strategy) return null;
  return strategy;
}

export const recoveryPlannerLimits = Object.freeze({ maxTerms: MAX_TERMS, maxSearchStates: MAX_STATES });
