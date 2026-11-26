// FR-24: Course offering duplication. Uses mocked models only; no database is touched.
import assert from 'node:assert/strict';
import { test, beforeEach, afterEach, mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import CourseOffering from '../models/CourseOffering.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { User } from '../models/User.js';
import router from '../routes/courseOfferingRoutes.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { duplicateTermOfferings } from '../controllers/courseOfferingController.js';
import { parseTermSeason, findDuplicationConflicts, findSlotsWithoutInstructor, INSTRUCTOR_NOT_SET } from '../services/offeringDuplication.js';

const id = (n) => n.toString(16).padStart(24, '0');
const query = (value) => {
  const q = { populate: () => q, sort: () => q, select: () => q, lean: () => q, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return q;
};

const TERMS = {
  // Project convention: the year in a term name is the calendar year in which the term starts.
  winter: { _id: id(101), name: 'Winter 2027', termStart: new Date('2027-09-18') },
  spring: { _id: id(102), name: 'Spring 2027', termStart: new Date('2027-02-06') },
  summer: { _id: id(103), name: 'Summer 2027', termStart: new Date('2027-07-03') },
  target: { _id: id(200), name: 'Winter 2028', termStart: new Date('2028-09-16') },
};
const COURSES = {
  csen: { _id: id(301), code: 'CSEN401', name: 'Computer Programming Lab' },
  math: { _id: id(302), code: 'MATH203', name: 'Mathematics III' },
  dmet: { _id: id(303), code: 'DMET501', name: 'Media Engineering' },
};
const INSTRUCTOR = id(401);
const COORD = id(402);

const sourceOffering = (n, course, termId, slots, extra = {}) => ({
  _id: id(500 + n),
  course,
  academicTerm: termId,
  status: 'Open',
  capacity: 120,
  enrolledCount: 87,
  coordinator: { _id: COORD, fullName: 'Dr. Coord' },
  instructors: [{ _id: INSTRUCTOR, fullName: 'Dr. Lecturer' }],
  teachingAssistants: ['TA Sara'],
  eligibleMajors: ['CS', 'DMET'],
  eligibleSemesters: [4],
  eligibleCohorts: [{ major: 'CS', semester: 4 }, { major: 'DMET', semester: 4 }],
  notes: 'Old activity: moved room after week 3',
  scheduleSlots: slots,
  ...extra,
});
const slot = (type, group, day, period, startTime, endTime, location, instructor, capacity, enrolledCount, extra = {}) =>
  ({ _id: id(900 + Math.floor(Math.random() * 1000)), type, group, day, period, startTime, endTime, location, instructor, capacity, enrolledCount, ...extra });

const standardSlots = () => [
  slot('Lecture', 'All', 'Sunday', 1, '08:15', '09:45', 'H1', 'Dr. Lecturer', 120, 87, { meetingNumber: 1, optionNumber: 1 }),
  slot('Tutorial', 'T11', 'Monday', 2, '10:00', '11:30', 'C3.201', 'TA Sara', 30, 29),
  slot('Lab', 'L12', 'Tuesday', 3, '11:45', '13:15', 'C7.02', 'TA Sara', 25, 25),
];

let db;
beforeEach(() => {
  db = {
    terms: Object.values(TERMS),
    offerings: {
      [TERMS.winter._id]: [
        sourceOffering(1, COURSES.csen, TERMS.winter._id, standardSlots()),
        sourceOffering(2, COURSES.math, TERMS.winter._id, [slot('Lecture', 'All', 'Wednesday', 4, '13:45', '15:15', 'H2', 'Dr. Math', 200, 150)]),
      ],
      [TERMS.spring._id]: [sourceOffering(3, COURSES.dmet, TERMS.spring._id, [slot('Lecture', 'All', 'Thursday', 1, '08:15', '09:45', 'H5', 'Dr. Media', 80, 70)])],
      [TERMS.summer._id]: [sourceOffering(4, COURSES.math, TERMS.summer._id, [slot('Lecture', 'All', 'Saturday', 2, '10:00', '11:30', 'H3', 'Dr. Math', 60, 40)])],
      [TERMS.target._id]: [],
    },
    created: [],
  };
  mock.method(AcademicTerm, 'find', () => query(db.terms));
  mock.method(AcademicTerm, 'findById', async (termId) => db.terms.find((t) => t._id === String(termId)) || null);
  mock.method(CourseOffering, 'find', (filter) => query([...(db.offerings[String(filter.academicTerm)] || [])]));
  mock.method(CourseOffering, 'create', async (doc) => {
    // Build a real Mongoose document so the copy is checked against the actual schema.
    const offering = new CourseOffering(doc);
    await offering.validate();
    const targetList = db.offerings[String(doc.academicTerm)];
    if (targetList.some((o) => String(o.course?._id ?? o.course) === String(doc.course))) {
      throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    }
    targetList.push({ ...offering.toObject({ virtuals: true }), course: Object.values(COURSES).find((c) => c._id === String(doc.course)) });
    db.created.push(offering);
    return offering;
  });
});
afterEach(() => mock.restoreAll());

async function duplicate(body) {
  const r = { status: 200 };
  await duplicateTermOfferings({ body }, {
    status(n) { r.status = n; return this; },
    json(value) { r.body = value; return this; },
  });
  return r;
}

// 1-3: successful duplication from each season
for (const [season, key, expectedCodes] of [
  ['Winter', 'winter', ['CSEN401', 'MATH203']],
  ['Spring', 'spring', ['DMET501']],
  ['Summer', 'summer', ['MATH203']],
]) {
  test(`duplicates offerings from a previous ${season} term`, async () => {
    const r = await duplicate({ sourceYear: 2027, sourceSeason: season, targetTermId: TERMS.target._id });
    assert.equal(r.status, 201);
    assert.equal(r.body.success, true);
    assert.equal(r.body.data.sourceTerm.name, TERMS[key].name);
    assert.equal(r.body.data.createdCount, expectedCodes.length);
    assert.equal(r.body.data.skippedCount, 0);
    assert.deepEqual(r.body.data.created.map((c) => c.courseCode).sort(), expectedCodes);
    assert.ok(db.created.every((o) => String(o.academicTerm) === TERMS.target._id));
  });
}

test('season names are matched case-insensitively', async () => {
  const r = await duplicate({ sourceYear: '2027', sourceSeason: 'winter', targetTermId: TERMS.target._id });
  assert.equal(r.status, 201);
});

// 4: invalid or missing source term
test('rejects a missing or invalid source year or season', async () => {
  assert.equal((await duplicate({ sourceSeason: 'Winter', targetTermId: TERMS.target._id })).status, 400);
  assert.equal((await duplicate({ sourceYear: 'abc', sourceSeason: 'Winter', targetTermId: TERMS.target._id })).status, 400);
  assert.equal((await duplicate({ sourceYear: 2027, targetTermId: TERMS.target._id })).status, 400);
  assert.equal((await duplicate({ sourceYear: 2027, sourceSeason: 'Autumn', targetTermId: TERMS.target._id })).status, 400);
  assert.equal(db.created.length, 0);
});

test('reports a source season and year that has no academic term', async () => {
  const r = await duplicate({ sourceYear: 2019, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.status, 404);
  assert.match(r.body.message, /Winter 2019/);
  assert.ok(r.body.hint);
});

test('refuses an ambiguous source term or a source equal to the target', async () => {
  db.terms.push({ _id: id(104), name: 'Winter 2027 (copy)' });
  assert.equal((await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id })).status, 409);
  db.terms.pop();
  assert.equal((await duplicate({ sourceYear: 2028, sourceSeason: 'Winter', targetTermId: TERMS.target._id })).status, 400);
  assert.equal(db.created.length, 0);
});

// 5: invalid or missing target term
test('rejects a missing, malformed or unknown target term', async () => {
  assert.equal((await duplicate({ sourceYear: 2027, sourceSeason: 'Winter' })).status, 400);
  assert.equal((await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: 'not-an-id' })).status, 400);
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: id(999) });
  assert.equal(r.status, 404);
  assert.match(r.body.message, /target academic term/);
  assert.equal(db.created.length, 0);
});

