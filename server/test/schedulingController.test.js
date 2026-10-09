import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, mock, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import express from 'express';
import schedulingRoutes from '../routes/schedulingRoutes.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createTemplate, updateTemplate, assignStudent, reassignStudent, getStudentWeeklySchedule,
  getRegisteredCourses, getCourseDetails, getSwapDestinationGroups, getMyProcessedSchedule,
} from '../controllers/schedulingController.js';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';

// Every model call is stubbed, so these tests never connect to MongoDB.
const oid = (number) => `64b${String(number).padStart(21, '0')}`;
const TERM = oid(1);
const OTHER_TERM = oid(2);
const TEMPLATE = oid(3);
const SID = oid(4);
const OTHER_SID = oid(5);
const OFFERING_A = oid(201);
const OFFERING_B = oid(202);

const ALL_ROLES = ['ADMINISTRATOR', 'COORDINATOR', 'ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT'];
const staff = { id: oid(900), role: 'COORDINATOR' };
const owner = { id: SID, role: 'NORMAL_STUDENT' };

before(() => { process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h'; });
beforeEach(() => { mock.method(console, 'error', () => {}); mock.method(console, 'warn', () => {}); });
afterEach(() => mock.restoreAll());

// Stands in for a Mongoose query: chainable and awaitable.
const query = (value) => {
  const chain = { sort: () => chain, populate: () => chain, select: () => chain, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return chain;
};
const forbidden = (name) => () => { throw new Error(`Unexpected call to ${name}`); };

async function call(handler, req = {}) {
  const result = { status: 200 };
  const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
  await handler({ params: {}, query: {}, body: {}, ...req }, res);
  return result;
}

const normalStudent = (id = SID, studentId = '64-1001') => ({ _id: id, studentId, fullName: 'Nour Adel', type: 'Normal', major: 'CS', semester: 3 });
const slot = (day, period, type = 'Lecture') => ({ day, period, type, location: 'H1', startTime: '08:30', endTime: '10:00' });
const course = (code, creditHours) => ({ code, name: `${code} name`, creditHours, type: 'core', major: 'CS', recommendedSemester: 3, offeringSeason: 'Winter', prerequisites: [] });
const entry = (number, code, creditHours, slots = [], term = TERM, template = TEMPLATE) => ({
  _id: oid(100 + number), template,
  courseOffering: { _id: oid(200 + number), academicTerm: term, course: course(code, creditHours), scheduleSlots: slots },
});

// Stubs everything the student-facing read handlers load. Pass null to simulate a missing record.
function stubSchedule(overrides = {}) {
  const data = {
    student: normalStudent(),
    term: { _id: TERM, name: 'Winter 2026' },
    assignment: { _id: oid(50), template: TEMPLATE },
    template: { _id: TEMPLATE, name: 'Group 1', description: 'Morning', academicTerm: TERM },
    entries: [entry(1, 'CSEN301', 4, [slot('Monday', 2), slot('Saturday', 3, 'Tutorial')]), entry(2, 'CSEN102', 6, [slot('Saturday', 1)])],
    candidates: [],
    candidateEntries: [],
    ...overrides,
  };
  return {
    studentFindOne: mock.method(Student, 'findOne', async () => data.student),
    // Awaitable for the controller and chainable for requireAuth, which also reads students by ID.
    studentFindById: mock.method(Student, 'findById', () => query(data.signedIn ?? data.student)),
    termFindById: mock.method(AcademicTerm, 'findById', async () => data.term),
    assignmentFindOne: mock.method(StudentSchedule, 'findOne', async () => data.assignment),
    templateFindById: mock.method(ScheduleTemplate, 'findById', async () => data.template),
    templateFind: mock.method(ScheduleTemplate, 'find', () => query(data.candidates)),
    entriesFind: mock.method(ScheduleTemplateOffering, 'find', (filter) => query(filter.template?.$in ? data.candidateEntries : data.entries)),
  };
}

const readHandlers = [
  ['FR31 weekly schedule', getStudentWeeklySchedule, {}],
  ['FR32 registered courses', getRegisteredCourses, {}],
  ['FR33 course details', getCourseDetails, { courseCode: 'CSEN301' }],
  ['FR34 swap destinations', getSwapDestinationGroups, {}],
];
const readRequest = (extraParams, overrides = {}) => ({ user: staff, params: { studentId: '64-1001', ...extraParams }, query: { termId: TERM }, ...overrides });

// Stored data that the student-facing views must refuse to show instead of silently skipping.
const brokenData = [
  ['a missing template', { template: null }],
  ['a template from another term', { template: { _id: TEMPLATE, name: 'Group 1', academicTerm: OTHER_TERM } }],
  ['a missing offering reference', { entries: [entry(1, 'CSEN301', 4), { _id: oid(109), template: TEMPLATE, courseOffering: null }] }],
  ['an offering from another term', { entries: [entry(1, 'CSEN301', 4), entry(2, 'CSEN102', 6, [], OTHER_TERM)] }],
  ['a missing course reference', { entries: [entry(1, 'CSEN301', 4), { ...entry(2, 'CSEN102', 6), courseOffering: { _id: oid(202), academicTerm: TERM, course: null, scheduleSlots: [] } }] }],
];

// ---------------------------------------------------------------------------------------------
// Authorization: every route, every role
// ---------------------------------------------------------------------------------------------

// The tests in this section send real HTTP requests through the actual scheduling router, so the
// middleware order (requireAuth, then the role guard, then the handler) is what is being checked.
const account = (role) => ({
  _id: SID, role, fullName: 'Current Account', accountStatus: 'ACTIVE',
  email: role.endsWith('_STUDENT') ? 'account@student.guc.edu.eg' : 'account@guc.edu.eg',
});
const bearer = (role, options = { expiresIn: '1h' }) => ({ Authorization: `Bearer ${jwt.sign({ id: SID, role }, process.env.JWT_SECRET, options)}` });

async function withServer(run) {
  const app = express();
  app.use(express.json());
  app.use('/api/scheduling', schedulingRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/scheduling`;
  const send = (method, path, headers = {}, body = {}) => fetch(base + path, {
    method, headers: { ...headers, ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }) },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  try {
    await run(send);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('every scheduling route requires a login and only admits its allowed roles', async () => {
  let currentRole;
  mock.method(User, 'findById', () => query(account(currentRole)));
  mock.method(Student, 'findById', () => query(account(currentRole)));

  const staffRoles = ['ADMINISTRATOR', 'COORDINATOR'];
  const readRoles = [...staffRoles, 'NORMAL_STUDENT'];
  // Each request is incomplete on purpose: an admitted caller stops at validation (400) before any data is loaded.
  const routes = [
    ['POST', '/templates', staffRoles],
    ['PUT', `/templates/${TEMPLATE}`, staffRoles],
    ['POST', '/assign', staffRoles],
    ['PUT', '/assign', staffRoles],
    ['GET', '/student/64-1001/weekly-schedule', readRoles],
    ['GET', '/student/64-1001/registered-courses', readRoles],
    ['GET', '/student/64-1001/course/CSEN301', readRoles],
    ['GET', '/student/64-1001/swap-destinations', readRoles],
    ['GET', '/my/processed-schedule', ['NORMAL_STUDENT']],
  ];

  await withServer(async (send) => {
    for (const [method, path, allowed] of routes) {
      assert.equal((await send(method, path)).status, 401, `${method} ${path} without a token`);
      assert.equal((await send(method, path, { Authorization: 'Bearer not-a-token' })).status, 401, `${method} ${path} with a bad token`);
      currentRole = 'COORDINATOR';
      assert.equal((await send(method, path, bearer('COORDINATOR', { expiresIn: '-1h' }))).status, 401, `${method} ${path} with an expired token`);
      for (const role of ALL_ROLES) {
        currentRole = role;
        const response = await send(method, path, bearer(role));
        assert.equal(response.status, allowed.includes(role) ? 400 : 403, `${method} ${path} as ${role}`);
        const body = await response.json();
        // FR49 checks the role in its handler; every other route is refused by the shared role guard.
        const refusedByGuard = !allowed.includes(role) && path !== '/my/processed-schedule';
        if (refusedByGuard) assert.equal(body.error.code, 'FORBIDDEN', `${method} ${path} as ${role}`);
        assert.equal(typeof (refusedByGuard ? body.error.message : body.message), 'string');
      }
    }
  });
});

test('over HTTP, only scheduling staff reach the FR28-FR30 handlers', async () => {
  // Complete, valid requests: a caller who is let through changes data, so nobody else may get that far.
  const requests = [
    ['FR28', 'POST', '/templates', validTemplate, 201, () => stubCreate()],
    ['FR29', 'PUT', `/templates/${TEMPLATE}`, { name: 'Group 2', offerings: [OFFERING_B] }, 200, () => stubUpdate()],
    ['FR30 assign', 'POST', '/assign', assignment, 201, () => stubAssign()],
    ['FR30 reassign', 'PUT', '/assign', assignment, 200, () => stubAssign()],
  ];
  await withServer(async (send) => {
    for (const [label, method, path, body, success, stubModels] of requests) {
      for (const role of [null, ...ALL_ROLES]) {
        const stubs = stubModels();
        mock.method(User, 'findById', () => query(account(role)));
        mock.method(Student, 'findById', () => query(account(role)));
        const response = await send(method, path, role ? bearer(role) : {}, body);
        const allowed = role === 'ADMINISTRATOR' || role === 'COORDINATOR';
        assert.equal(response.status, allowed ? success : role ? 403 : 401, `${label} as ${role ?? 'nobody'}`);
        if (!allowed) {
          // The handler never ran: nothing was looked up and nothing was written.
          const calls = Object.values(stubs).filter((stub) => stub?.mock).reduce((total, stub) => total + stub.mock.callCount(), 0);
          assert.equal(calls, 0, `${label} as ${role ?? 'nobody'} touched the data`);
        }
        mock.restoreAll();
      }
    }
  });
});

test('over HTTP, FR31-FR34 serve staff and the owning student, and FR49 serves the signed-in student', async () => {
  const readPaths = [
    ['FR31', 'weekly-schedule'], ['FR32', 'registered-courses'], ['FR33', 'course/CSEN301'], ['FR34', 'swap-destinations'],
  ];
  // The signed-in student account is the same document that owns student ID 64-1001.
  const signedIn = (role) => ({ ...normalStudent(), ...account(role) });
  const stubFor = (role, overrides = {}) => {
    const stubs = stubSchedule({ signedIn: signedIn(role), ...overrides });
    mock.method(User, 'findById', () => query(account(role)));
    return stubs;
  };

  await withServer(async (send) => {
    for (const [label, suffix] of readPaths) {
      const path = (studentId) => `/student/${studentId}/${suffix}?termId=${TERM}`;

      stubFor('NORMAL_STUDENT');
      let response = await send('GET', path('64-1001'), bearer('NORMAL_STUDENT'));
      assert.equal(response.status, 200, `${label}: own record`);
      assert.equal((await response.json()).success, true);
      mock.restoreAll();

      for (const student of [normalStudent(OTHER_SID, '64-2002'), null]) {
        const stubs = stubFor('NORMAL_STUDENT', { student });
        response = await send('GET', path('64-2002'), bearer('NORMAL_STUDENT'));
        assert.equal(response.status, 403, `${label}: ${student ? 'another student' : 'unknown student ID'}`);
        assert.equal((await response.json()).data, undefined);
        assert.equal(stubs.assignmentFindOne.mock.callCount(), 0);
        mock.restoreAll();
      }

      for (const role of ['ADMINISTRATOR', 'COORDINATOR']) {
        stubFor(role, { student: normalStudent(OTHER_SID, '64-2002') });
        assert.equal((await send('GET', path('64-2002'), bearer(role))).status, 200, `${label}: ${role} reads any normal student`);
        mock.restoreAll();
      }

      for (const role of ['ADVISOR', 'ADVISING_STUDENT']) {
        const stubs = stubFor(role);
        assert.equal((await send('GET', path('64-1001'), bearer(role))).status, 403, `${label}: ${role}`);
        assert.equal(stubs.studentFindOne.mock.callCount(), 0);
        mock.restoreAll();
      }

      const stubs = stubFor('NORMAL_STUDENT');
      assert.equal((await send('GET', path('64-1001'))).status, 401, `${label}: no token`);
      assert.equal(stubs.studentFindOne.mock.callCount(), 0);
      mock.restoreAll();
    }

    const processed = `/my/processed-schedule?termId=${TERM}`;
    stubFor('NORMAL_STUDENT');
    const response = await send('GET', processed, bearer('NORMAL_STUDENT'));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.student.studentId, '64-1001');
    assert.equal(body.data.totalCreditHours, 10);
    mock.restoreAll();

    for (const role of ALL_ROLES.filter((name) => name !== 'NORMAL_STUDENT')) {
      const stubs = stubFor(role);
      assert.equal((await send('GET', processed, bearer(role))).status, 403, `FR49 as ${role}`);
      assert.equal(stubs.assignmentFindOne.mock.callCount(), 0);
      mock.restoreAll();
    }
    stubFor('NORMAL_STUDENT');
    assert.equal((await send('GET', processed)).status, 401);
  });
});

// ---------------------------------------------------------------------------------------------
// Ownership: FR31-FR34
// ---------------------------------------------------------------------------------------------

test('a student can read their own schedule data but never another student\'s', async () => {
  for (const [label, handler, extraParams] of readHandlers) {
    stubSchedule();
    assert.equal((await call(handler, readRequest(extraParams, { user: owner }))).status, 200, `${label}: own record`);
    mock.restoreAll();

    // Another student's record, and an ID that does not exist, look the same to a student.
    for (const student of [normalStudent(OTHER_SID, '64-2002'), null]) {
      const stubs = stubSchedule({ student });
      stubs.termFindById.mock.mockImplementation(forbidden('AcademicTerm.findById'));
      stubs.assignmentFindOne.mock.mockImplementation(forbidden('StudentSchedule.findOne'));
      const result = await call(handler, readRequest({ ...extraParams, studentId: '64-2002' }, { user: owner }));
      assert.equal(result.status, 403, `${label}: someone else's record`);
      assert.match(result.body.message, /only view your own/);
      mock.restoreAll();
    }

    stubSchedule({ student: normalStudent(OTHER_SID, '64-2002') });
    assert.equal((await call(handler, readRequest({ ...extraParams, studentId: '64-2002' }))).status, 200, `${label}: staff may read any normal student`);
    mock.restoreAll();
  }
});

// ---------------------------------------------------------------------------------------------
// FR28: create template
// ---------------------------------------------------------------------------------------------

function stubCreate({ term = { _id: TERM }, offerings = [{ _id: OFFERING_A, academicTerm: TERM }, { _id: OFFERING_B, academicTerm: TERM }] } = {}) {
  return {
    termFindById: mock.method(AcademicTerm, 'findById', async () => term),
    offeringFind: mock.method(CourseOffering, 'find', () => query(offerings)),
    create: mock.method(ScheduleTemplate, 'create', async (fields) => ({ _id: TEMPLATE, ...fields })),
    insertMany: mock.method(ScheduleTemplateOffering, 'insertMany', async () => []),
    deleteMany: mock.method(ScheduleTemplateOffering, 'deleteMany', async () => ({})),
    deleteOne: mock.method(ScheduleTemplate, 'deleteOne', async () => ({})),
  };
}
const validTemplate = { name: 'Group 1', description: 'Morning', academicTerm: TERM, offerings: [OFFERING_A, OFFERING_B] };

test('FR28 rejects invalid input with 400 before touching any data', async () => {
  const stubs = stubCreate();
  const badBodies = [
    undefined, {}, { ...validTemplate, name: '   ' }, { ...validTemplate, name: 42 }, { ...validTemplate, description: { text: 'x' } },
    { ...validTemplate, academicTerm: 'not-an-id' }, { ...validTemplate, offerings: [] }, { ...validTemplate, offerings: 'x' },
    { ...validTemplate, offerings: ['not-an-id'] }, { ...validTemplate, offerings: [OFFERING_A, OFFERING_A] },
  ];
  for (const body of badBodies) {
    const result = await call(createTemplate, { body });
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.ok(result.body.message && result.body.hint);
  }
  assert.equal(stubs.termFindById.mock.callCount(), 0);
  assert.equal(stubs.create.mock.callCount(), 0);
});

test('FR28 refuses an unknown term, unknown offerings and offerings from another term', async () => {
  let stubs = stubCreate({ term: null });
  let result = await call(createTemplate, { body: validTemplate });
  assert.equal(result.status, 404);
  assert.match(result.body.message, /Academic term not found/);
  assert.equal(stubs.create.mock.callCount(), 0);
  mock.restoreAll();

  stubs = stubCreate({ offerings: [{ _id: OFFERING_A, academicTerm: TERM }] });
  result = await call(createTemplate, { body: validTemplate });
  assert.equal(result.status, 404);
  assert.ok(result.body.message.includes(OFFERING_B) && !result.body.message.includes(OFFERING_A));
  assert.equal(stubs.create.mock.callCount(), 0);
  mock.restoreAll();

  stubs = stubCreate({ offerings: [{ _id: OFFERING_A, academicTerm: TERM }, { _id: OFFERING_B, academicTerm: OTHER_TERM }] });
  result = await call(createTemplate, { body: validTemplate });
  assert.equal(result.status, 400);
  assert.ok(result.body.message.includes(OFFERING_B) && /do not belong/.test(result.body.message));
  assert.equal(stubs.create.mock.callCount(), 0);
});

test('FR28 creates the template with its offerings', async () => {
  const stubs = stubCreate();
  const result = await call(createTemplate, { body: validTemplate });
  assert.equal(result.status, 201);
  assert.deepEqual(result.body.template, { _id: TEMPLATE, name: 'Group 1', academicTerm: TERM, offeringsCount: 2 });
  assert.deepEqual(stubs.create.mock.calls[0].arguments[0], { name: 'Group 1', description: 'Morning', academicTerm: TERM });
  assert.deepEqual(stubs.insertMany.mock.calls[0].arguments[0], [
    { template: TEMPLATE, courseOffering: OFFERING_A }, { template: TEMPLATE, courseOffering: OFFERING_B },
  ]);
});

test('FR28 reports a duplicate name as 400 and rolls back when the offerings cannot be saved', async () => {
  let stubs = stubCreate();
  stubs.create.mock.mockImplementation(async () => { throw Object.assign(new Error('duplicate'), { code: 11000 }); });
  let result = await call(createTemplate, { body: validTemplate });
  assert.equal(result.status, 400);
  assert.match(result.body.message, /already exists/);
  mock.restoreAll();

  mock.method(console, 'error', () => {});
  stubs = stubCreate();
  stubs.insertMany.mock.mockImplementation(async () => { throw new Error('write failed'); });
  result = await call(createTemplate, { body: validTemplate });
  assert.equal(result.status, 500);
  assert.deepEqual(stubs.deleteMany.mock.calls[0].arguments[0], { template: TEMPLATE });
  assert.deepEqual(stubs.deleteOne.mock.calls[0].arguments[0], { _id: TEMPLATE });
});

// ---------------------------------------------------------------------------------------------
// FR29: update template
// ---------------------------------------------------------------------------------------------

function stubUpdate({ template = { _id: TEMPLATE, name: 'Group 1', description: 'Morning', academicTerm: TERM }, offerings = [{ _id: OFFERING_B, academicTerm: TERM }] } = {}) {
  return {
    templateFindById: mock.method(ScheduleTemplate, 'findById', async () => template),
    entriesFind: mock.method(ScheduleTemplateOffering, 'find', async () => [{ template: TEMPLATE, courseOffering: OFFERING_A }]),
    offeringFind: mock.method(CourseOffering, 'find', () => query(offerings)),
    update: mock.method(ScheduleTemplate, 'findByIdAndUpdate', async () => template),
    deleteMany: mock.method(ScheduleTemplateOffering, 'deleteMany', async () => ({})),
    insertMany: mock.method(ScheduleTemplateOffering, 'insertMany', async () => []),
    count: mock.method(ScheduleTemplateOffering, 'countDocuments', async () => 1),
  };
}
const updateRequest = (body, id = TEMPLATE) => ({ params: { id }, body });

test('FR29 rejects invalid input with 400 before touching any data', async () => {
  const stubs = stubUpdate();
  const badRequests = [
    updateRequest({ name: 'x' }, 'not-an-id'), updateRequest(undefined), updateRequest({}), updateRequest({ name: '  ' }), updateRequest({ name: 7 }),
    updateRequest({ description: 7 }), updateRequest({ offerings: 'x' }), updateRequest({ offerings: [] }), updateRequest({ offerings: ['not-an-id'] }),
    updateRequest({ offerings: [OFFERING_A, OFFERING_A] }),
  ];
  for (const request of badRequests) {
    const result = await call(updateTemplate, request);
    assert.equal(result.status, 400, JSON.stringify(request));
    assert.ok(result.body.message && result.body.hint);
  }
  assert.equal(stubs.templateFindById.mock.callCount(), 0);

  const badOffering = await call(updateTemplate, updateRequest({ offerings: ['not-an-id'] }));
  assert.equal(badOffering.body.message, "The offering ID 'not-an-id' is not a valid MongoDB ObjectId.");
});

test('FR29 refuses an unknown template, unknown offerings and offerings from another term without changing anything', async () => {
  let stubs = stubUpdate({ template: null });
  assert.equal((await call(updateTemplate, updateRequest({ name: 'Group 2' }))).status, 404);
  mock.restoreAll();

  stubs = stubUpdate({ offerings: [] });
  let result = await call(updateTemplate, updateRequest({ offerings: [OFFERING_B] }));
  assert.equal(result.status, 404);
  assert.ok(result.body.message.includes(OFFERING_B));
  assert.equal(stubs.deleteMany.mock.callCount(), 0);
  mock.restoreAll();

  stubs = stubUpdate({ offerings: [{ _id: OFFERING_B, academicTerm: OTHER_TERM }] });
  result = await call(updateTemplate, updateRequest({ name: 'Group 2', offerings: [OFFERING_B] }));
  assert.equal(result.status, 400);
  assert.match(result.body.message, /do not belong/);
  assert.equal(stubs.update.mock.callCount(), 0);
  assert.equal(stubs.deleteMany.mock.callCount(), 0);
});

test('FR29 updates the details and replaces the offerings', async () => {
  const stubs = stubUpdate();
  const result = await call(updateTemplate, updateRequest({ name: 'Group 2', offerings: [OFFERING_B] }));
  assert.equal(result.status, 200);
  assert.deepEqual(stubs.update.mock.calls[0].arguments.slice(0, 2), [TEMPLATE, { name: 'Group 2' }]);
  assert.deepEqual(stubs.deleteMany.mock.calls[0].arguments[0], { template: TEMPLATE });
  assert.deepEqual(stubs.insertMany.mock.calls[0].arguments[0], [{ template: TEMPLATE, courseOffering: OFFERING_B }]);
  assert.equal(result.body.template.offeringsCount, 1);
});

test('FR29 restores the original offerings when saving the new ones fails', async () => {
  const stubs = stubUpdate();
  let inserts = 0;
  stubs.insertMany.mock.mockImplementation(async () => { if (++inserts === 1) throw new Error('write failed'); return []; });
  const result = await call(updateTemplate, updateRequest({ offerings: [OFFERING_B] }));
  assert.equal(result.status, 500);
  assert.equal(stubs.insertMany.mock.callCount(), 2);
  assert.deepEqual(stubs.insertMany.mock.calls[1].arguments[0], [{ template: TEMPLATE, courseOffering: OFFERING_A }]);

  mock.restoreAll();
  mock.method(console, 'error', () => {});
  const duplicate = stubUpdate();
  duplicate.update.mock.mockImplementation(async (_id, fields) => { if (fields.name === 'Group 2') throw Object.assign(new Error('duplicate'), { code: 11000 }); });
  const renamed = await call(updateTemplate, updateRequest({ name: 'Group 2' }));
  assert.equal(renamed.status, 400);
  assert.match(renamed.body.message, /already exists/);
});

// ---------------------------------------------------------------------------------------------
// FR30: assign / reassign
// ---------------------------------------------------------------------------------------------

function stubAssign(overrides = {}) {
  const data = {
    student: normalStudent(), template: { _id: TEMPLATE, academicTerm: TERM }, term: { _id: TERM },
    existing: { _id: oid(50), template: oid(77), save: mock.fn(async () => {}) }, ...overrides,
  };
  return {
    data,
    studentFindOne: mock.method(Student, 'findOne', async () => data.student),
    templateFindById: mock.method(ScheduleTemplate, 'findById', async () => data.template),
    termFindById: mock.method(AcademicTerm, 'findById', async () => data.term),
    create: mock.method(StudentSchedule, 'create', async () => ({})),
    assignmentFindOne: mock.method(StudentSchedule, 'findOne', async () => data.existing),
  };
}
const assignment = { studentId: ' 64-1001 ', templateId: TEMPLATE, academicTermId: TERM };

test('FR30 rejects invalid input with 400 before touching any data', async () => {
  for (const handler of [assignStudent, reassignStudent]) {
    const stubs = stubAssign();
    for (const body of [undefined, {}, { ...assignment, studentId: '  ' }, { ...assignment, studentId: 64 }, { ...assignment, templateId: 'x' }, { ...assignment, academicTermId: 'x' }, { studentId: '64-1001', templateId: TEMPLATE }]) {
      const result = await call(handler, { body });
      assert.equal(result.status, 400, JSON.stringify(body));
      assert.ok(result.body.message && result.body.hint);
    }
    assert.equal(stubs.studentFindOne.mock.callCount(), 0);
    mock.restoreAll();
  }
});

test('FR30 validates the student, template, academic term and their consistency', async () => {
  for (const handler of [assignStudent, reassignStudent]) {
    const cases = [
      [{ student: null }, 404, /Student not found/],
      [{ student: { ...normalStudent(), type: 'Advising' } }, 400, /Only normal students/],
      [{ template: null }, 404, /template not found/],
      [{ term: null }, 404, /Academic term not found/],
      [{ template: { _id: TEMPLATE, academicTerm: OTHER_TERM } }, 400, /does not belong/],
    ];
    for (const [overrides, status, message] of cases) {
      const stubs = stubAssign(overrides);
      const result = await call(handler, { body: assignment });
      assert.equal(result.status, status, JSON.stringify(overrides));
      assert.match(result.body.message, message);
      assert.equal(stubs.create.mock.callCount(), 0);
      assert.equal(stubs.data.existing.save.mock.callCount(), 0);
      mock.restoreAll();
    }
  }
});

test('FR30 assigns a student to a template for the explicit term', async () => {
  const stubs = stubAssign();
  const result = await call(assignStudent, { body: assignment });
  assert.equal(result.status, 201);
  assert.deepEqual(stubs.studentFindOne.mock.calls[0].arguments[0], { studentId: '64-1001' });
  assert.deepEqual(stubs.create.mock.calls[0].arguments[0], { student: SID, template: TEMPLATE, academicTerm: TERM });
  assert.deepEqual(result.body.assignment, { studentId: '64-1001', templateId: TEMPLATE, academicTermId: TERM });
  mock.restoreAll();

  // The same term ID written in upper-case hex is still the same term.
  const upperCase = stubAssign();
  assert.equal((await call(assignStudent, { body: { ...assignment, academicTermId: TERM.toUpperCase() } })).status, 201);
  assert.equal(upperCase.create.mock.calls[0].arguments[0].academicTerm, TERM);
});

test('FR30 reports a second assignment in the same term as 400', async () => {
  const stubs = stubAssign();
  stubs.create.mock.mockImplementation(async () => { throw Object.assign(new Error('duplicate'), { code: 11000 }); });
  const result = await call(assignStudent, { body: assignment });
  assert.equal(result.status, 400);
  assert.match(result.body.message, /already assigned/);
});

test('FR30 reassigns only an existing assignment of that student and term', async () => {
  let stubs = stubAssign({ existing: null });
  let result = await call(reassignStudent, { body: assignment });
  assert.equal(result.status, 404);
  assert.match(result.body.message, /No existing assignment/);
  mock.restoreAll();

  stubs = stubAssign();
  result = await call(reassignStudent, { body: assignment });
  assert.equal(result.status, 200);
  assert.deepEqual(stubs.assignmentFindOne.mock.calls[0].arguments[0], { student: SID, academicTerm: TERM });
  assert.equal(stubs.data.existing.template, TEMPLATE);
  assert.equal(stubs.data.existing.save.mock.callCount(), 1);
  assert.equal(stubs.create.mock.callCount(), 0);
});

// ---------------------------------------------------------------------------------------------
// FR31-FR34: student-facing reads
// ---------------------------------------------------------------------------------------------

test('FR31-FR34 reject invalid input and missing records', async () => {
  for (const [label, handler, extraParams] of readHandlers) {
    const stubs = stubSchedule();
    for (const request of [readRequest({ ...extraParams, studentId: '   ' }), readRequest(extraParams, { query: {} }), readRequest(extraParams, { query: { termId: 'not-an-id' } })]) {
      assert.equal((await call(handler, request)).status, 400, `${label}: invalid input`);
    }
    assert.equal(stubs.studentFindOne.mock.callCount(), 0);
    mock.restoreAll();

    const cases = [
      [{ student: null }, 404, /Student not found/],
      [{ student: { ...normalStudent(), type: 'Advising' } }, 400, /normal students/],
      [{ term: null }, 404, /Academic term not found/],
      [{ assignment: null }, 404, /No schedule assigned/],
    ];
    for (const [overrides, status, message] of cases) {
      stubSchedule(overrides);
      const result = await call(handler, readRequest(extraParams));
      assert.equal(result.status, status, `${label}: ${JSON.stringify(overrides)}`);
      assert.match(result.body.message, message);
      mock.restoreAll();
    }
  }
});

test('FR31-FR34 and FR49 refuse to show a schedule built on inconsistent data', async () => {
  const handlers = [...readHandlers.map(([label, handler, extraParams]) => [label, handler, readRequest(extraParams)]),
    ['FR49 processed schedule', getMyProcessedSchedule, { user: owner, query: { termId: TERM } }]];
  for (const [label, handler, request] of handlers) {
    for (const [problem, overrides] of brokenData) {
      stubSchedule(overrides);
      const result = await call(handler, request);
      assert.equal(result.status, 500, `${label} with ${problem}`);
      assert.ok(result.body.message && result.body.hint);
      assert.equal(result.body.data, undefined);
      mock.restoreAll();
      mock.method(console, 'error', () => {});
    }
  }
});

test('FR31 returns the weekly schedule of the assigned template in day, period and course order', async () => {
  const stubs = stubSchedule();
  const result = await call(getStudentWeeklySchedule, readRequest());
  assert.equal(result.status, 200);
  assert.deepEqual(stubs.studentFindOne.mock.calls[0].arguments[0], { studentId: '64-1001' });
  assert.deepEqual(stubs.assignmentFindOne.mock.calls[0].arguments[0], { student: SID, academicTerm: TERM });
  assert.deepEqual(stubs.entriesFind.mock.calls[0].arguments[0], { template: TEMPLATE });
  assert.deepEqual(result.body.data.student, { studentId: '64-1001', fullName: 'Nour Adel' });
  assert.deepEqual(result.body.data.academicTerm, { termId: TERM, name: 'Winter 2026' });
  assert.deepEqual(result.body.data.schedule.map((item) => [item.day, item.period, item.courseCode, item.type]), [
    ['Saturday', 1, 'CSEN102', 'Lecture'], ['Saturday', 3, 'CSEN301', 'Tutorial'], ['Monday', 2, 'CSEN301', 'Lecture'],
  ]);
  assert.deepEqual(result.body.data.schedule[0], {
    courseCode: 'CSEN102', courseName: 'CSEN102 name', offeringId: oid(202), day: 'Saturday', period: 1,
    startTime: '08:30', endTime: '10:00', location: 'H1', type: 'Lecture',
  });
});

test('FR32 lists each registered course once, sorted, with the total credit hours', async () => {
  stubSchedule();
  let result = await call(getRegisteredCourses, readRequest());
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.registeredCourses, [
    { courseCode: 'CSEN102', courseName: 'CSEN102 name', creditHours: 6 },
    { courseCode: 'CSEN301', courseName: 'CSEN301 name', creditHours: 4 },
  ]);
  assert.equal(result.body.data.totalCreditHours, 10);
  mock.restoreAll();

  // Two offerings of one course count once, exactly as the processed schedule (FR49) counts them.
  const duplicated = { entries: [entry(1, 'CSEN301', 4), entry(2, 'CSEN301', 4), entry(3, 'CSEN102', 6)] };
  stubSchedule(duplicated);
  result = await call(getRegisteredCourses, readRequest());
  assert.equal(result.body.data.registeredCourses.length, 2);
  assert.equal(result.body.data.totalCreditHours, 10);
  const processed = await call(getMyProcessedSchedule, { user: owner, query: { termId: TERM } });
  assert.deepEqual(processed.body.data.registeredCourses, result.body.data.registeredCourses);
  assert.equal(processed.body.data.totalCreditHours, result.body.data.totalCreditHours);
  mock.restoreAll();

  stubSchedule({ entries: [] });
  result = await call(getRegisteredCourses, readRequest());
  assert.deepEqual([result.status, result.body.data.registeredCourses, result.body.data.totalCreditHours], [200, [], 0]);
});

