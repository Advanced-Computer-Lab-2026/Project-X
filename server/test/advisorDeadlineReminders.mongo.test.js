import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { test } from 'node:test';
import AcademicTerm from '../models/AcademicTerm.js';
import { AdvisorDeadlineReminder } from '../models/AdvisorDeadlineReminder.js';
import { Notification } from '../models/Notification.js';
import { Student } from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { User } from '../models/User.js';
import { createAdvisorDeadlineReminderRunner } from '../services/advisorDeadlineReminderService.js';
import { resolveMongoTestDatabase } from './helpers/mongoTestTarget.js';
import { createScopedReminderModel } from './helpers/scopedReminderModel.js';

const mongoTestUri = process.env.MONGO_TEST_URI;
const testRunId = randomUUID();
const serverEnvPath = fileURLToPath(new URL('../.env', import.meta.url));
const serverEnv = existsSync(serverEnvPath) ? dotenv.parse(readFileSync(serverEnvPath)) : {};
const applicationMongoUri = process.env.MONGO_URI || serverEnv.MONGO_URI;
const id = () => new mongoose.Types.ObjectId();

async function assertUniqueIndex(collection, keys, partialFilterExpression) {
  const indexes = await collection.listIndexes().toArray();
  assert.ok(indexes.some((index) => {
    const indexKeys = Object.entries(index.key || {});
    const expectedKeys = Object.entries(keys);
    return index.unique === true
      && indexKeys.length === expectedKeys.length
      && expectedKeys.every(([field, direction], position) => indexKeys[position]?.[0] === field && indexKeys[position]?.[1] === direction)
      && (!partialFilterExpression || JSON.stringify(index.partialFilterExpression) === JSON.stringify(partialFilterExpression));
  }), 'Required unique index is missing on ' + collection.collectionName + '; test refuses to create indexes in the application database.');
}

function scopedFilter(filter, scope) {
  return { $and: [filter || {}, scope] };
}