// 6: missing source offerings
test('reports a source term that has no offerings', async () => {
  db.offerings[TERMS.summer._id] = [];
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Summer', targetTermId: TERMS.target._id });
  assert.equal(r.status, 404);
  assert.match(r.body.message, /no course offerings/);
  assert.equal(db.created.length, 0);
});

// 7: existing target offerings are skipped and never overwritten
test('skips courses that already have an offering in the target term', async () => {
  const existing = { _id: id(600), course: COURSES.csen, academicTerm: TERMS.target._id, status: 'Open', capacity: 10, enrolledCount: 3,
    instructors: [], scheduleSlots: [slot('Lecture', 'All', 'Thursday', 5, '15:30', '17:00', 'H9', 'Dr. Other', 10, 3)] };
  const snapshot = structuredClone(existing);
  db.offerings[TERMS.target._id].push(existing);
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.status, 201);
  assert.equal(r.body.data.createdCount, 1);
  assert.equal(r.body.data.skippedCount, 1);
  assert.equal(r.body.data.skipped[0].courseCode, 'CSEN401');
  assert.match(r.body.data.skipped[0].reason, /already exists/);
  assert.deepEqual(existing, snapshot);
  assert.ok(db.created.every((o) => String(o.course) !== COURSES.csen._id));
});

// 8: courses, instructors and eligible groups
test('copies courses, teaching staff and eligible major/semester groups', async () => {
  await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  const copy = db.created.find((o) => String(o.course) === COURSES.csen._id);
  assert.ok(copy);
  assert.deepEqual(copy.instructors.map(String), [INSTRUCTOR]);
  assert.equal(String(copy.coordinator), COORD);
  assert.deepEqual([...copy.teachingAssistants], ['TA Sara']);
  assert.deepEqual([...copy.eligibleMajors], ['CS', 'DMET']);
  assert.deepEqual([...copy.eligibleSemesters], [4]);
  assert.deepEqual(copy.eligibleCohorts.map((c) => `${c.major}-${c.semester}`), ['CS-4', 'DMET-4']);
});

// 8b: free-text instructor names from Offering Details
test('copies instructorNames into each duplicated offering without touching existing target offerings', async () => {
  const [csen, math] = db.offerings[TERMS.winter._id];
  csen.instructorNames = ['Dr. Guest Lecturer', 'Eng. Part Timer'];
  math.instructorNames = ['Source Math Name'];
  // MATH203 already has an offering in the target term, with its own names.
  db.offerings[TERMS.target._id] = [sourceOffering(90, COURSES.math, TERMS.target._id, [], { status: 'Draft', instructorNames: ['Existing Name'] })];
  const existingBefore = structuredClone(db.offerings[TERMS.target._id][0]);

  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.body.data.createdCount, 1);
  assert.equal(r.body.data.skippedCount, 1);
  const copy = db.created.find((o) => String(o.course) === COURSES.csen._id);
  assert.deepEqual([...copy.instructorNames], ['Dr. Guest Lecturer', 'Eng. Part Timer']);
  // The copy holds its own list, so editing the draft never changes the source offering.
  copy.instructorNames.push('Draft-only name');
  assert.deepEqual(csen.instructorNames, ['Dr. Guest Lecturer', 'Eng. Part Timer']);
  // The existing target offering is skipped, keeps its own names and is otherwise unchanged.
  assert.ok(!db.created.some((o) => String(o.course) === COURSES.math._id));
  assert.deepEqual(db.offerings[TERMS.target._id][0], existingBefore);
  assert.deepEqual(db.offerings[TERMS.target._id][0].instructorNames, ['Existing Name']);
});

test('source offerings without instructorNames are copied with an empty list', async () => {
  await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(db.created.length, 2);
  for (const copy of db.created) assert.deepEqual([...copy.instructorNames], []);
});

