import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { test, mock } from 'node:test';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import CourseOffering from '../models/CourseOffering.js';
import { Notification } from '../models/Notification.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { Student } from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { User } from '../models/User.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { createNotification } from '../services/notificationService.js';
import advisingStudentRoutes from '../routes/advisingStudentRoutes.js';
import { resolveMongoTestDatabase } from './helpers/mongoTestTarget.js';

const mongoTestUri = process.env.MONGO_TEST_URI;
const testRunId = randomUUID();
const serverEnvPath = fileURLToPath(new URL('../.env', import.meta.url));
const serverEnv = existsSync(serverEnvPath) ? dotenv.parse(readFileSync(serverEnvPath)) : {};
const applicationMongoUri = process.env.MONGO_URI || serverEnv.MONGO_URI;
const objectId = () => new mongoose.Types.ObjectId();

async function assertUniqueIndex(collection, expectedKeys, expectedPartialFilter) {
  const indexes = await collection.listIndexes().toArray();
  assert.ok(indexes.some((index) => {
    const keys = Object.entries(index.key || {});
    const expected = Object.entries(expectedKeys);
    return index.unique === true
      && keys.length === expected.length
      && expected.every(([field, direction], position) => keys[position]?.[0] === field && keys[position]?.[1] === direction)
      && (!expectedPartialFilter || JSON.stringify(index.partialFilterExpression) === JSON.stringify(expectedPartialFilter));
  }), `Required unique index is missing on ${collection.collectionName}; this test never creates indexes.`);
}

function requestPath() {
  return '/api/advising-students/me/slot-change-requests';
}