test('FR33 returns the details of a registered course and 404 for one that is not registered', async () => {
  stubSchedule();
  let result = await call(getCourseDetails, readRequest({ courseCode: ' csen301 ' }));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.course, {
    code: 'CSEN301', name: 'CSEN301 name', creditHours: 4, type: 'core', major: 'CS',
    recommendedSemester: 3, offeringSeason: 'Winter', prerequisites: [],
  });
  assert.equal(result.body.data.offering.scheduleSlots.length, 2);

  result = await call(getCourseDetails, readRequest({ courseCode: 'MATH999' }));
  assert.equal(result.status, 404);
  assert.match(result.body.message, /MATH999 is not registered/);
});

test('FR34 lists only other groups of the term with exactly the same courses', async () => {
  const group = (number, name) => ({ _id: oid(300 + number), name, description: '', academicTerm: TERM });
  const candidates = [group(1, 'Group 2'), group(2, 'Group 3'), group(3, 'Group 4'), group(4, 'Group 5'), group(5, 'Group 6')];
  const stubs = stubSchedule({
    candidates,
    candidateEntries: [
      entry(11, 'CSEN102', 6, [], TERM, oid(301)), entry(12, 'CSEN301', 4, [], TERM, oid(301)), // same courses
      entry(13, 'CSEN102', 6, [], TERM, oid(302)), // fewer courses
      entry(14, 'CSEN102', 6, [], TERM, oid(303)), entry(15, 'MATH301', 4, [], TERM, oid(303)), // different course
      entry(16, 'CSEN102', 6, [], TERM, oid(304)), entry(17, 'CSEN301', 4, [], OTHER_TERM, oid(304)), // inconsistent data
      // Group 6 has no offerings at all
    ],
  });
  const result = await call(getSwapDestinationGroups, readRequest());
  assert.equal(result.status, 200);
  assert.deepEqual(stubs.templateFind.mock.calls[0].arguments[0], { academicTerm: TERM, _id: { $ne: TEMPLATE } });
  assert.deepEqual(result.body.data.currentGroup, { templateId: TEMPLATE, name: 'Group 1', courseCodes: ['CSEN102', 'CSEN301'] });
  assert.deepEqual(result.body.data.eligibleDestinationGroups, [
    { templateId: oid(301), name: 'Group 2', description: '', courseCodes: ['CSEN102', 'CSEN301'] },
  ]);
  assert.equal(result.body.data.count, 1);
});

