// Builds the full seed plan in memory. Pure functions only: nothing here touches a database,
// so the plan can be previewed, validated and tested offline.
import { createHash } from 'node:crypto';
import { CURRICULUM, LANGUAGE_COURSES, ELECTIVE_PLACEHOLDER, SOURCE } from './officialCurriculum.js';

export const SYNTHETIC_LABEL = 'SYNTHETIC - development data, not an official GUC schedule';
export const DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
// Same period table as the slot editor (client/src/offerings/SlotManagerModal.jsx).
export const PERIOD_TIMES = {
  1: ['08:15', '09:45'], 2: ['10:00', '11:30'], 3: ['11:45', '13:15'], 4: ['13:45', '15:15'], 5: ['15:45', '17:15'],
};
export const MAJORS = ['CS', 'DMET'];
const COMPONENTS = [['Lecture', 'lecture'], ['Tutorial', 'tutorial'], ['Lab', 'lab']];
const GROUPS = ['1', '2'];
const SLOT_CAPACITY = 30;

// Assumptions the workbook does not settle. They are applied ONLY when the caller opts in,
// they are meant for the development database, and each one is reported in the preview.
export const DEV_ASSUMPTIONS = {
  creditHours: 'Credit hours = the workbook\'s total weekly contact hours. UNCONFIRMED: the workbook has no credit-hour column.',
  courseType: 'Unclassified curriculum entries are stored as core. UNCONFIRMED: the workbook does not classify all course types.',
  offeringSeason: 'Odd semesters are offered in Winter and even semesters in Spring. UNCONFIRMED: the workbook gives no offering season.',
  languageSemester: 'English and German courses take their semester from the first digit of the course number. UNCONFIRMED.',
  englishType: 'English courses are typed "huma". UNCONFIRMED: the workbook does not classify them.',
  sharedCourse: 'A course listed for both majors in different semesters is stored with major "MET" and its earliest semester.',
  oddHours: 'For synthetic slots only, 1 or 3 weekly hours are rounded up to whole sessions.',
};

// Deterministic ids: the same record always gets the same _id, so re-running cannot duplicate it.
export const oid = (kind, key) => createHash('md5').update(`project-x-seed:${kind}:${key}`).digest('hex').slice(0, 24);
export const normalizeCode = (code) => String(code).replace(/\s+/g, '').toUpperCase();
const storedCode = (code) => String(code).trim().toUpperCase();
const seasonOf = (semester) => (semester % 2 ? 'Winter' : 'Spring');
const sessions = (hours) => Math.ceil((hours || 0) / 2);

export function buildCourses({ devAssumptions = false } = {}) {
  const courses = [], blockers = [];
  for (const entry of CURRICULUM) {
    if (!entry.code) {
      blockers.push(`"${entry.title}" (workbook row ${entry.placements[0].row}) has no course code and is not imported.`);
      continue;
    }
    const scopes = [...new Set(entry.placements.map((placement) => placement.scope))];
    const semester = Math.min(...entry.placements.map((placement) => placement.semester));
    courses.push({
      official: true,
      record: {
        _id: oid('course', normalizeCode(entry.code)), code: storedCode(entry.code), name: entry.title,
        creditHours: devAssumptions ? entry.hours.total : null,
        type: entry.type || (devAssumptions ? 'core' : null),
        major: devAssumptions ? (scopes.length === 1 && scopes[0] !== 'Common' ? scopes[0] : 'MET') : null,
        recommendedSemester: devAssumptions ? semester : null,
        offeringSeason: devAssumptions ? seasonOf(semester) : null,
        prerequisites: entry.prerequisites.map(storedCode),
        contactHours: entry.hours,
        curriculumPlacements: entry.placements.map(({ semester: placementSemester, scope, row }) => ({ semester: placementSemester, scope, worksheetRow: row })),
        curriculumSource: { workbook: SOURCE.workbook, sheet: SOURCE.sheet, worksheetRows: entry.placements.map(({ row }) => row) },
        curriculumFlags: [...entry.flags],
        curriculumOnly: true,
      },
      hours: entry.hours, placements: entry.placements,
      source: { ...SOURCE, rows: entry.placements.map((placement) => placement.row) },
      flags: [...entry.flags],
    });
  }
  for (const entry of LANGUAGE_COURSES) {
    const semester = devAssumptions ? Number(String(entry.code).match(/\d/)[0]) : null;
    courses.push({
      official: true,
      record: {
        _id: oid('course', normalizeCode(entry.code)), code: storedCode(entry.code), name: entry.title,
        creditHours: devAssumptions ? entry.hours.total : null,
        type: entry.type || (devAssumptions ? 'huma' : null),
        major: devAssumptions ? 'MET' : null, recommendedSemester: semester,
        offeringSeason: devAssumptions ? seasonOf(semester) : null,
        prerequisites: [],
        contactHours: entry.hours,
        curriculumPlacements: [],
        curriculumSource: { workbook: SOURCE.workbook, sheet: SOURCE.sheet, worksheetRows: [entry.row] },
        curriculumFlags: [...entry.flags, ...(entry.titleNote ? [entry.titleNote] : [])],
        curriculumOnly: true,
      },
      hours: entry.hours, placements: [], category: entry.category,
      source: { ...SOURCE, rows: [entry.row] },
      flags: [...entry.flags, ...(entry.titleNote ? [entry.titleNote] : [])],
    });
  }
  for (const course of courses) {
    course.unresolved = Object.entries(course.record).filter(([, value]) => value === null).map(([field]) => field);
  }
  return { courses, blockers };
}