test('FR-119B persists assigned-advisor notices atomically and deduplicates request events', {
  skip: !mongoTestUri && 'Set MONGO_TEST_URI explicitly to opt in to the MongoDB integration test.',
}, async () => {
  const databaseName = resolveMongoTestDatabase({ testUri: mongoTestUri, applicationUri: applicationMongoUri });
  const connection = mongoose.connection;
  const advisorAId = objectId();
  const advisorBId = objectId();
  const inactiveAdvisorId = objectId();
  const studentId = objectId();
  const termId = objectId();
  const offeringId = objectId();
  const courseId = objectId();
  const scheduleId = objectId();
  const lectureSlotId = objectId();
  const tutorialSlotId = objectId();
  const labSlotId = objectId();
  const advisorFixtures = [
    { _id: advisorAId, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', fullName: `FR119B ${testRunId} Advisor A`, email: `fr119b.${testRunId}.${advisorAId}@guc.edu.eg`, passwordHash: 'test-only-password-hash' },
    { _id: advisorBId, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', fullName: `FR119B ${testRunId} Advisor B`, email: `fr119b.${testRunId}.${advisorBId}@guc.edu.eg`, passwordHash: 'test-only-password-hash' },
    { _id: inactiveAdvisorId, role: 'ADVISOR', accountStatus: 'INACTIVE', advisingStatus: 'ACTIVE', fullName: `FR119B ${testRunId} Inactive Advisor`, email: `fr119b.${testRunId}.${inactiveAdvisorId}@guc.edu.eg`, passwordHash: 'test-only-password-hash' },
  ];
  const advisorIds = advisorFixtures.map(({ _id }) => _id);
  const termFixture = {
    _id: termId,
    name: `FR119B ${testRunId} Integration Term`,
    termStart: new Date('2027-01-01T00:00:00.000Z'),
    termEnd: new Date('2027-12-31T00:00:00.000Z'),
    teachingStart: new Date('2027-02-01T00:00:00.000Z'),
    teachingEnd: new Date('2027-11-30T00:00:00.000Z'),
    advisingDeadline: new Date('2027-03-01T12:00:00.000Z'),
    swapDeadline: new Date('2027-03-02T12:00:00.000Z'),
  };
  const studentFixture = {
    _id: studentId,
    fullName: `FR119B ${testRunId} Test Student`,
    email: `fr119b.${testRunId}.${studentId}@student.guc.edu.eg`,
    passwordHash: 'test-only-password-hash',
    role: 'ADVISING_STUDENT',
    accountStatus: 'ACTIVE',
    studentId: `FR119B-${testRunId}-${studentId}`,
    type: 'Advising',
    gpa: 3.5,
    faculty: 'MET',
    major: 'CS',
    semester: 1,
    standing: 'Good Academic Standing',
    active: true,
    workflowStatus: 'Ready for Student Review',
    advisor: advisorAId,
  };
  const courseCode = `F119B-${testRunId.slice(0, 8).toUpperCase()}`;
  const slotFixtures = [
    { _id: lectureSlotId, type: 'Lecture', meetingNumber: 1, group: `FR119B-${testRunId}`, day: 'Saturday', period: 1, startTime: '08:15', endTime: '09:45', location: 'FR119B Test Room L', capacity: 30, enrolledCount: 1 },
    { _id: tutorialSlotId, type: 'Tutorial', meetingNumber: 1, group: `FR119B-${testRunId}`, day: 'Saturday', period: 2, startTime: '10:00', endTime: '11:30', location: 'FR119B Test Room T', capacity: 30, enrolledCount: 1 },
    { _id: labSlotId, type: 'Lab', meetingNumber: 1, group: `FR119B-${testRunId}`, day: 'Saturday', period: 3, startTime: '11:45', endTime: '13:15', location: 'FR119B Test Room Lab', capacity: 30, enrolledCount: 1 },
  ];
  const offeringFixture = { _id: offeringId, course: courseId, academicTerm: termId, status: 'Open', capacity: 30, scheduleSlots: slotFixtures };
  const scheduleFixture = {
    _id: scheduleId,
    student: studentId,
    academicTerm: termId,
    status: 'Ready for Student Review',
    complete: true,
    validationIssues: [],
    courses: [{
      offeringId,
      courseCode,
      courseName: `FR119B ${testRunId} Test Course`,
      slots: slotFixtures.map(({ _id, type, meetingNumber, group, day, period, startTime, endTime, location }) => ({
        slotId: _id, type, meetingNumber, group, day, period, startTime, endTime, location,
      })),
    }],
  };
  const requestIds = new Set();
  const eventIds = new Set();
  const notificationIds = new Set();
  let fixtureWritesStarted = false;
  let connected = false;
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousJwtExpiry = process.env.JWT_EXPIRES_IN;

  const captureLinkedRows = async () => {
    const requests = await AdvisingSlotChangeRequest.find({ student: studentId, schedule: scheduleId }).select('_id').lean();
    requests.forEach(({ _id }) => requestIds.add(String(_id)));
    const events = await ActivityEvent.find({ targetType: 'Student', targetId: studentId }).select('_id').lean();
    events.forEach(({ _id }) => eventIds.add(String(_id)));
    const eventObjectIds = [...eventIds].map((value) => new mongoose.Types.ObjectId(value));
    if (eventObjectIds.length) {
      const notices = await Notification.find({
        recipientModel: 'User', recipientId: { $in: advisorIds }, relatedEntityId: studentId,
        sourceEventId: { $in: eventObjectIds },
      }).select('_id').lean();
      notices.forEach(({ _id }) => notificationIds.add(String(_id)));
    }
  };

  const assertNotification = async (event, recipientId, eventType) => {
    const notice = await Notification.findOne({
      sourceEventId: event._id, recipientModel: 'User', recipientId,
    }).lean();
    assert.ok(notice, 'Expected one in-app notification for the assigned Advisor.');
    assert.equal(String(notice.recipientId), String(recipientId));
    assert.equal(notice.recipientModel, 'User');
    assert.equal(String(notice.relatedEntityId), String(studentId));
    assert.equal(String(notice.sourceEventId), String(event._id));
    assert.equal(notice.type, eventType);
    assert.doesNotMatch(notice.message, /FR119B-PRIVATE-NOTE/i);
    notificationIds.add(String(notice._id));
    return notice;
  };

  let requestServer;
  try {
    try {
      await mongoose.connect(mongoTestUri, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 8000,
        autoIndex: false,
        autoCreate: false,
      });
    } catch {
      throw new Error('MongoDB integration test connection failed; connection details are redacted.');
    }
    connected = true;
    assert.equal(connection.db.databaseName, databaseName, 'Connected database must match the explicitly configured application database.');
    const topology = await connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName || topology.msg === 'isdbgrid', 'MongoDB transactions require a replica set or mongos.');

    const requiredCollections = [
      User, Student, AcademicTerm, CourseOffering, StudentSchedule,
      AdvisingSlotChangeRequest, ActivityEvent, Notification,
    ];
    const presentCollections = new Set((await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name));
    for (const model of requiredCollections) {
      assert.ok(presentCollections.has(model.collection.collectionName), `Required collection ${model.collection.collectionName} is missing; this test does not create collections.`);
    }
    await Promise.all([
      assertUniqueIndex(User.collection, { email: 1 }),
      assertUniqueIndex(Student.collection, { email: 1 }),
      assertUniqueIndex(Student.collection, { studentId: 1 }),
      assertUniqueIndex(StudentSchedule.collection, { student: 1, academicTerm: 1 }),
      assertUniqueIndex(AdvisingSlotChangeRequest.collection, { schedule: 1, currentSlotId: 1 }, { status: 'Pending' }),
      assertUniqueIndex(Notification.collection, { sourceEventId: 1, recipientModel: 1, recipientId: 1 }, { sourceEventId: { $type: 'objectId' } }),
    ]);

    const emailValues = advisorFixtures.map(({ email }) => email);
    assert.equal(await User.countDocuments({ _id: { $in: advisorIds } }), 0, 'Generated Advisor IDs must be unused.');
    assert.equal(await User.countDocuments({ email: { $in: emailValues } }), 0, 'Generated Advisor emails must be unused.');
    assert.equal(await Student.countDocuments({ _id: studentId }), 0, 'Generated student ID must be unused.');
    assert.equal(await Student.countDocuments({ email: studentFixture.email }), 0, 'Generated student email must be unused.');
    assert.equal(await Student.countDocuments({ studentId: studentFixture.studentId }), 0, 'Generated student number must be unused.');
    assert.equal(await AcademicTerm.countDocuments({ _id: termId }), 0, 'Generated term ID must be unused.');
    assert.equal(await CourseOffering.countDocuments({ _id: offeringId }), 0, 'Generated offering ID must be unused.');
    assert.equal(await StudentSchedule.countDocuments({ _id: scheduleId }), 0, 'Generated schedule ID must be unused.');
    assert.equal(await StudentSchedule.countDocuments({ student: studentId, academicTerm: termId }), 0, 'Generated schedule identity must be unused.');
    assert.equal(await AdvisingSlotChangeRequest.countDocuments({ student: studentId }), 0, 'Generated student must have no existing slot-change requests.');
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: studentId }), 0, 'Generated student must have no existing activity events.');
    assert.equal(await Notification.countDocuments({ recipientModel: 'User', recipientId: { $in: advisorIds } }), 0, 'Generated Advisors must have no existing notifications.');
    assert.equal(await Notification.countDocuments({ relatedEntityId: studentId }), 0, 'Generated student must have no linked notifications.');
    const missingRequestId = objectId();
    assert.equal(await AdvisingSlotChangeRequest.countDocuments({ _id: missingRequestId }), 0, 'Generated missing-request ID must be unused.');

    fixtureWritesStarted = true;
    for (const advisor of advisorFixtures) await User.create(advisor);
    await Student.create(studentFixture);
    await AcademicTerm.create(termFixture);
    await CourseOffering.create(offeringFixture);
    await StudentSchedule.create(scheduleFixture);

    process.env.JWT_SECRET = randomBytes(48).toString('hex');
    process.env.JWT_EXPIRES_IN = '1h';
    const app = express();
    app.use(express.json());
    app.use('/api/advising-students', advisingStudentRoutes);
    requestServer = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const token = jwt.sign({ id: String(studentId), role: 'ADVISING_STUDENT', authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const call = async (path, method, body) => {
      const response = await fetch(`http://127.0.0.1:${requestServer.address().port}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    };
    const submit = (slotId, note = '') => call(requestPath(), 'POST', {
      termId: String(termId), courseCode, componentType: 'Lecture', currentSlotId: String(slotId), preferenceNote: note,
    });
    const withdraw = (requestId) => call(`${requestPath()}/${requestId}/withdraw`, 'POST', {});
    const eventFor = async (requestId, action) => {
      const events = await ActivityEvent.find({
        targetType: 'Student', targetId: studentId, action, 'details.requestId': new mongoose.Types.ObjectId(requestId),
      }).lean();
      assert.equal(events.length, 1, `Expected exactly one ${action} event for the generated request.`);
      eventIds.add(String(events[0]._id));
      return events[0];
    };

    const missingWithdrawal = await withdraw(String(missingRequestId));
    assert.equal(missingWithdrawal.status, 404);
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: studentId }), 0);
    assert.equal(await Notification.countDocuments({ recipientModel: 'User', recipientId: { $in: advisorIds }, relatedEntityId: studentId }), 0);

    const submitted = await submit(lectureSlotId, `FR119B-PRIVATE-NOTE-${testRunId}`);
    assert.equal(submitted.status, 201);
    const firstRequestId = submitted.body.data.request.id;
    requestIds.add(firstRequestId);
    const submitEvent = await eventFor(firstRequestId, 'SLOT_CHANGE_REQUEST_SUBMITTED');
    assert.equal(String(submitEvent.targetId), String(studentId));
    assert.equal(submitEvent.notificationStatus, 'SENT');
    await assertNotification(submitEvent, advisorAId, 'ADVISING_SLOT_CHANGE_SUBMITTED');

    const reassignment = await Student.updateOne({ _id: studentId, advisor: advisorAId }, { $set: { advisor: advisorBId } });
    assert.equal(reassignment.matchedCount, 1, 'Reassignment must target only this generated student.');
    const withdrawn = await withdraw(firstRequestId);
    assert.equal(withdrawn.status, 200);
    assert.equal(withdrawn.body.data.request.status, 'Withdrawn');
    const withdrawalEvent = await eventFor(firstRequestId, 'SLOT_CHANGE_REQUEST_WITHDRAWN');
    assert.notEqual(String(withdrawalEvent._id), String(submitEvent._id));
    await assertNotification(withdrawalEvent, advisorBId, 'ADVISING_SLOT_CHANGE_WITHDRAWN');

    const eventCountBeforeRepeatedWithdrawal = await ActivityEvent.countDocuments({ targetType: 'Student', targetId: studentId });
    const noticeCountBeforeRepeatedWithdrawal = await Notification.countDocuments({ recipientModel: 'User', recipientId: { $in: advisorIds }, relatedEntityId: studentId });
    assert.equal((await withdraw(firstRequestId)).status, 409);
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: studentId }), eventCountBeforeRepeatedWithdrawal);
    assert.equal(await Notification.countDocuments({ recipientModel: 'User', recipientId: { $in: advisorIds }, relatedEntityId: studentId }), noticeCountBeforeRepeatedWithdrawal);

    const unassigned = await Student.updateOne({ _id: studentId, advisor: advisorBId }, { $set: { advisor: null } });
    assert.equal(unassigned.matchedCount, 1);
    const noAdvisorSubmission = await submit(lectureSlotId);
    assert.equal(noAdvisorSubmission.status, 201);
    const noAdvisorRequestId = noAdvisorSubmission.body.data.request.id;
    requestIds.add(noAdvisorRequestId);
    const noAdvisorEvent = await eventFor(noAdvisorRequestId, 'SLOT_CHANGE_REQUEST_SUBMITTED');
    assert.notEqual(noAdvisorEvent.notificationStatus, 'SENT');
    assert.equal(await Notification.countDocuments({ sourceEventId: noAdvisorEvent._id }), 0);

    const inactiveAssignment = await Student.updateOne({ _id: studentId, advisor: null }, { $set: { advisor: inactiveAdvisorId } });
    assert.equal(inactiveAssignment.matchedCount, 1);
    const inactiveWithdrawal = await withdraw(noAdvisorRequestId);
    assert.equal(inactiveWithdrawal.status, 200);
    const inactiveWithdrawalEvent = await eventFor(noAdvisorRequestId, 'SLOT_CHANGE_REQUEST_WITHDRAWN');
    assert.equal(await Notification.countDocuments({ sourceEventId: inactiveWithdrawalEvent._id }), 0);

    const restoredAdvisor = await Student.updateOne({ _id: studentId, advisor: inactiveAdvisorId }, { $set: { advisor: advisorAId } });
    assert.equal(restoredAdvisor.matchedCount, 1);
    const concurrentSubmissions = await Promise.all([submit(lectureSlotId), submit(lectureSlotId)]);
    assert.deepEqual(concurrentSubmissions.map(({ status }) => status).sort(), [201, 409]);
    const concurrentCreated = concurrentSubmissions.find(({ status }) => status === 201);
    const concurrentRequestId = concurrentCreated.body.data.request.id;
    requestIds.add(concurrentRequestId);
    const concurrentSubmitEvent = await eventFor(concurrentRequestId, 'SLOT_CHANGE_REQUEST_SUBMITTED');
    await assertNotification(concurrentSubmitEvent, advisorAId, 'ADVISING_SLOT_CHANGE_SUBMITTED');
    assert.equal(await AdvisingSlotChangeRequest.countDocuments({ _id: new mongoose.Types.ObjectId(concurrentRequestId), student: studentId, schedule: scheduleId }), 1);
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: studentId, action: 'SLOT_CHANGE_REQUEST_SUBMITTED', 'details.requestId': new mongoose.Types.ObjectId(concurrentRequestId) }), 1);
    assert.equal(await Notification.countDocuments({ sourceEventId: concurrentSubmitEvent._id, recipientModel: 'User', recipientId: advisorAId }), 1);

    const concurrentWithdrawals = await Promise.all([withdraw(concurrentRequestId), withdraw(concurrentRequestId)]);
    assert.deepEqual(concurrentWithdrawals.map(({ status }) => status).sort(), [200, 409]);
    const concurrentWithdrawalEvent = await eventFor(concurrentRequestId, 'SLOT_CHANGE_REQUEST_WITHDRAWN');
    await assertNotification(concurrentWithdrawalEvent, advisorAId, 'ADVISING_SLOT_CHANGE_WITHDRAWN');
    assert.equal(await Notification.countDocuments({ sourceEventId: concurrentWithdrawalEvent._id, recipientModel: 'User', recipientId: advisorAId }), 1);

    const eventBeforeRollback = await ActivityEvent.countDocuments({ targetType: 'Student', targetId: studentId });
    const requestBeforeRollback = await AdvisingSlotChangeRequest.countDocuments({ student: studentId, schedule: scheduleId });
    const noticeBeforeRollback = await Notification.countDocuments({ recipientModel: 'User', recipientId: { $in: advisorIds }, relatedEntityId: studentId });
    mock.method(Notification, 'findOneAndUpdate', () => { throw new Error('test-only notification write failure'); });
    try {
      const failed = await submit(lectureSlotId);
      assert.equal(failed.status, 500);
    } finally {
      mock.restoreAll();
    }
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: studentId }), eventBeforeRollback);
    assert.equal(await AdvisingSlotChangeRequest.countDocuments({ student: studentId, schedule: scheduleId }), requestBeforeRollback);
    assert.equal(await Notification.countDocuments({ recipientModel: 'User', recipientId: { $in: advisorIds }, relatedEntityId: studentId }), noticeBeforeRollback);

    const [dedupProbe] = await ActivityEvent.create([{
      targetType: 'Student', targetId: studentId, action: 'FR119B_NOTIFICATION_DEDUP_PROBE',
      actorId: studentId, actorRole: 'ADVISING_STUDENT', details: { testRunId },
    }]);
    eventIds.add(String(dedupProbe._id));
    const dedupNotice = {
      recipientId: advisorBId,
      recipientModel: 'User',
      type: 'FR119B_DEDUP_PROBE',
      title: 'FR119B deduplication probe',
      message: 'Test-only event identity check.',
      relatedEntityId: studentId,
      sourceEventId: dedupProbe._id,
    };
    const duplicateNotices = await Promise.all([createNotification(dedupNotice), createNotification(dedupNotice)]);
    assert.equal(String(duplicateNotices[0]._id), String(duplicateNotices[1]._id));
    assert.equal(await Notification.countDocuments({ sourceEventId: dedupProbe._id, recipientModel: 'User', recipientId: advisorBId }), 1);

    await captureLinkedRows();
  } finally {
    if (requestServer) await new Promise((resolve) => requestServer.close(resolve));
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousJwtSecret;
    if (previousJwtExpiry === undefined) delete process.env.JWT_EXPIRES_IN; else process.env.JWT_EXPIRES_IN = previousJwtExpiry;

    try {
      if (connected && fixtureWritesStarted && connection.db?.databaseName === databaseName) {
        let captureFailed = false;
        try {
          await captureLinkedRows();
        } catch {
          // Continue with every already captured ID; the verification below
          // will report any linked records that could not be captured safely.
          captureFailed = true;
        }
        const requestObjectIds = [...requestIds].map((value) => new mongoose.Types.ObjectId(value));
        const eventObjectIds = [...eventIds].map((value) => new mongoose.Types.ObjectId(value));
        const noticeObjectIds = [...notificationIds].map((value) => new mongoose.Types.ObjectId(value));
        const cleanup = [
          ['notifications',
            () => Notification.deleteMany({ _id: { $in: noticeObjectIds }, recipientModel: 'User', recipientId: { $in: advisorIds }, relatedEntityId: studentId, sourceEventId: { $in: eventObjectIds } }),
            () => Notification.find({ _id: { $in: noticeObjectIds }, recipientId: { $in: advisorIds }, relatedEntityId: studentId }).select('_id').lean()],
          ['activityEvents',
            () => ActivityEvent.deleteMany({ _id: { $in: eventObjectIds }, targetType: 'Student', targetId: studentId }),
            () => ActivityEvent.find({ _id: { $in: eventObjectIds }, targetType: 'Student', targetId: studentId }).select('_id').lean()],
          ['advisingSlotChangeRequests',
            () => AdvisingSlotChangeRequest.deleteMany({ _id: { $in: requestObjectIds }, student: studentId, schedule: scheduleId }),
            () => AdvisingSlotChangeRequest.find({ _id: { $in: requestObjectIds }, student: studentId, schedule: scheduleId }).select('_id').lean()],
          ['studentSchedules',
            () => StudentSchedule.deleteMany({ _id: scheduleId, student: studentId, academicTerm: termId }),
            () => StudentSchedule.find({ _id: scheduleId, student: studentId, academicTerm: termId }).select('_id').lean()],
          ['courseOfferings',
            () => CourseOffering.deleteMany({ _id: offeringId, academicTerm: termId, course: courseId }),
            () => CourseOffering.find({ _id: offeringId, academicTerm: termId, course: courseId }).select('_id').lean()],
          ['students',
            () => Student.deleteMany({ _id: studentId, email: studentFixture.email, studentId: studentFixture.studentId, type: 'Advising' }),
            () => Student.find({ _id: studentId, email: studentFixture.email, studentId: studentFixture.studentId, type: 'Advising' }).select('_id').lean()],
          ['users',
            () => User.deleteMany({ $or: advisorFixtures.map(({ _id, email }) => ({ _id, email })) }),
            () => User.find({ $or: advisorFixtures.map(({ _id, email }) => ({ _id, email })) }).select('_id').lean()],
          ['academicTerms',
            () => AcademicTerm.deleteMany({ _id: termId, name: termFixture.name }),
            () => AcademicTerm.find({ _id: termId, name: termFixture.name }).select('_id').lean()],
        ];
        const deleteResults = await Promise.allSettled(cleanup.map(([, remove]) => remove()));
        const verifyResults = await Promise.allSettled(cleanup.map(([, , findLeftovers]) => findLeftovers()));
        const leftoverDetails = [];
        if (captureFailed) console.warn('FR-119B linked-row capture was incomplete; scoped cleanup and final verification were still attempted.');
        for (let index = 0; index < cleanup.length; index += 1) {
          const deletion = deleteResults[index];
          const verification = verifyResults[index];
          if (deletion.status === 'rejected') leftoverDetails.push(`${cleanup[index][0]} delete failed`);
          if (verification.status === 'rejected') leftoverDetails.push(`${cleanup[index][0]} verification failed`);
          else if (verification.value.length) leftoverDetails.push(`${cleanup[index][0]} IDs ${verification.value.map(({ _id }) => _id).join(',')}`);
        }
        const scopedChecks = await Promise.allSettled([
          ['students', () => Student.find({ _id: studentId }).select('_id').lean()],
          ['academicTerms', () => AcademicTerm.find({ _id: termId }).select('_id').lean()],
          ['courseOfferings', () => CourseOffering.find({ _id: offeringId }).select('_id').lean()],
          ['studentSchedules', () => StudentSchedule.find({ _id: scheduleId, student: studentId, academicTerm: termId }).select('_id').lean()],
          ['advisingSlotChangeRequests', () => AdvisingSlotChangeRequest.find({ student: studentId, schedule: scheduleId }).select('_id').lean()],
          ['activityEvents', () => ActivityEvent.find({ targetType: 'Student', targetId: studentId }).select('_id').lean()],
          ['notifications', () => Notification.find({ $or: [
            { recipientModel: 'User', recipientId: { $in: advisorIds } },
            { relatedEntityId: studentId },
          ] }).select('_id').lean()],
          ['users', () => User.find({ _id: { $in: advisorIds } }).select('_id').lean()],
        ].map(async ([collectionName, check]) => ({ collectionName, rows: await check() })));
        for (const result of scopedChecks) {
          if (result.status === 'rejected') leftoverDetails.push('post-cleanup scoped verification failed');
          else if (result.value.rows.length) leftoverDetails.push(`${result.value.collectionName} IDs ${result.value.rows.map(({ _id }) => _id).join(',')}`);
        }
        if (leftoverDetails.length) {
          throw new Error(`FR-119B cleanup incomplete: ${leftoverDetails.join('; ')}. Fixture IDs: users ${advisorIds.join(',')}; student ${studentId}; term ${termId}; offering ${offeringId}; schedule ${scheduleId}; requests ${[...requestIds].join(',')}; events ${[...eventIds].join(',')}; notifications ${[...notificationIds].join(',')}.`);
        }
      }
    } finally {
      if (connected || mongoose.connection.readyState !== 0) await mongoose.disconnect();
    }
  }
});
