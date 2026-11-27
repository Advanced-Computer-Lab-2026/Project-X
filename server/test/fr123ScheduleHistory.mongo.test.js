import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { test } from 'node:test';
import AcademicTerm from '../models/AcademicTerm.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import { Student } from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { getGlobalScheduleHistory, getStudentScheduleHistory } from '../controllers/advisingScheduleHistoryController.js';
import { markReadyForReview, processSchedule, reopenSchedule } from '../services/advisingWorkflow.js';
import { resolveMongoTestDatabase } from './helpers/mongoTestTarget.js';

const mongoTestUri = process.env.MONGO_TEST_URI;
const runId = randomUUID();
const envPath = fileURLToPath(new URL('../.env', import.meta.url));
const serverEnv = existsSync(envPath) ? dotenv.parse(readFileSync(envPath)) : {};
const applicationMongoUri = process.env.MONGO_URI || serverEnv.MONGO_URI;
const objectId = () => new mongoose.Types.ObjectId();
const actor = {
  id: objectId().toString(),
  fullName: `FR123 ${runId} Test Coordinator`,
  email: `fr123.${runId}@guc.edu.eg`,
  role: 'COORDINATOR',
};
const response = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

async function assertUniqueIndex(collection, expectedKeys) {
  const indexes = await collection.listIndexes().toArray();
  assert.ok(indexes.some((index) => {
    const actual = Object.entries(index.key || {});
    const expected = Object.entries(expectedKeys);
    return index.unique === true && actual.length === expected.length
      && expected.every(([field, direction], position) => actual[position]?.[0] === field && actual[position]?.[1] === direction);
  }), `Required pre-existing unique index is missing on ${collection.collectionName}; this test never creates indexes.`);
}

function currentEntries(schedule) {
  return schedule.workflowHistory.map((entry) => ({ action: entry.action, scheduleVersion: entry.scheduleVersion ?? null }));
}

function safeFailure(error, phase) {
  const assertion = error?.name === 'AssertionError' || error?.code === 'ERR_ASSERTION';
  const stack = typeof error?.stack === 'string' ? error.stack : '';
  const sourceMatch = stack.match(/fr123ScheduleHistory\.mongo\.test\.js:(\d+):\d+/);
  const source = sourceMatch ? `fr123ScheduleHistory.mongo.test.js:${sourceMatch[1]}` : 'source location unavailable';
  const operator = assertion && typeof error?.operator === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(error.operator)
    ? error.operator
    : 'unavailable';
  const code = (typeof error?.code === 'string' && /^[A-Z0-9_-]{1,40}$/.test(error.code)) || typeof error?.code === 'number'
    ? String(error.code)
    : 'unavailable';
  const description = assertion
    ? 'assertion did not hold; actual and expected values suppressed'
    : 'operation failed; error details suppressed';
  return new Error(`FR-123 MongoDB integration failed; phase=${phase}; source=${source}; operator=${operator}; code=${code}; ${description}.`);
}

test('FR-123 integration diagnostics retain assertion location and suppress assertion values', () => {
  const original = new assert.AssertionError({
    message: 'Sensitive fixture values must not be printed.',
    actual: 'PRIVATE-ACTUAL',
    expected: 'PRIVATE-EXPECTED',
    operator: 'strictEqual',
  });
  original.stack = 'AssertionError [ERR_ASSERTION]\n    at TestContext.<anonymous> (C:\\project\\server\\test\\fr123ScheduleHistory.mongo.test.js:123:7)';
  const diagnostic = safeFailure(original, 'version persistence');
  assert.match(diagnostic.message, /phase=version persistence/);
  assert.match(diagnostic.message, /source=fr123ScheduleHistory\.mongo\.test\.js:123/);
  assert.match(diagnostic.message, /operator=strictEqual/);
  assert.match(diagnostic.message, /code=ERR_ASSERTION/);
  assert.match(diagnostic.message, /actual and expected values suppressed/);
  assert.doesNotMatch(diagnostic.message, /PRIVATE-ACTUAL|PRIVATE-EXPECTED|Sensitive fixture values/);
});