// Clearly labelled stand-ins: the workbook has elective placeholders but no official codes or names.
export function buildSyntheticElectives() {
  return Array.from({ length: 10 }, (_, index) => {
    const number = String(index + 1).padStart(2, '0'), semester = ELECTIVE_PLACEHOLDER.semesters[index < 5 ? 0 : 1];
    return {
      official: false,
      record: {
        _id: oid('course', `SYN-ELEC${number}`), code: `SYN-ELEC ${number}`, name: `SYNTHETIC Elective ${number} (development data)`,
        creditHours: ELECTIVE_PLACEHOLDER.hours.total, type: 'elective', major: 'MET',
        recommendedSemester: semester, offeringSeason: seasonOf(semester), prerequisites: [],
      },
      hours: ELECTIVE_PLACEHOLDER.hours, placements: [], unresolved: [],
      source: { ...SOURCE, rows: ELECTIVE_PLACEHOLDER.rows },
      flags: ['Synthetic stand-in. Official elective codes and names have not been supplied.'],
    };
  });
}

export function validateCourses(courses) {
  const errors = [], codes = new Map();
  for (const { record } of courses) {
    const key = normalizeCode(record.code);
    if (codes.has(key)) errors.push(`Duplicate course code ${record.code}.`);
    codes.set(key, record);
  }
  for (const { record } of courses) {
    for (const prerequisite of record.prerequisites) {
      if (!codes.has(normalizeCode(prerequisite))) errors.push(`${record.code} requires ${prerequisite}, which is not in the catalogue.`);
    }
  }
  const state = new Map();
  const visit = (key, trail) => {
    if (state.get(key) === 'done') return;
    if (state.get(key) === 'open') { errors.push(`Prerequisite cycle: ${[...trail, codes.get(key).code].join(' -> ')}.`); return; }
    state.set(key, 'open');
    for (const prerequisite of codes.get(key)?.prerequisites || []) {
      if (codes.has(normalizeCode(prerequisite))) visit(normalizeCode(prerequisite), [...trail, codes.get(key).code]);
    }
    state.set(key, 'done');
  };
  for (const key of codes.keys()) visit(key, []);
  return errors;
}

// Two synthetic terms so both odd and even semesters have offerings. Names and dates are
// development values only; official term names and dates have not been supplied.
export const SYNTHETIC_TERMS = [
  { key: 'winter', season: 'Winter', name: 'DEV SYNTHETIC Winter (not official)', termStart: '2026-09-15', termEnd: '2027-01-31', teachingStart: '2026-09-20', teachingEnd: '2027-01-15', advisingDeadline: '2026-11-15', swapDeadline: '2026-11-30' },
  { key: 'spring', season: 'Spring', name: 'DEV SYNTHETIC Spring (not official)', termStart: '2027-02-15', termEnd: '2027-06-30', teachingStart: '2027-02-20', teachingEnd: '2027-06-15', advisingDeadline: '2027-03-31', swapDeadline: '2027-04-15' },
];