// 9: slot structure
test('lecture, tutorial and lab slots keep their groups, days, times and rooms', async () => {
  await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  const copy = db.created.find((o) => String(o.course) === COURSES.csen._id);
  const pick = (s) => [s.type, s.group, s.day, s.period, s.startTime, s.endTime, s.location, s.instructor].join('|');
  assert.deepEqual(copy.scheduleSlots.map(pick), standardSlots().map(pick));
  assert.equal(copy.scheduleSlots[0].meetingNumber, 1);
  assert.equal(copy.scheduleSlots[0].optionNumber, 1);
  // Copies get fresh slot ids, so old student assignments cannot point at them.
  const sourceIds = db.offerings[TERMS.winter._id][0].scheduleSlots.map((s) => String(s._id));
  assert.ok(copy.scheduleSlots.every((s) => !sourceIds.includes(String(s._id))));
});

// 10-12: capacities copied, counts reset, remaining recalculated
test('copies maximum capacities, resets assigned counts and recalculates remaining capacity', async () => {
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  const copy = db.created.find((o) => String(o.course) === COURSES.csen._id);
  assert.equal(copy.capacity, 120);
  assert.deepEqual(copy.scheduleSlots.map((s) => s.capacity), [120, 30, 25]);
  assert.equal(copy.enrolledCount, 0);
  assert.ok(copy.scheduleSlots.every((s) => s.enrolledCount === 0));
  assert.deepEqual(copy.scheduleSlots.map((s) => s.remainingCapacity), [120, 30, 25]);
  const summary = r.body.data.created.find((c) => c.courseCode === 'CSEN401');
  assert.deepEqual(summary.scheduleSlots.map((s) => s.remainingCapacity), [120, 30, 25]);
});

// 13: unpublished drafts
test('every duplicated offering is an unpublished Draft', async () => {
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.ok(db.created.length > 0);
  assert.ok(db.created.every((o) => o.status === 'Draft'));
  assert.ok(r.body.data.created.every((c) => c.status === 'Draft'));
  assert.match(r.body.message, /unpublished drafts/);
  assert.match(r.body.hint, /publish/i);
});

// 14: conflicts
test('flags room and instructor conflicts without changing the copied schedule', async () => {
  // Existing target offering books H1 on Sunday period 1 with a different lecturer.
  db.offerings[TERMS.target._id].push({ _id: id(601), course: { _id: id(399), code: 'PHYS101' }, academicTerm: TERMS.target._id, status: 'Open',
    scheduleSlots: [slot('Lecture', 'All', 'Sunday', 1, '08:15', '09:45', 'H1', 'Dr. Physics', 100, 0)] });
  // A second source offering re-uses TA Sara at the same time as the CSEN401 tutorial, in another room.
  db.offerings[TERMS.winter._id].push(sourceOffering(5, COURSES.dmet, TERMS.winter._id,
    [slot('Tutorial', 'T20', 'Monday', 2, '10:00', '11:30', 'C3.105', 'TA Sara', 25, 10)]));

  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  const { conflicts } = r.body.data;
  const room = conflicts.find((c) => c.type === 'room');
  const instructor = conflicts.find((c) => c.type === 'instructor');
  assert.ok(room, 'room conflict reported');
  assert.equal(room.resource, 'H1');
  assert.equal(room.slot.courseCode, 'CSEN401');
  assert.equal(room.conflictsWith.courseCode, 'PHYS101');
  assert.equal(room.conflictsWith.isNew, false);
  assert.match(room.message, /Room H1/);
  assert.ok(instructor, 'instructor conflict reported');
  assert.equal(instructor.resource, 'TA Sara');
  assert.deepEqual([instructor.slot.courseCode, instructor.conflictsWith.courseCode].sort(), ['CSEN401', 'DMET501']);
  assert.match(r.body.message, /conflict warning/);
  // Schedules are kept exactly as copied.
  const csen = db.created.find((o) => String(o.course) === COURSES.csen._id);
  assert.equal(csen.scheduleSlots[0].location, 'H1');
  assert.equal(csen.scheduleSlots[0].day, 'Sunday');
});

test('conflict detection treats overlapping clock times as clashes and ignores separate days', () => {
  const a = { offeringId: 'a', courseCode: 'A', scheduleSlots: [{ type: 'Lecture', day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'H1', instructor: 'X' }] };
  const b = { offeringId: 'b', courseCode: 'B', scheduleSlots: [{ type: 'Lab', day: 'Sunday', period: 2, startTime: '09:00', endTime: '10:30', location: 'h1', instructor: 'Y' }] };
  const c = { offeringId: 'c', courseCode: 'C', scheduleSlots: [{ type: 'Lab', day: 'Monday', period: 1, startTime: '08:15', endTime: '09:45', location: 'H1', instructor: 'X' }] };
  const result = findDuplicationConflicts([a, c], [b]);
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'room');
});

// 15: no student data copied
test('does not copy student assignments, requests, publication status or history', async () => {
  const schedules = mock.method(StudentSchedule, 'find', () => query([]));
  await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  for (const copy of db.created) {
    const plain = copy.toObject();
    assert.equal(plain.enrolledCount, 0);
    assert.equal(plain.status, 'Draft');
    assert.equal(plain.notes, '');
    assert.ok(plain.scheduleSlots.every((s) => s.enrolledCount === 0));
    for (const field of ['students', 'enrolledStudents', 'assignments', 'swapRequests', 'changeRequests', 'history', 'activity']) {
      assert.equal(plain[field], undefined, `${field} should not be copied`);
    }
  }
  // Student schedules, swap/change requests and activity live in other collections and are never read or written.
  assert.equal(schedules.mock.callCount(), 0);
});