// ---------------------------------------------------------------------------------------------
// FR49: processed schedule of the signed-in normal student
// ---------------------------------------------------------------------------------------------

test('FR49 serves only normal students and takes the student from the token', async () => {
  for (const role of ALL_ROLES.filter((name) => name !== 'NORMAL_STUDENT')) {
    const stubs = stubSchedule();
    const result = await call(getMyProcessedSchedule, { user: { id: SID, role }, query: { termId: TERM } });
    assert.equal(result.status, 403, role);
    assert.equal(stubs.studentFindById.mock.callCount(), 0);
    mock.restoreAll();
  }
  assert.equal((await call(getMyProcessedSchedule, { query: { termId: TERM } })).status, 403);

  for (const student of [null, { ...normalStudent(), type: 'Advising' }]) {
    stubSchedule({ student });
    const result = await call(getMyProcessedSchedule, { user: owner, query: { termId: TERM } });
    assert.equal(result.status, 403);
    assert.match(result.body.message, /not linked to a normal student record/);
    mock.restoreAll();
  }

  // A student ID in the request is ignored: only the verified identity selects the record.
  const stubs = stubSchedule();
  const result = await call(getMyProcessedSchedule, { user: owner, params: { studentId: '64-2002' }, query: { termId: TERM, studentId: '64-2002' } });
  assert.equal(result.status, 200);
  assert.deepEqual(stubs.studentFindById.mock.calls[0].arguments, [SID]);
  assert.equal(stubs.studentFindOne.mock.callCount(), 0);
  assert.deepEqual(stubs.assignmentFindOne.mock.calls[0].arguments[0], { student: SID, academicTerm: TERM });
});