// Development-only staff logins. A new, empty development database has no users, so nobody could
// open the Coordinator or Administrator screens without them. They are new synthetic accounts:
// nothing is read or copied from any existing user.
export function buildSyntheticStaff() {
  return [['coordinator', 'COORDINATOR', 'Coordinator'], ['administrator', 'ADMINISTRATOR', 'Administrator']].map(([key, role, title]) => ({
    _id: oid('user', `dev.${key}`), fullName: `DEV ${title} (synthetic)`, email: `dev.${key}@guc.edu.eg`, role, accountStatus: 'ACTIVE',
  }));
}

const cohortTakes = (course, major, semester) => course.placements.some((placement) => placement.semester === semester && ['Common', major].includes(placement.scope));

export function buildSyntheticSchedule(courses) {
  const errors = [];
  const scheduled = courses.filter((course) => course.official && course.placements.length);
  if (scheduled.some((course) => course.unresolved.length)) {
    return { errors: ['Synthetic offerings need credit hours. Re-run with --dev-assumptions or resolve the credit-hour rule first.'], terms: [], offerings: [], templates: [], templateOfferings: [], students: [], schedules: [] };
  }
  const terms = SYNTHETIC_TERMS.map(({ key, season, ...fields }) => ({ _id: oid('term', key), ...fields, key, season }));
  const offerings = [], templates = [], templateOfferings = [], students = [], schedules = [];

  for (const term of terms) {
    const occupied = new Map(), roomsUsed = new Map();
    const grid = (semester, group) => {
      const key = `${semester}:${group}`;
      if (!occupied.has(key)) occupied.set(key, new Set());
      return occupied.get(key);
    };
    const termCourses = scheduled.map((course) => ({ course, placements: course.placements.filter((placement) => seasonOf(placement.semester) === term.season) }))
      .filter((item) => item.placements.length).sort((a, b) => a.course.record.code.localeCompare(b.course.record.code));

    for (const { course, placements } of termCourses) {
      const semesters = [...new Set(placements.map((placement) => placement.semester))].sort((a, b) => a - b);
      const majors = placements.some((placement) => placement.scope === 'Common') ? [...MAJORS] : [...new Set(placements.map((placement) => placement.scope))];
      const offeringKey = `${term.key}:${normalizeCode(course.record.code)}`, scheduleSlots = [];
      for (const group of GROUPS) {
        // Group 1 fills the week from Saturday forward, group 2 from Thursday backward, so the two groups differ.
        const order = Array.from({ length: DAYS.length * 5 }, (_, cell) => (group === '1' ? cell : DAYS.length * 5 - 1 - cell));
        for (const [type, field] of COMPONENTS) {
          for (let meeting = 0; meeting < sessions(course.hours[field]); meeting++) {
            const cell = order.find((candidate) => semesters.every((semester) => !grid(semester, group).has(candidate)));
            if (cell === undefined) { errors.push(`No free weekly cell for ${course.record.code} ${type} group ${group} in ${term.name}.`); continue; }
            semesters.forEach((semester) => grid(semester, group).add(cell));
            const day = DAYS[Math.floor(cell / 5)], period = (cell % 5) + 1, room = (roomsUsed.get(cell) || 0) + 1;
            roomsUsed.set(cell, room);
            scheduleSlots.push({
              _id: oid('slot', `${offeringKey}:${type}:${group}:${meeting}`), type, group, day, period,
              startTime: PERIOD_TIMES[period][0], endTime: PERIOD_TIMES[period][1],
              location: `SYN-R${String(room).padStart(2, '0')}`, instructor: '', capacity: SLOT_CAPACITY, enrolledCount: 0,
            });
          }
        }
      }
      offerings.push({
        _id: oid('offering', offeringKey), course: course.record._id, academicTerm: term._id, status: 'Open',
        capacity: SLOT_CAPACITY * GROUPS.length, enrolledCount: 0, coordinator: null, instructors: [], teachingAssistants: [],
        eligibleMajors: majors, eligibleSemesters: semesters, scheduleSlots, notes: SYNTHETIC_LABEL,
        courseCode: course.record.code, courseName: course.record.name, creditHours: course.record.creditHours, placements,
      });
    }

    const termSemesters = [...new Set(termCourses.flatMap((item) => item.placements.map((placement) => placement.semester)))].sort((a, b) => a - b);
    for (const major of MAJORS) for (const semester of termSemesters) {
      const cohort = offerings.filter((offering) => String(offering.academicTerm) === String(term._id) && cohortTakes({ placements: offering.placements }, major, semester));
      if (!cohort.length) continue;
      const cohortKey = `${term.key}:${major}:${semester}`;
      for (const group of GROUPS) {
        const templateId = oid('template', `${cohortKey}:${group}`);
        templates.push({ _id: templateId, name: `SYN ${major} S${semester} G${group}`, description: SYNTHETIC_LABEL, major, semester, groupNumber: group, published: true, revision: 0, academicTerm: term._id });
        for (const offering of cohort) {
          templateOfferings.push({
            _id: oid('templateOffering', `${cohortKey}:${group}:${offering.courseCode}`), template: templateId, courseOffering: offering._id,
            slotIds: offering.scheduleSlots.filter((slot) => slot.group === group).map((slot) => slot._id),
          });
        }
      }
      if (semester > 7) continue; // Students are created for the taught semesters 1-7 only.
      for (const number of [1, 2]) {
        const studentId = `90-${MAJORS.indexOf(major) + 1}${String(semester).padStart(2, '0')}0${number}`;
        const student = {
          _id: oid('student', studentId), studentId, fullName: `Synthetic ${major} S${semester} Student ${number}`,
          email: `syn.${major.toLowerCase()}.s${semester}.n${number}@student.guc.edu.eg`, role: 'NORMAL_STUDENT', accountStatus: 'ACTIVE',
          type: 'Normal', faculty: 'MET', major, semester, standing: 'Good Academic Standing', active: true, workflowStatus: 'Not Started',
        };
        students.push(student);
        if (number !== 1) continue; // Student 2 stays unassigned so assignment (FR30) can be tried by hand.
        const courseSnapshots = cohort.map((offering) => {
          const slots = offering.scheduleSlots.filter((slot) => slot.group === '1');
          offering.enrolledCount += 1; slots.forEach((slot) => { slot.enrolledCount += 1; });
          return {
            offeringId: offering._id, courseCode: offering.courseCode, courseName: offering.courseName, creditHours: offering.creditHours,
            slots: slots.map((slot) => ({ slotId: slot._id, type: slot.type, group: slot.group, day: slot.day, period: slot.period, startTime: slot.startTime, endTime: slot.endTime, location: slot.location })),
          };
        });
        schedules.push({
          _id: oid('schedule', `${term.key}:${studentId}`), student: student._id, academicTerm: term._id, template: oid('template', `${cohortKey}:1`),
          groupNumber: '1', status: 'Processed', complete: true, validationIssues: [], courses: courseSnapshots, studentId,
        });
      }
    }
  }
  return { errors, terms, offerings, templates, templateOfferings, students, schedules };
}