// 16: Administrator only
test('only Administrators can run the duplication endpoint', async () => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  mock.method(RevokedToken, 'exists', async () => null);
  let role = 'ADMINISTRATOR';
  mock.method(User, 'findById', () => query({
    _id: id(1), fullName: 'Staff Member', role, accountStatus: 'ACTIVE',
    email: role === 'ADMINISTRATOR' ? 'admin@guc.edu.eg' : `${role.toLowerCase()}@guc.edu.eg`,
  }));

  const app = express();
  app.use(express.json());
  app.use('/api/offerings', router);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const send = (asRole) => fetch(`http://127.0.0.1:${server.address().port}/api/offerings/duplicate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(asRole ? { Authorization: `Bearer ${jwt.sign({ id: id(1), role: asRole }, process.env.JWT_SECRET, { expiresIn: '1h' })}` } : {}) },
    body: JSON.stringify({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id }),
  });
  try {
    assert.equal((await send()).status, 401);
    for (const other of ['COORDINATOR', 'ADVISOR']) {
      role = other;
      assert.equal((await send(other)).status, 403);
    }
    assert.equal(db.created.length, 0);
    role = 'ADMINISTRATOR';
    assert.equal((await send('ADMINISTRATOR')).status, 201);
    assert.equal(db.created.length, 2);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

// 17: repeating the operation
test('running the duplication twice does not overwrite or duplicate target offerings', async () => {
  const first = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(first.body.data.createdCount, 2);
  const afterFirst = JSON.stringify(db.offerings[TERMS.target._id]);
  const second = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(second.status, 200);
  assert.equal(second.body.data.createdCount, 0);
  assert.equal(second.body.data.skippedCount, 2);
  assert.equal(db.offerings[TERMS.target._id].length, 2);
  assert.equal(JSON.stringify(db.offerings[TERMS.target._id]), afterFirst);
});

test('a concurrent duplicate-key insert is reported as skipped, not overwritten', async () => {
  const realCreate = CourseOffering.create;
  mock.method(CourseOffering, 'create', async () => { throw Object.assign(new Error('E11000'), { code: 11000 }); });
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.createdCount, 0);
  assert.equal(r.body.data.skippedCount, 2);
  assert.ok(realCreate);
});

test('term names are parsed into season and academic year', () => {
  assert.deepEqual(parseTermSeason({ name: 'Winter 2027' }), { season: 'Winter', years: [2027] });
  assert.deepEqual(parseTermSeason({ name: 'spring 2026/2027' }), { season: 'Spring', years: [2026, 2027] });
  assert.deepEqual(parseTermSeason({ name: 'Summer', termStart: '2025-07-01' }), { season: 'Summer', years: [2025] });
  assert.equal(parseTermSeason({ name: 'TEST1' }).season, null);
});

// Review fix 1: compact and other term name formats
test('term names in compact, separated and mixed-case formats are recognised', () => {
  const cases = [
    ['Summer2027', 'Summer', [2027]],
    ['SPRING2027', 'Spring', [2027]],
    ['winter-2027', 'Winter', [2027]],
    ['Winter 2027', 'Winter', [2027]],
    ['Term: Spring 2026/2027', 'Spring', [2026, 2027]],
    ['Summer2026/2027', 'Summer', [2026, 2027]],
    ['2027 Winter', 'Winter', [2027]],
  ];
  for (const [name, season, years] of cases) assert.deepEqual(parseTermSeason({ name }), { season, years }, name);
  // A season must be its own word, and a five-digit typo is not a year: fall back to the start date.
  assert.equal(parseTermSeason({ name: 'Wintering 2027' }).season, null);
  assert.equal(parseTermSeason({ name: 'Fall 2027' }).season, null);
  assert.deepEqual(parseTermSeason({ name: 'Winter 20279', termStart: '2027-09-20' }), { season: 'Winter', years: [2027] });
  assert.deepEqual(parseTermSeason({ name: 'Winter 20279' }), { season: 'Winter', years: [] });
});

test('duplicates from a compact-format source term name', async () => {
  db.terms = db.terms.map((t) => (t._id === TERMS.summer._id ? { ...t, name: 'Summer2027' } : t));
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'summer', targetTermId: TERMS.target._id });
  assert.equal(r.status, 201);
  assert.equal(r.body.data.sourceTerm.name, 'Summer2027');
  assert.equal(r.body.data.createdCount, 1);
});

test('ambiguity is still detected across different name formats', async () => {
  db.terms.push({ _id: id(105), name: 'summer2027' });
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Summer', targetTermId: TERMS.target._id });
  assert.equal(r.status, 409);
  assert.match(r.body.message, /Summer 2027.*summer2027/);
  assert.equal(db.created.length, 0);
});


// Review fix 2 (option A): instructor conflicts use only the instructor entered on each slot
const person = (n, fullName, email) => ({ _id: id(700 + n), fullName, email });
const off = (key, code, instructors, slots, coordinator = null) => ({ offeringId: key, courseCode: code, instructors, coordinator, scheduleSlots: slots });
const at = (type, day, start, end, room, instructor = '') => ({ type, group: type === 'Lecture' ? 'All' : 'G1', day, period: null, startTime: start, endTime: end, location: room, instructor });
const DR_X = person(1, 'Dr. X', 'x@guc.edu.eg');
const DR_Y = person(2, 'Dr. Y', 'y@guc.edu.eg');

test('offering-level instructors are never assumed to teach unnamed slots', () => {
  for (const type of ['Lecture', 'Tutorial', 'Lab']) {
    const created = off('new', 'CSEN1', [DR_X], [at(type, 'Sunday', '08:15', '09:45', 'H1')]);
    const existing = off('old', 'MATH1', [DR_X], [at(type, 'Sunday', '08:15', '09:45', 'H2')]);
    assert.equal(findDuplicationConflicts([created], [existing]).length, 0, type);
  }
});

test('slot-level instructors clash consistently for lectures, tutorials and labs', () => {
  const types = ['Lecture', 'Tutorial', 'Lab'];
  for (const a of types) {
    for (const b of types) {
      const created = off('new', 'CSEN1', [], [at(a, 'Monday', '10:00', '11:30', 'R1', 'Dr. X')]);
      const existing = off('old', 'MATH1', [], [at(b, 'Monday', '11:00', '12:30', 'R2', 'dr. x')]);
      const result = findDuplicationConflicts([created], [existing]);
      assert.equal(result.length, 1, `${a} vs ${b}`);
      assert.equal(result[0].type, 'instructor');
      assert.equal(result[0].slot.slotType, a);
      assert.equal(result[0].conflictsWith.slotType, b);
    }
  }
});

test('slot names and emails are matched to the same instructor account', () => {
  // Dr. X is an assigned account on CSEN1; MATH1 names the same person by email, CSEN2 by name.
  const byAccountName = off('a', 'CSEN1', [DR_X], [at('Lecture', 'Tuesday', '08:15', '09:45', 'H1', 'Dr. X')]);
  const byEmail = off('b', 'CSEN2', [], [at('Lab', 'Tuesday', '09:00', '10:30', 'C2', 'X@GUC.edu.eg')]);
  const coordinatorSlot = off('c', 'MATH1', [], [at('Tutorial', 'Tuesday', '08:30', '10:00', 'C3', 'y@guc.edu.eg')], DR_Y);
  const coordinatorByName = off('d', 'MATH2', [], [at('Lecture', 'Tuesday', '09:30', '11:00', 'H4', 'Dr. Y')]);
  const result = findDuplicationConflicts([byAccountName, byEmail], [coordinatorSlot, coordinatorByName]);
  const summary = result.map((c) => `${c.resource}:${c.slot.courseCode}>${c.conflictsWith.courseCode}`).sort();
  assert.deepEqual(summary, ['Dr. X:CSEN1>CSEN2']);
  // The coordinator account links "y@guc.edu.eg" and "Dr. Y", but both slots are existing, so FR24 does not report them.
  const withNew = findDuplicationConflicts([coordinatorByName], [coordinatorSlot]);
  assert.deepEqual(withNew.map((c) => [c.type, c.resource]), [['instructor', 'Dr. Y']]);
});

test('slot names with no matching account still clash by name', () => {
  const a = off('a', 'CSEN1', [], [at('Tutorial', 'Wednesday', '10:00', '11:30', 'C1', 'TA Sara')]);
  const b = off('b', 'CSEN2', [], [at('Lab', 'Wednesday', '10:00', '11:30', 'C2', 'ta sara')]);
  const result = findDuplicationConflicts([a], [b]);
  assert.equal(result.length, 1);
  assert.equal(result[0].resource, 'TA Sara');
});

test('instructor conflicts are found among duplicated offerings and against the target term', () => {
  const a = off('a', 'CSEN1', [], [at('Lecture', 'Monday', '10:00', '11:30', 'H1', 'Dr. X')]);
  const b = off('b', 'CSEN2', [], [at('Lab', 'Monday', '11:00', '12:30', 'C1', 'Dr. X')]);
  const old = off('c', 'MATH1', [], [at('Tutorial', 'Monday', '10:30', '11:15', 'C2', 'Dr. X')]);
  const result = findDuplicationConflicts([a, b], [old]);
  const pairs = result.map((c) => `${c.slot.courseCode}>${c.conflictsWith.courseCode}:${c.conflictsWith.isNew}`).sort();
  assert.deepEqual(pairs, ['CSEN1>CSEN2:true', 'CSEN1>MATH1:false', 'CSEN2>MATH1:false']);
});

test('no false instructor conflicts', () => {
  const base = off('base', 'MATH1', [DR_X], [at('Lecture', 'Sunday', '08:15', '09:45', 'H1', 'Dr. X')]);
  // Different named instructor at the same time.
  assert.equal(findDuplicationConflicts([off('a', 'CSEN1', [DR_X], [at('Lecture', 'Sunday', '08:15', '09:45', 'H2', 'Dr. Y')])], [base]).length, 0);
  // Same instructor back-to-back or on another day.
  assert.equal(findDuplicationConflicts([off('b', 'CSEN2', [], [at('Lab', 'Sunday', '09:45', '11:15', 'C1', 'Dr. X'), at('Lab', 'Monday', '08:15', '09:45', 'C1', 'Dr. X')])], [base]).length, 0);
  // Two existing offerings that clash with each other are not reported by FR24.
  const otherExisting = off('c', 'PHYS1', [], [at('Lecture', 'Sunday', '08:15', '09:45', 'H3', 'Dr. X')]);
  assert.equal(findDuplicationConflicts([], [base, otherExisting]).length, 0);
});

test('duplicated slots without an instructor are listed as not checked', () => {
  const created = [
    off('a', 'CSEN1', [DR_X], [at('Lecture', 'Sunday', '08:15', '09:45', 'H1'), at('Tutorial', 'Monday', '10:00', '11:30', 'C1', 'TA Sara'), at('Lab', 'Tuesday', '11:45', '13:15', 'C2', '  ')]),
  ];
  const result = findSlotsWithoutInstructor(created);
  assert.deepEqual(result.map((r) => r.slotType), ['Lecture', 'Lab']);
  assert.ok(result.every((r) => r.courseCode === 'CSEN1' && r.message.endsWith(INSTRUCTOR_NOT_SET)));
  assert.equal(INSTRUCTOR_NOT_SET, 'Instructor not set — conflicts not checked');
});

test('the endpoint uses slot instructors only and reports slots with no instructor', async () => {
  // Existing target lecture lists Dr. Lecturer on the offering but names nobody on the slot: no conflict.
  db.offerings[TERMS.target._id].push({ _id: id(602), course: { _id: id(398), code: 'ELCT201' }, academicTerm: TERMS.target._id, status: 'Open',
    instructors: [{ _id: INSTRUCTOR, fullName: 'Dr. Lecturer', email: 'lecturer@guc.edu.eg' }],
    scheduleSlots: [slot('Lecture', 'All', 'Sunday', 2, '09:00', '10:30', 'H8', '', 100, 0)] });
  // Existing target lab names Dr. Lecturer by email, overlapping the copied CSEN401 lecture: conflict.
  db.offerings[TERMS.target._id].push({ _id: id(603), course: { _id: id(397), code: 'ELCT202' }, academicTerm: TERMS.target._id, status: 'Open',
    instructors: [], scheduleSlots: [slot('Lab', 'L1', 'Sunday', 3, '09:30', '11:00', 'C9', 'lecturer@guc.edu.eg', 20, 0)] });
  // A source slot with no instructor.
  db.offerings[TERMS.winter._id][1].scheduleSlots.push(slot('Tutorial', 'T5', 'Thursday', 1, '08:15', '09:45', 'C4', '', 30, 12));

  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  const instructorHits = r.body.data.conflicts.filter((c) => c.type === 'instructor');
  assert.deepEqual(instructorHits.map((c) => `${c.resource}:${c.slot.courseCode}>${c.conflictsWith.courseCode}`), ['Dr. Lecturer:CSEN401>ELCT202']);
  const notSet = r.body.data.instructorNotSet;
  assert.equal(notSet.length, 1);
  assert.equal(notSet[0].courseCode, 'MATH203');
  assert.equal(notSet[0].slotType, 'Tutorial');
  assert.match(notSet[0].message, /Instructor not set — conflicts not checked/);
  assert.match(r.body.message, /1 slot\(s\) with no instructor set/);
});

// ======================================================================== Audit fix A: previous source term
import { checkPreviousTerm, resolveTermYear, findTermsBySeasonAndYear, isActiveOffering } from '../services/offeringDuplication.js';
import { getDuplicationSource } from '../controllers/courseOfferingController.js';

test('A: a source term that starts before the target is accepted (Winter -> Winter, Summer -> Winter)', async () => {
  const winter = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(winter.status, 201);
  db.created = [];
  db.offerings[TERMS.target._id] = [];
  const summer = await duplicate({ sourceYear: 2027, sourceSeason: 'Summer', targetTermId: TERMS.target._id });
  assert.equal(summer.status, 201);
});

test('A: different seasons are allowed when the source is earlier (Winter 2027 -> Spring 2028)', async () => {
  const spring28 = { _id: id(201), name: 'Spring 2028', termStart: new Date('2028-02-05') };
  db.terms.push(spring28);
  db.offerings[spring28._id] = [];
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: spring28._id });
  assert.equal(r.status, 201);
  assert.ok(db.created.every((o) => String(o.academicTerm) === spring28._id));
});

test('A: the same source and target term is rejected', async () => {
  const r = await duplicate({ sourceYear: 2028, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'SAME_TERM');
  assert.equal(db.created.length, 0);
});

test('A: a source term that starts after the target is rejected with a clear message', async () => {
  // Winter 2027 starts in September 2027, after Spring 2027 (February 2027).
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.spring._id });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'SOURCE_NOT_PREVIOUS');
  assert.match(r.body.message, /previous term/);
  assert.ok(r.body.hint);
  assert.equal(db.created.length, 0);
  // Two terms starting on the same day are not "previous" either.
  assert.ok(checkPreviousTerm({ _id: 'a', name: 'A', termStart: '2027-02-01' }, { _id: 'b', name: 'B', termStart: '2027-02-01' }));
});

test('A: missing or invalid term start dates are rejected instead of guessed', async () => {
  db.terms = db.terms.map((t) => (t._id === TERMS.target._id ? { ...t, termStart: undefined } : t));
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.status, 422);
  assert.equal(r.body.code, 'TERM_DATES_MISSING');
  assert.match(r.body.message, /Winter 2028/);
  assert.equal(db.created.length, 0);
  assert.equal(checkPreviousTerm({ _id: 'a', name: 'A', termStart: 'not a date' }, { _id: 'b', name: 'B', termStart: '2028-01-01' }).code, 'TERM_DATES_MISSING');
});

// ======================================================================== Audit fix B: cancelled target offerings
const cancelledTarget = (n, slots) => ({ _id: id(700 + n), course: { _id: id(380 + n), code: `OLD${n}` }, academicTerm: TERMS.target._id, status: 'Cancelled', scheduleSlots: slots });

test('B: a cancelled target offering does not cause a room conflict', async () => {
  // Same room H1, same day and period as the CSEN401 lecture.
  db.offerings[TERMS.target._id].push(cancelledTarget(1, [slot('Lecture', 'All', 'Sunday', 1, '08:15', '09:45', 'H1', 'Dr. Physics', 100, 0)]));
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.body.data.conflicts.filter((c) => c.type === 'room').length, 0);
  assert.equal(db.offerings[TERMS.target._id][0].status, 'Cancelled', 'the cancelled offering is left unchanged');
});

test('B: a cancelled target offering does not cause an instructor conflict', async () => {
  // TA Sara teaches the CSEN401 tutorial on Monday period 2; the cancelled offering uses another room.
  db.offerings[TERMS.target._id].push(cancelledTarget(2, [slot('Tutorial', 'T30', 'Monday', 2, '10:00', '11:30', 'C9.999', 'TA Sara', 25, 0)]));
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.body.data.conflicts.filter((c) => c.type === 'instructor').length, 0);
});

test('B: active target offerings (Open, Draft, Closed) still cause room and instructor conflicts', async () => {
  for (const [n, status] of [[3, 'Open'], [4, 'Draft'], [5, 'Closed']]) {
    db.offerings[TERMS.target._id] = [{ ...cancelledTarget(n, [
      slot('Lecture', 'All', 'Sunday', 1, '08:15', '09:45', 'H1', 'Dr. Physics', 100, 0),
      slot('Tutorial', 'T30', 'Monday', 2, '10:00', '11:30', 'C9.999', 'TA Sara', 25, 0),
    ]), status }];
    db.created = [];
    const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
    const types = r.body.data.conflicts.filter((c) => c.conflictsWith.courseCode === `OLD${n}`).map((c) => c.type).sort();
    assert.deepEqual(types, ['instructor', 'room'], status);
  }
  assert.equal(isActiveOffering({ status: 'Cancelled' }), false);
  assert.equal(isActiveOffering({ status: 'Open' }), true);
});

test('B: cancelled source offerings remain skipped', async () => {
  db.offerings[TERMS.winter._id].push(sourceOffering(6, COURSES.dmet, TERMS.winter._id, [], { status: 'Cancelled' }));
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.body.data.createdCount, 2);
  assert.ok(r.body.data.skipped.some((s) => s.courseCode === 'DMET501' && /cancelled/.test(s.reason)));
  assert.ok(db.created.every((o) => String(o.course) !== COURSES.dmet._id));
});

// ======================================================================== New: select which offerings to duplicate
const idsOf = (...offerings) => offerings.map((o) => String(o._id));
const winterSource = () => db.offerings[TERMS.winter._id];
const runSelected = (sourceOfferingIds) => duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id, sourceOfferingIds });

test('Selection: omitting sourceOfferingIds keeps the original behaviour (all offerings)', async () => {
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.body.data.selectionMode, 'all');
  assert.equal(r.body.data.selectedCount, 2);
  assert.equal(r.body.data.createdCount, 2);
});

test('Selection: only the one selected offering is duplicated', async () => {
  const [csen] = winterSource();
  const r = await runSelected(idsOf(csen));
  assert.equal(r.status, 201);
  assert.equal(r.body.data.selectionMode, 'selected');
  assert.equal(r.body.data.selectedCount, 1);
  assert.equal(r.body.data.sourceOfferingCount, 2);
  assert.equal(r.body.data.createdCount, 1);
  assert.deepEqual(db.created.map((o) => String(o.course)), [COURSES.csen._id]);
  assert.match(r.body.message, /1 of 1 selected/);
});

test('Selection: two specific offerings are duplicated and the deselected one is never created', async () => {
  db.offerings[TERMS.winter._id].push(sourceOffering(7, COURSES.dmet, TERMS.winter._id, []));
  const [csen, , dmet] = winterSource();
  const r = await runSelected(idsOf(csen, dmet));
  assert.equal(r.body.data.selectedCount, 2);
  assert.deepEqual(db.created.map((o) => String(o.course)).sort(), [COURSES.csen._id, COURSES.dmet._id].sort());
  assert.ok(db.created.every((o) => String(o.course) !== COURSES.math._id), 'MATH203 was deselected');
});

test('Selection: a selected offering keeps its full structure and becomes a Draft with reset counts', async () => {
  const [csen] = winterSource();
  csen.instructorNames = ['Guest Lecturer'];
  await runSelected(idsOf(csen));
  const copy = db.created[0];
  assert.equal(copy.status, 'Draft');
  assert.equal(copy.enrolledCount, 0);
  assert.deepEqual([...copy.instructorNames], ['Guest Lecturer']);
  assert.deepEqual(copy.instructors.map(String), [INSTRUCTOR]);
  assert.equal(String(copy.coordinator), COORD);
  assert.deepEqual([...copy.teachingAssistants], ['TA Sara']);
  assert.deepEqual(copy.eligibleCohorts.map((c) => `${c.major}-${c.semester}`), ['CS-4', 'DMET-4']);
  const pick = (s) => [s.type, s.group, s.day, s.period, s.startTime, s.endTime, s.location, s.capacity, s.meetingNumber ?? '', s.optionNumber ?? ''].join('|');
  assert.deepEqual(copy.scheduleSlots.map(pick), csen.scheduleSlots.map(pick));
  assert.ok(copy.scheduleSlots.every((s) => s.enrolledCount === 0 && s.remainingCapacity === s.capacity));
});

test('Selection: an empty, non-list, duplicated or malformed selection is rejected and nothing is created', async () => {
  const [csen] = winterSource();
  assert.equal((await runSelected([])).status, 400);
  assert.equal((await runSelected('all')).status, 400);
  assert.equal((await runSelected([String(csen._id), String(csen._id)])).status, 400);
  const bad = await runSelected(['not-an-id', 42]);
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body.invalidIds, ['not-an-id', '42']);
  assert.equal(db.created.length, 0);
});

test('Selection: offerings of another term or unknown ids are rejected and nothing is created', async () => {
  const [csen] = winterSource();
  const springOffering = db.offerings[TERMS.spring._id][0];
  const r = await runSelected([String(csen._id), String(springOffering._id)]);
  assert.equal(r.status, 422);
  assert.match(r.body.message, /do not belong to Winter 2027/);
  assert.deepEqual(r.body.invalidIds, [String(springOffering._id)]);
  assert.equal((await runSelected([id(999999)])).status, 422);
  assert.equal(db.created.length, 0);
});

test('Selection: a selected course already in the target term is skipped and left unchanged', async () => {
  const [csen, math] = winterSource();
  const existing = { _id: id(610), course: COURSES.math, academicTerm: TERMS.target._id, status: 'Open', capacity: 5, enrolledCount: 2, scheduleSlots: [] };
  const snapshot = structuredClone(existing);
  db.offerings[TERMS.target._id].push(existing);
  const r = await runSelected(idsOf(csen, math));
  assert.equal(r.body.data.selectedCount, 2);
  assert.equal(r.body.data.createdCount, 1);
  assert.equal(r.body.data.skippedCount, 1);
  assert.equal(r.body.data.skipped[0].courseCode, 'MATH203');
  assert.deepEqual(existing, snapshot);
});

test('Selection: a selected cancelled offering is skipped, not duplicated', async () => {
  db.offerings[TERMS.winter._id].push(sourceOffering(8, COURSES.dmet, TERMS.winter._id, [], { status: 'Cancelled' }));
  const cancelled = winterSource()[2];
  const r = await runSelected(idsOf(cancelled));
  assert.equal(r.body.data.createdCount, 0);
  assert.equal(r.body.data.skippedCount, 1);
  assert.match(r.body.data.skipped[0].reason, /cancelled/);
});

test('Selection: conflicts are reported only for the selected copies', async () => {
  // DMET501 would clash with CSEN401 (TA Sara, Monday period 2) but is not selected.
  db.offerings[TERMS.winter._id].push(sourceOffering(9, COURSES.dmet, TERMS.winter._id,
    [slot('Tutorial', 'T20', 'Monday', 2, '10:00', '11:30', 'C3.105', 'TA Sara', 25, 10)]));
  const [csen, math, dmet] = winterSource();
  const onlyTwo = await runSelected(idsOf(csen, math));
  assert.equal(onlyTwo.body.data.conflicts.filter((c) => c.type === 'instructor').length, 0);
  db.created = []; db.offerings[TERMS.target._id] = [];
  const withDmet = await runSelected(idsOf(csen, dmet));
  assert.ok(withDmet.body.data.conflicts.some((c) => c.type === 'instructor' && c.resource === 'TA Sara'));
});

test('Selection: a later source term is still refused even with a valid selection', async () => {
  const [csen] = winterSource();
  const r = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.spring._id, sourceOfferingIds: idsOf(csen) });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'SOURCE_NOT_PREVIOUS');
  assert.equal(db.created.length, 0);
});

// Source list for the selection checklist (GET /api/offerings/duplicate/source)
async function preview(queryParams) {
  const r = { status: 200 };
  await getDuplicationSource({ query: queryParams }, { status(n) { r.status = n; return this; }, json(value) { r.body = value; return this; } });
  return r;
}

test('Source list: offerings of the source term with status, existence in target and cancelled ones unavailable', async () => {
  db.offerings[TERMS.winter._id].push(sourceOffering(10, COURSES.dmet, TERMS.winter._id, [], { status: 'Cancelled' }));
  db.offerings[TERMS.target._id].push({ _id: id(620), course: COURSES.math._id, academicTerm: TERMS.target._id, status: 'Open', scheduleSlots: [] });
  const r = await preview({ sourceYear: '2027', sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(r.status, 200);
  const rows = Object.fromEntries(r.body.data.offerings.map((o) => [o.courseCode, o]));
  assert.equal(rows.CSEN401.selectable, true);
  assert.equal(rows.CSEN401.existsInTarget, false);
  assert.equal(rows.MATH203.existsInTarget, true);
  assert.equal(rows.DMET501.selectable, false);
  assert.match(rows.DMET501.unavailableReason, /Cancelled/);
  assert.equal(db.created.length, 0, 'listing never creates anything');
});

test('Source list: works before a target is chosen, and refuses a later source term', async () => {
  const noTarget = await preview({ sourceYear: '2027', sourceSeason: 'Winter' });
  assert.equal(noTarget.status, 200);
  assert.equal(noTarget.body.data.targetTerm, null);
  assert.ok(noTarget.body.data.offerings.every((o) => o.existsInTarget === false));
  const later = await preview({ sourceYear: '2027', sourceSeason: 'Winter', targetTermId: TERMS.spring._id });
  assert.equal(later.status, 400);
  assert.equal(later.body.code, 'SOURCE_NOT_PREVIOUS');
  assert.equal((await preview({ sourceYear: '2027', sourceSeason: 'Autumn' })).status, 400);
});

test('Source list route is registered before /:id so it is not read as an offering id', () => {
  const paths = router.stack.filter((layer) => layer.route).map((layer) => `${Object.keys(layer.route.methods)[0]} ${layer.route.path}`);
  assert.ok(paths.indexOf('get /duplicate/source') > -1);
  assert.ok(paths.indexOf('get /duplicate/source') < paths.indexOf('get /:id'));
});

// ======================================================================== Two-year term names
test('Two-year names: the year is the one the term starts in (project convention), otherwise ambiguous', () => {
  assert.deepEqual(resolveTermYear({ name: 'Winter 2026', termStart: '2026-09-15' }), { year: 2026, years: [2026], ambiguous: false, resolvedBy: 'name' });
  assert.equal(resolveTermYear({ name: 'Winter 2026/2027', termStart: '2026-09-15' }).year, 2026);
  assert.equal(resolveTermYear({ name: 'Spring 2026/2027', termStart: '2027-02-06' }).year, 2027);
  assert.equal(resolveTermYear({ name: 'Winter 2026/2027', termStart: '2026-09-15' }).resolvedBy, 'termStart');
  for (const term of [{ name: 'Winter 2026/2027' }, { name: 'Winter 2026/2027', termStart: '2025-09-01' }, { name: 'Winter 2026/2027', termStart: 'bad' }]) {
    const resolved = resolveTermYear(term);
    assert.equal(resolved.year, null, JSON.stringify(term));
    assert.equal(resolved.ambiguous, true);
  }
  const terms = [{ _id: 'w', name: 'Winter 2026/2027', termStart: '2026-09-15' }];
  assert.equal(findTermsBySeasonAndYear(terms, 'Winter', 2026).length, 1);
  assert.equal(findTermsBySeasonAndYear(terms, 'Winter', 2027).length, 0, 'never matched to the other named year');
});

test('Two-year names: a resolvable two-year source term duplicates; an unresolvable one is reported as ambiguous', async () => {
  db.terms = db.terms.map((t) => (t._id === TERMS.winter._id ? { ...t, name: 'Winter 2027/2028' } : t));
  const resolved = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(resolved.status, 201);
  assert.equal((await duplicate({ sourceYear: 2028, sourceSeason: 'Winter', targetTermId: TERMS.target._id })).status, 400, '2028 resolves to the target itself, never to the two-year source');

  db.created = []; db.offerings[TERMS.target._id] = [];
  db.terms = db.terms.map((t) => (t._id === TERMS.winter._id ? { ...t, termStart: undefined } : t));
  const ambiguous = await duplicate({ sourceYear: 2027, sourceSeason: 'Winter', targetTermId: TERMS.target._id });
  assert.equal(ambiguous.status, 409);
  assert.match(ambiguous.body.message, /ambiguous/);
  assert.equal(db.created.length, 0);
});