test('MongoDB reminder runner deduplicates concurrent in-app and email delivery in isolated test records', {
  skip: !mongoTestUri && 'Set MONGO_TEST_URI explicitly to opt in to the MongoDB integration test.',
}, async () => {
  const databaseName = resolveMongoTestDatabase({ testUri: mongoTestUri, applicationUri: applicationMongoUri });
  const termId = id();
  const advisorId = id();
  const coordinatorId = id();
  const studentId = id();
  const scheduleId = id();
  const userFixtures = [
    { _id: advisorId, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', fullName: 'FR121 ' + testRunId + ' Test Advisor', email: 'fr121.' + testRunId + '.' + advisorId + '@guc.edu.eg', passwordHash: 'test-only-password-hash' },
    { _id: coordinatorId, role: 'COORDINATOR', accountStatus: 'ACTIVE', fullName: 'FR121 ' + testRunId + ' Test Coordinator', email: 'fr121.' + testRunId + '.' + coordinatorId + '@guc.edu.eg', passwordHash: 'test-only-password-hash' },
  ];
  const studentFixture = {
    _id: studentId,
    fullName: 'FR121 ' + testRunId + ' Test Student',
    email: 'fr121.' + testRunId + '.' + studentId + '@student.guc.edu.eg',
    passwordHash: 'test-only-password-hash',
    role: 'ADVISING_STUDENT',
    accountStatus: 'ACTIVE',
    studentId: 'FR121-' + testRunId + '-' + studentId,
    type: 'Advising',
    gpa: 3.5,
    faculty: 'MET',
    major: 'CS',
    semester: 1,
    standing: 'Good Academic Standing',
    active: true,
    workflowStatus: 'Draft',
    advisor: advisorId,
  };
  const termFixture = {
    _id: termId,
    name: 'FR121 ' + testRunId + ' Integration Term',
    termStart: new Date('2026-01-01T00:00:00.000Z'),
    termEnd: new Date('2026-12-31T00:00:00.000Z'),
    teachingStart: new Date('2026-02-01T00:00:00.000Z'),
    teachingEnd: new Date('2026-11-30T00:00:00.000Z'),
    advisingDeadline: new Date('2026-01-15T12:00:00.000Z'),
    swapDeadline: new Date('2026-01-20T12:00:00.000Z'),
  };
  const userIds = userFixtures.map(({ _id }) => _id);
  let connected = false;
  let AcademicTermModel;
  let StudentModel;
  let StudentScheduleModel;
  let UserModel;
  let ReminderModel;
  let NoticeModel;
  try {
    try {
      await mongoose.connect(mongoTestUri, { dbName: databaseName, serverSelectionTimeoutMS: 8000, autoIndex: false, autoCreate: false });
    } catch {
      throw new Error('MongoDB integration test connection failed; connection details are redacted.');
    }
    connected = true;
    assert.equal(mongoose.connection.db.databaseName, databaseName, 'Connected database must match MONGO_URI application database.');
    const topology = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName || topology.msg === 'isdbgrid', 'MONGO_TEST_URI must point to a replica set or mongos.');

    AcademicTermModel = AcademicTerm;
    StudentModel = Student;
    StudentScheduleModel = StudentSchedule;
    UserModel = User;
    ReminderModel = AdvisorDeadlineReminder;
    NoticeModel = Notification;
    await Promise.all([
      assertUniqueIndex(Student.collection, { email: 1 }),
      assertUniqueIndex(Student.collection, { studentId: 1 }),
      assertUniqueIndex(User.collection, { email: 1 }),
      assertUniqueIndex(StudentSchedule.collection, { student: 1, academicTerm: 1 }),
      assertUniqueIndex(AdvisorDeadlineReminder.collection, { academicTerm: 1, recipientId: 1 }),
      assertUniqueIndex(Notification.collection, { sourceEventId: 1, recipientModel: 1, recipientId: 1 }, { sourceEventId: { $type: 'objectId' } }),
    ]);

    const emailValues = userFixtures.map(({ email }) => email);
    assert.equal(await UserModel.countDocuments({ _id: { $in: userIds } }), 0, 'Generated test user IDs must be unused.');
    assert.equal(await UserModel.countDocuments({ email: { $in: emailValues } }), 0, 'Generated test user emails must be unused.');
    assert.equal(await StudentModel.countDocuments({ _id: studentId }), 0, 'Generated test student ID must be unused.');
    assert.equal(await StudentModel.countDocuments({ $or: [{ email: studentFixture.email }, { studentId: studentFixture.studentId }] }), 0, 'Generated test student identity values must be unused.');
    assert.equal(await AcademicTermModel.countDocuments({ _id: termId }), 0, 'Generated test term ID must be unused.');
    assert.equal(await StudentScheduleModel.countDocuments({ student: studentId, academicTerm: termId }), 0, 'Test schedule identity must be unused.');
    assert.equal(await ReminderModel.countDocuments({ academicTerm: termId }), 0, 'Generated test term must have no existing reminders.');
    assert.equal(await NoticeModel.countDocuments({ recipientModel: 'User', recipientId: { $in: userIds } }), 0, 'Generated test recipients must have no existing notifications.');
    await UserModel.create(userFixtures);
    await StudentModel.create(studentFixture);
    await AcademicTermModel.create(termFixture);
    await StudentScheduleModel.create({ _id: scheduleId, student: studentId, academicTerm: termId, status: 'Draft' });

    const scopedReminderModel = createScopedReminderModel({ ReminderModel, termId, userIds });
    const scopedUserModel = {
      find: (filter) => UserModel.find(scopedFilter(filter, { _id: { $in: userIds } })),
      findOne: (filter) => UserModel.findOne(scopedFilter(filter, { _id: { $in: userIds } })),
    };
    const scopedScheduleModel = {
      find: (filter) => StudentScheduleModel.find(scopedFilter(filter, { academicTerm: termId, student: studentId })),
    };
    const scopedTermModel = {
      find: (filter) => AcademicTermModel.find(scopedFilter(filter, { _id: termId })),
      findById: (requestedId) => AcademicTermModel.findById(String(requestedId) === String(termId) ? termId : new mongoose.Types.ObjectId()),
    };

    const createNotice = async (values) => {
      assert.ok(userIds.some((userId) => String(userId) === String(values.recipientId)), 'Notifications may target only this test run\'s users.');
      assert.equal(String(values.relatedEntityId), String(termId), 'Notifications may reference only this test run\'s term.');
      assert.equal(values.type, 'ADVISING_DEADLINE_REMINDER');
      const reminder = await scopedReminderModel.findOne({ _id: values.sourceEventId, recipientId: values.recipientId }).lean();
      assert.ok(reminder, 'Notifications must be backed by this test run\'s reminder.');
      const identity = { sourceEventId: values.sourceEventId, recipientModel: values.recipientModel, recipientId: values.recipientId };
      try {
        return await NoticeModel.findOneAndUpdate(identity, { $setOnInsert: values }, { upsert: true, new: true, runValidators: true }).exec();
      } catch (error) {
        if (error.code !== 11000) throw error;
        const existing = await NoticeModel.findOne(identity).exec();
        if (existing) return existing;
        throw error;
      }
    };
    const emailAttempts = [];
    const sendEmail = async ({ to }) => {
      emailAttempts.push(to);
      return { accepted: true };
    };
    const config = { leadDays: 7, timeZone: 'Africa/Cairo' };
    const makeRunner = () => createAdvisorDeadlineReminderRunner({
      AcademicTermModel: scopedTermModel,
      StudentScheduleModel: scopedScheduleModel,
      UserModel: scopedUserModel,
      ReminderModel: scopedReminderModel,
      NoticeModel,
      createNotice, sendEmail, config, logger: { info() {} },
    });

    await Promise.all([
      makeRunner()({ now: new Date('2026-01-08T08:00:00.000Z') }),
      makeRunner()({ now: new Date('2026-01-08T08:00:00.000Z') }),
    ]);

    assert.equal(await ReminderModel.countDocuments({ academicTerm: termId, recipientId: { $in: userIds } }), 2);
    assert.equal(await NoticeModel.countDocuments({ recipientModel: 'User', recipientId: { $in: userIds } }), 2);
    const reminders = await ReminderModel.find({ academicTerm: termId, recipientId: { $in: userIds } }).lean();
    const recipientIds = reminders.map((reminder) => String(reminder.recipientId));
    assert.equal(new Set(recipientIds).size, 2);
    assert.equal(emailAttempts.length, 2);
    assert.equal(new Set(emailAttempts).size, 2);
    for (const recipientId of recipientIds) {
      assert.equal(await NoticeModel.countDocuments({ recipientId, recipientModel: 'User', relatedEntityId: termId }), 1);
    }
    assert.ok(reminders.every((reminder) => reminder.inApp.status === 'SENT' && reminder.email.status === 'SENT'));
  } finally {
    try {
      if (connected && mongoose.connection.db?.databaseName === databaseName && ReminderModel && StudentScheduleModel && StudentModel && UserModel && AcademicTermModel && NoticeModel) {
        const cleanupTargets = [
          ['notifications', () => NoticeModel.deleteMany({ recipientModel: 'User', recipientId: { $in: userIds }, relatedEntityId: termId, type: 'ADVISING_DEADLINE_REMINDER' }),
            () => NoticeModel.countDocuments({ recipientModel: 'User', recipientId: { $in: userIds }, relatedEntityId: termId, type: 'ADVISING_DEADLINE_REMINDER' })],
          ['advisorDeadlineReminders', () => ReminderModel.deleteMany({ academicTerm: termId, recipientId: { $in: userIds } }),
            () => ReminderModel.countDocuments({ academicTerm: termId, recipientId: { $in: userIds } })],
          ['studentSchedules', () => StudentScheduleModel.deleteMany({ _id: scheduleId, student: studentId, academicTerm: termId }),
            () => StudentScheduleModel.countDocuments({ _id: scheduleId, student: studentId, academicTerm: termId })],
          ['students', () => StudentModel.deleteMany({ _id: studentId, email: studentFixture.email, studentId: studentFixture.studentId, type: 'Advising', advisor: advisorId }),
            () => StudentModel.countDocuments({ _id: studentId, email: studentFixture.email, studentId: studentFixture.studentId, type: 'Advising', advisor: advisorId })],
          ['users', () => UserModel.deleteMany({ $or: userFixtures.map(({ _id, email }) => ({ _id, email })) }),
            () => UserModel.countDocuments({ $or: userFixtures.map(({ _id, email }) => ({ _id, email })) })],
          ['academicTerms', () => AcademicTermModel.deleteMany({ _id: termId, name: termFixture.name }),
            () => AcademicTermModel.countDocuments({ _id: termId, name: termFixture.name })],
        ];
        const deletionResults = await Promise.allSettled(cleanupTargets.map(([, remove]) => remove()));
        const verificationResults = await Promise.allSettled(cleanupTargets.map(([, , count]) => count()));
        const affected = new Set();
        deletionResults.forEach((result, index) => { if (result.status === 'rejected') affected.add(cleanupTargets[index][0]); });
        verificationResults.forEach((result, index) => {
          if (result.status === 'rejected' || result.value !== 0) affected.add(cleanupTargets[index][0]);
        });
        if (affected.size) {
          throw new Error(`FR-121 cleanup incomplete for ${[...affected].join(', ')}; generated user IDs ${userIds.join(', ')}; generated student ID ${studentId}; generated schedule ID ${scheduleId}; generated term ID ${termId}.`);
        }
      }
    } finally {
      if (connected) await mongoose.disconnect();
    }
  }
});