const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

// Independent re-check of the generated timetable: complete slots, no cohort clashes, no double-booked rooms, counts within capacity.
export function validateSchedule({ terms, offerings, templates, templateOfferings, schedules }) {
  const errors = [], offeringById = new Map(offerings.map((offering) => [offering._id, offering]));
  for (const term of terms) {
    for (const field of ['teachingStart', 'teachingEnd', 'advisingDeadline', 'swapDeadline']) {
      if (term[field] < term.termStart || term[field] > term.termEnd) errors.push(`${term.name}: ${field} is outside the term dates.`);
    }
    const rooms = new Set();
    for (const offering of offerings.filter((item) => item.academicTerm === term._id)) for (const slot of offering.scheduleSlots) {
      const key = `${slot.day}:${slot.period}:${slot.location}`;
      if (rooms.has(key)) errors.push(`${term.name}: room ${slot.location} is double-booked on ${slot.day} period ${slot.period}.`);
      rooms.add(key);
    }
  }
  for (const offering of offerings) {
    if (!offering.scheduleSlots.length) errors.push(`${offering.courseCode}: no timetable slots.`);
    if (offering.enrolledCount > offering.capacity) errors.push(`${offering.courseCode}: enrolled count exceeds capacity.`);
    for (const slot of offering.scheduleSlots) {
      if (!DAYS.includes(slot.day) || !PERIOD_TIMES[slot.period] || !slot.location || !slot.group) errors.push(`${offering.courseCode}: slot ${slot._id} is incomplete.`);
      if (!/^\d\d:\d\d$/.test(slot.startTime || '') || !/^\d\d:\d\d$/.test(slot.endTime || '') || minutes(slot.endTime) <= minutes(slot.startTime)) errors.push(`${offering.courseCode}: slot ${slot._id} has invalid times.`);
      if (slot.enrolledCount > slot.capacity) errors.push(`${offering.courseCode}: slot ${slot._id} is over capacity.`);
    }
  }
  for (const template of templates) {
    const links = templateOfferings.filter((link) => link.template === template._id), taken = [];
    if (!links.length) errors.push(`${template.name}: no courses.`);
    for (const link of links) {
      const offering = offeringById.get(link.courseOffering);
      if (!offering) { errors.push(`${template.name}: link to a missing offering.`); continue; }
      if (offering.academicTerm !== template.academicTerm) errors.push(`${template.name}: ${offering.courseCode} is in another term.`);
      if (!link.slotIds.length) errors.push(`${template.name}: ${offering.courseCode} has no selected slots.`);
      for (const slotId of link.slotIds) {
        const slot = offering.scheduleSlots.find((candidate) => candidate._id === slotId);
        if (!slot) { errors.push(`${template.name}: selected slot ${slotId} does not exist.`); continue; }
        if (taken.some((other) => other.day === slot.day && minutes(slot.startTime) < minutes(other.endTime) && minutes(other.startTime) < minutes(slot.endTime))) {
          errors.push(`${template.name}: timetable clash on ${slot.day} ${slot.startTime} (${offering.courseCode}).`);
        }
        taken.push(slot);
      }
    }
  }
  for (const schedule of schedules) {
    if (!templates.some((template) => template._id === schedule.template)) errors.push(`Schedule for ${schedule.studentId}: missing template.`);
  }
  return errors;
}