test('FR49 rejects a missing or invalid term and reports missing records', async () => {
  for (const termQuery of [{}, { termId: '' }, { termId: 'not-an-id' }]) {
    const stubs = stubSchedule();
    assert.equal((await call(getMyProcessedSchedule, { user: owner, query: termQuery })).status, 400);
    assert.equal(stubs.studentFindById.mock.callCount(), 0);
    mock.restoreAll();
  }
  for (const [overrides, message] of [[{ term: null }, /Academic term not found/], [{ assignment: null }, /No schedule is assigned to you/]]) {
    stubSchedule(overrides);
    const result = await call(getMyProcessedSchedule, { user: owner, query: { termId: TERM } });
    assert.equal(result.status, 404);
    assert.match(result.body.message, message);
    mock.restoreAll();
  }
});

test('FR49 returns the processed schedule with courses, credits and ordered slots', async () => {
  stubSchedule();
  let result = await call(getMyProcessedSchedule, { user: owner, query: { termId: TERM } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.student, { studentId: '64-1001', fullName: 'Nour Adel', major: 'CS', semester: 3 });
  assert.deepEqual(result.body.data.academicTerm, { termId: TERM, name: 'Winter 2026' });
  assert.deepEqual(result.body.data.group, { templateId: TEMPLATE, name: 'Group 1' });
  assert.deepEqual(result.body.data.registeredCourses, [
    { courseCode: 'CSEN102', courseName: 'CSEN102 name', creditHours: 6 },
    { courseCode: 'CSEN301', courseName: 'CSEN301 name', creditHours: 4 },
  ]);
  assert.equal(result.body.data.totalCreditHours, 10);
  assert.deepEqual(result.body.data.schedule.map((item) => [item.day, item.period, item.courseCode]), [
    ['Saturday', 1, 'CSEN102'], ['Saturday', 3, 'CSEN301'], ['Monday', 2, 'CSEN301'],
  ]);
  mock.restoreAll();

  stubSchedule({ entries: [] });
  result = await call(getMyProcessedSchedule, { user: owner, query: { termId: TERM } });
  assert.deepEqual([result.status, result.body.data.registeredCourses, result.body.data.totalCreditHours, result.body.data.schedule], [200, [], 0, []]);
});