test('FR-123 persists versioned schedule history transactionally and safely', {
  skip: !mongoTestUri && 'Set MONGO_TEST_URI explicitly to opt in to the MongoDB integration test.',
}, async () => {
  const databaseName = resolveMongoTestDatabase({ testUri: mongoTestUri, applicationUri: applicationMongoUri });
  const termId = objectId();
  const courseId = objectId();
  const offeringId = objectId();
  const studentIds = [objectId(), objectId()];
  const scheduleIds = [objectId(), objectId()];
  const studentNumbers = [`FR123-${runId}-A`, `FR123-${runId}-LEGACY`];
  const studentEmails = studentIds.map((id) => `fr123.${runId}.${id}@student.guc.edu.eg`);
  const termName = `FR123 ${runId} Integration Term`;
  const courseCode = `FR123${runId.replaceAll('-', '').slice(0, 12).toUpperCase()}`;
  const lectureSlotId = objectId();
  const termFixture = {
    _id: termId, name: termName,
    termStart: new Date('2027-01-01T00:00:00.000Z'), termEnd: new Date('2027-12-31T00:00:00.000Z'),
    teachingStart: new Date('2027-02-01T00:00:00.000Z'), teachingEnd: new Date('2027-11-30T00:00:00.000Z'),
    advisingDeadline: new Date('2027-03-01T12:00:00.000Z'), swapDeadline: new Date('2027-03-02T12:00:00.000Z'),
  };
  const studentFixtures = studentIds.map((id, index) => ({
    _id: id, fullName: `FR123 ${runId} Student ${index + 1}`, email: studentEmails[index],
    passwordHash: 'fr123-test-only-hash', role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE',
    studentId: studentNumbers[index], type: 'Advising', gpa: 3, faculty: 'MET', major: 'CS',
    semester: 1, standing: 'Good Academic Standing', active: true, workflowStatus: 'Draft',
  }));
  const slot = {
    _id: lectureSlotId, type: 'Lecture', meetingNumber: 1, group: `FR123-${runId}`,
    day: 'Sunday', period: 1, startTime: '08:30', endTime: '10:00', location: `FR123-${runId}-Room`,
  };
  const scheduleCourses = [{ offeringId, courseCode, courseName: `FR123 ${runId} Course`, creditHours: 1, slots: [{
    slotId: lectureSlotId, type: 'Lecture', meetingNumber: 1, group: slot.group,
    day: slot.day, period: slot.period, startTime: slot.startTime, endTime: slot.endTime, location: slot.location,
  }] }];
  const scheduleFixtures = studentIds.map((student, index) => ({
    _id: scheduleIds[index], student, academicTerm: termId, status: 'Draft', complete: false,
    validationIssues: [], courses: scheduleCourses,
  }));
  // A legacy document from a previously processed and reopened schedule. Its
  // workflow entries intentionally omit scheduleVersion to exercise migration-free derivation.
  const legacyAt = new Date('2025-12-01T10:00:00.000Z');
  const legacyHistory = [
    { _id: objectId(), action: 'Processed', at: legacyAt, byName: 'Legacy Staff', byEmail: 'legacy@guc.edu.eg', byRole: 'COORDINATOR' },
    { _id: objectId(), action: 'Reopened', reason: 'Legacy reopen reason', at: new Date(legacyAt.getTime() + 1000), byName: 'Legacy Staff', byEmail: 'legacy@guc.edu.eg', byRole: 'COORDINATOR' },
  ];
  const createdIds = { students: studentIds.map(String), schedules: scheduleIds.map(String), term: String(termId), course: String(courseId), offering: String(offeringId) };
  let connected = false;
  let fixtureWritesStarted = false;
  let phase = 'database connection and deployment preflight';
  const cleanupSummary = [];

  try {
    try {
      await mongoose.connect(mongoTestUri, { dbName: databaseName, serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false });
    } catch {
      throw new Error('FR-123 MongoDB test connection failed; connection details are suppressed.');
    }
    connected = true;
    assert.equal(mongoose.connection.db.databaseName, databaseName, 'Connected database must equal the explicitly validated test target.');
    const topology = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName || topology.msg === 'isdbgrid', 'MongoDB transactions require a replica set or mongos.');

    const models = [Student, StudentSchedule, AcademicTerm, Course, CourseOffering];
    phase = 'collection and unique-index preflight';
    const present = new Set((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name));
    for (const model of models) assert.ok(present.has(model.collection.collectionName), `Required collection ${model.collection.collectionName} is missing; this test does not create collections.`);
    await Promise.all([
      assertUniqueIndex(Student.collection, { email: 1 }),
      assertUniqueIndex(Student.collection, { studentId: 1 }),
      assertUniqueIndex(StudentSchedule.collection, { student: 1, academicTerm: 1 }),
      assertUniqueIndex(Course.collection, { code: 1 }),
      assertUniqueIndex(CourseOffering.collection, { course: 1, academicTerm: 1 }),
    ]);

    phase = 'generated fixture identity collision preflight';
    assert.equal(await Student.countDocuments({ $or: studentIds.map((_id, index) => ({
      $or: [{ _id: studentIds[index] }, { email: studentEmails[index] }, { studentId: studentNumbers[index] }],
    })) }), 0, 'Generated student identities must be unused.');
    assert.equal(await StudentSchedule.countDocuments({ _id: { $in: scheduleIds } }), 0, 'Generated schedule IDs must be unused.');
    assert.equal(await AcademicTerm.countDocuments({ _id: termId }), 0, 'Generated term ID must be unused.');
    assert.equal(await AcademicTerm.countDocuments({ name: termName }), 0, 'Generated term name must be unused.');
    assert.equal(await Course.countDocuments({ $or: [{ _id: courseId }, { code: courseCode }] }), 0, 'Generated course identity must be unused.');
    assert.equal(await CourseOffering.countDocuments({ _id: offeringId }), 0, 'Generated offering ID must be unused.');

    phase = 'creating uniquely tagged fixtures';
    fixtureWritesStarted = true;
    await AcademicTerm.create(termFixture);
    await Student.create(studentFixtures);
    await Course.create({
      _id: courseId, code: courseCode, name: `FR123 ${runId} Course`, creditHours: 1,
      type: 'core', major: 'CS', recommendedSemester: 1, offeringSeason: 'Winter', prerequisites: [],
      curriculumPlacements: [{ semester: 1, scope: 'CS', worksheetRow: 1 }],
    });
    await CourseOffering.create({
      _id: offeringId, course: courseId, academicTerm: termId, status: 'Open', capacity: 30, enrolledCount: 1,
      eligibleMajors: ['CS'], eligibleSemesters: [1], scheduleSlots: [slot],
    });
    await StudentSchedule.create(scheduleFixtures);
    // Preserve raw legacy fields without Mongoose applying subdocument defaults.
    await StudentSchedule.collection.updateOne(
      { _id: scheduleIds[1], student: studentIds[1], academicTerm: termId },
      { $set: { workflowHistory: legacyHistory } },
    );

    const findSchedule = (id) => StudentSchedule.findById(id).lean();
    const mainScheduleId = scheduleIds[0];
    const mainStudentId = studentIds[0];
    phase = 'preparing ready schedule for rollback scenario';
    await markReadyForReview(mainScheduleId, actor);

    const originalUpdateOne = Student.updateOne;
    Student.updateOne = async function (...args) {
      await originalUpdateOne.apply(this, args);
      throw new Error('Injected FR-123 transaction failure after writes.');
    };
    try {
      phase = 'transaction rollback after schedule and student writes';
      await assert.rejects(processSchedule(mainScheduleId, actor), /Injected FR-123 transaction failure/);
    } finally {
      Student.updateOne = originalUpdateOne;
    }
    phase = 'verifying transaction rollback persistence';
    let persisted = await findSchedule(mainScheduleId);
    assert.equal(persisted.status, 'Ready for Student Review');
    assert.equal(persisted.scheduleVersion, undefined);
    assert.deepEqual(persisted.workflowHistory.map((entry) => entry.action), ['Ready for Student Review']);
    assert.equal((await Student.findById(mainStudentId).lean()).workflowStatus, 'Ready for Student Review');

    phase = 'process → reopen → process version sequence';
    await processSchedule(mainScheduleId, actor);
    await reopenSchedule(mainScheduleId, actor, 'FR123 integration reopen');
    await markReadyForReview(mainScheduleId, actor);
    await processSchedule(mainScheduleId, actor);
    persisted = await findSchedule(mainScheduleId);
    assert.equal(persisted.scheduleVersion, 2);
    assert.deepEqual(currentEntries(persisted), [
      { action: 'Ready for Student Review', scheduleVersion: 1 },
      { action: 'Processed', scheduleVersion: 1 },
      { action: 'Reopened', scheduleVersion: 1 },
      { action: 'Ready for Student Review', scheduleVersion: 2 },
      { action: 'Processed', scheduleVersion: 2 },
    ]);

    phase = 'concurrent processing and committed version sequence';
    await reopenSchedule(mainScheduleId, actor, 'FR123 concurrency setup');
    await markReadyForReview(mainScheduleId, actor);
    const concurrent = await Promise.allSettled([
      processSchedule(mainScheduleId, actor),
      processSchedule(mainScheduleId, actor),
    ]);
    assert.equal(concurrent.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(concurrent.filter((result) => result.status === 'rejected').length, 1);
    persisted = await findSchedule(mainScheduleId);
    const committedProcesses = persisted.workflowHistory.filter((entry) => entry.action === 'Processed');
    assert.equal(persisted.scheduleVersion, 3);
    assert.deepEqual(committedProcesses.map((entry) => entry.scheduleVersion), [1, 2, 3]);

    phase = 'legacy history derivation and preservation';
    const legacyId = scheduleIds[1];
    await StudentSchedule.collection.updateOne(
      { _id: legacyId, student: studentIds[1], academicTerm: termId },
      { $set: { status: 'Draft', complete: false, workflowHistory: legacyHistory } },
    );
    await markReadyForReview(legacyId, actor);
    await processSchedule(legacyId, actor);
    const legacyPersisted = await findSchedule(legacyId);
    assert.equal(legacyPersisted.scheduleVersion, 2);
    assert.equal(Object.hasOwn(legacyPersisted.workflowHistory[0], 'scheduleVersion'), false);
    assert.equal(Object.hasOwn(legacyPersisted.workflowHistory[1], 'scheduleVersion'), false);
    assert.deepEqual(legacyPersisted.workflowHistory.slice(0, 2).map((entry) => entry.action), ['Processed', 'Reopened']);

    phase = 'selected-student history endpoint fields';
    const selectedResponse = response();
    await getStudentScheduleHistory({ params: { studentId: String(mainStudentId) }, query: {} }, selectedResponse, (error) => { throw error; });
    assert.equal(selectedResponse.statusCode, 200);
    assert.ok(selectedResponse.body.entries.some((entry) => entry.action === 'Processed' && entry.scheduleVersion === 3));
    assert.ok(selectedResponse.body.entries.some((entry) => entry.action === 'Reopened' && entry.reason === 'FR123 concurrency setup'));
    const requiredFields = ['studentId', 'action', 'scheduleVersion', 'staffFullName', 'staffEmail', 'staffRole', 'at', 'reason'];
    for (const field of requiredFields) assert.ok(Object.hasOwn(selectedResponse.body.entries[0], field), `Missing history response field ${field}.`);

    phase = 'selected-student legacy history endpoint';
    const legacyResponse = response();
    await getStudentScheduleHistory({ params: { studentId: String(studentIds[1]) }, query: {} }, legacyResponse, (error) => { throw error; });
    assert.equal(legacyResponse.body.entries.find((entry) => entry.action === 'Reopened').scheduleVersion, 1);
    assert.equal(legacyResponse.body.entries.find((entry) => entry.action === 'Processed').scheduleVersion, 2);

    phase = 'global history endpoint fields and pagination';
    const globalResponse = response();
    await getGlobalScheduleHistory({ query: { page: '1', pageSize: '100' } }, globalResponse, (error) => { throw error; });
    assert.ok(globalResponse.body.entries.some((entry) => entry.studentId === studentNumbers[0] && entry.scheduleVersion === 3));
    assert.ok(globalResponse.body.entries.some((entry) => entry.studentId === studentNumbers[1] && entry.scheduleVersion === 2));
    assert.ok(globalResponse.body.entries.every((entry) => requiredFields.every((field) => Object.hasOwn(entry, field))));
  } catch (error) {
    throw safeFailure(error, phase);
  } finally {
    try {
      if (connected && fixtureWritesStarted && mongoose.connection.db?.databaseName === databaseName) {
        const cleanup = [
          ['studentSchedules', () => StudentSchedule.deleteMany({ _id: { $in: scheduleIds }, student: { $in: studentIds }, academicTerm: termId, 'courses.courseCode': courseCode }),
            () => StudentSchedule.countDocuments({ _id: { $in: scheduleIds } })],
          ['courseOfferings', () => CourseOffering.deleteMany({ _id: offeringId, course: courseId, academicTerm: termId }),
            () => CourseOffering.countDocuments({ _id: offeringId })],
          ['courses', () => Course.deleteMany({ _id: courseId, code: courseCode }),
            () => Course.countDocuments({ _id: courseId })],
          ['students', () => Student.deleteMany({ $or: studentFixtures.map(({ _id, email, studentId }) => ({ _id, email, studentId, type: 'Advising' })) }),
            () => Student.countDocuments({ _id: { $in: studentIds } })],
          ['academicTerms', () => AcademicTerm.deleteMany({ _id: termId, name: termName }),
            () => AcademicTerm.countDocuments({ _id: termId })],
        ];
        const removed = await Promise.allSettled(cleanup.map(([, remove]) => remove()));
        const remaining = await Promise.allSettled(cleanup.map(([, , count]) => count()));
        const failed = cleanup.flatMap(([name], index) => removed[index].status === 'rejected'
          || remaining[index].status === 'rejected' || remaining[index].value !== 0 ? [name] : []);
        cleanup.forEach(([name], index) => cleanupSummary.push(`${name}: ${remaining[index].status === 'fulfilled' ? remaining[index].value : 'verification failed'}`));
        if (failed.length) throw new Error(`FR-123 cleanup incomplete for ${failed.join(', ')}; generated IDs are ${JSON.stringify(createdIds)}.`);
        console.log(`FR-123 cleanup verified: ${cleanupSummary.join(', ')}.`);
      }
    } finally {
      if (connected) await mongoose.disconnect();
    }
  }
});