// Add-on for the Advisor and Advising Student views: one advisor, three advising students and one
// individual schedule in each state the screens treat differently. It is built on top of the seeded
// Winter offerings (CS semester 3, group 2) and lists the exact seat-counter increases it needs,
// because these schedules take seats in offerings that already exist.
const ADVISING_STATES = [
  { key: 'draft', status: 'Draft', complete: false, courseCount: 3, gpa: 2.6, standing: 'Good Academic Standing', advisingReason: 'Unattended courses' },
  { key: 'review', status: 'Ready for Student Review', complete: true, gpa: 2.9, standing: 'Good Academic Standing', advisingReason: 'Transfer student' },
  { key: 'processed', status: 'Processed', complete: true, gpa: 3.8, standing: 'Probation', advisingReason: 'Probation' },
];
export function buildAdvisingAddOn({ terms, offerings }) {
  const errors = [], term = terms.find((item) => item.key === 'winter');
  const cohort = offerings.filter((offering) => offering.academicTerm === term?._id && cohortTakes({ placements: offering.placements }, 'CS', 3))
    .sort((a, b) => a.courseCode.localeCompare(b.courseCode));
  if (!term || !cohort.length) return { errors: ['The advising add-on needs the seeded Winter term and its CS semester 3 offerings.'], advisor: null, students: [], schedules: [], counterChanges: [] };
  const advisor = { _id: oid('user', 'dev.advisor'), fullName: 'DEV Advisor (synthetic)', email: 'dev.advisor@guc.edu.eg', role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' };
  const students = [], schedules = [], changes = new Map();
  ADVISING_STATES.forEach((state, index) => {
    const studentId = `91-1030${index + 1}`, taken = cohort.slice(0, state.courseCount || cohort.length), missing = cohort.slice(taken.length);
    const student = {
      _id: oid('student', studentId), studentId, fullName: `Synthetic Advising CS S3 (${state.status})`, email: `syn.adv.cs.s3.${state.key}@student.guc.edu.eg`,
      role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE', type: 'Advising', gpa: state.gpa, faculty: 'MET', major: 'CS', semester: 3, standing: state.standing,
      active: true, advisor: advisor._id, workflowStatus: state.status, advisingReason: state.advisingReason,
    };
    students.push(student);
    const courses = taken.map((offering) => {
      const slots = offering.scheduleSlots.filter((slot) => slot.group === '2');
      if (!changes.has(offering._id)) changes.set(offering._id, { offeringId: offering._id, courseCode: offering.courseCode, capacity: offering.capacity, seededCount: offering.enrolledCount, delta: 0, slots: new Map() });
      const change = changes.get(offering._id); change.delta += 1;
      for (const slot of slots) {
        if (!change.slots.has(slot._id)) change.slots.set(slot._id, { slotId: slot._id, type: slot.type, group: slot.group, day: slot.day, period: slot.period, capacity: slot.capacity, seededCount: slot.enrolledCount, delta: 0 });
        change.slots.get(slot._id).delta += 1;
      }
      return {
        offeringId: offering._id, courseCode: offering.courseCode, courseName: offering.courseName, creditHours: offering.creditHours,
        slots: slots.map((slot) => ({ slotId: slot._id, type: slot.type, group: slot.group, day: slot.day, period: slot.period, startTime: slot.startTime, endTime: slot.endTime, location: slot.location })),
      };
    });
    schedules.push({
      _id: oid('schedule', `winter:${studentId}`), student: student._id, academicTerm: term._id, status: state.status, complete: state.complete,
      validationIssues: missing.length ? [`SYNTHETIC draft: ${missing.map((offering) => offering.courseCode).join(' and ')} not selected yet.`] : [],
      courses, studentId, hasProcessedAt: state.status === 'Processed',
    });
  });
  const counterChanges = [...changes.values()].map((change) => ({ ...change, slots: [...change.slots.values()] }));
  for (const change of counterChanges) {
    if (change.seededCount + change.delta > change.capacity) errors.push(`${change.courseCode}: offering capacity would be exceeded.`);
    for (const slot of change.slots) if (slot.seededCount + slot.delta > slot.capacity) errors.push(`${change.courseCode}: ${slot.type} group ${slot.group} would exceed its capacity.`);
  }
  // The two complete schedules must be clash-free; the draft is allowed to be incomplete.
  for (const schedule of schedules.filter((item) => item.complete)) {
    const taken = [];
    for (const slot of schedule.courses.flatMap((course) => course.slots)) {
      if (taken.some((other) => other.day === slot.day && other.period === slot.period)) errors.push(`Schedule ${schedule.studentId}: timetable clash on ${slot.day} period ${slot.period}.`);
      taken.push(slot);
    }
    if (schedule.courses.length !== cohort.length) errors.push(`Schedule ${schedule.studentId}: not every cohort course is included.`);
  }
  return { errors, term, advisor, students, schedules, counterChanges };
}

export function buildPlan({ devAssumptions = false, synthetic = true } = {}) {
  const { courses: official, blockers } = buildCourses({ devAssumptions });
  const electives = synthetic ? buildSyntheticElectives() : [];
  const courses = [...official, ...electives];
  const errors = validateCourses(courses);
  const schedule = synthetic
    ? buildSyntheticSchedule(courses)
    : { errors: [], terms: [], offerings: [], templates: [], templateOfferings: [], students: [], schedules: [] };
  const scheduleErrors = schedule.errors.length ? schedule.errors : validateSchedule(schedule);
  const unresolved = official.filter((course) => course.unresolved.length);
  if (unresolved.length) blockers.push(`${unresolved.length} official courses lack operational fields not present in the workbook (${[...new Set(unresolved.flatMap((course) => course.unresolved))].join(', ')}). Use --curriculum-only to store the official curriculum without inventing those values; resolve them before creating offerings.`);
  return { courses, ...schedule, staff: synthetic ? buildSyntheticStaff() : [], errors: [...errors, ...scheduleErrors], blockers, assumptions: devAssumptions ? DEV_ASSUMPTIONS : {} };
}
