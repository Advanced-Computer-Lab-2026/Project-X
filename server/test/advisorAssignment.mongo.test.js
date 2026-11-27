import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { test } from 'node:test';
import { Student } from '../models/Student.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { assignAdvisingStudent, AdvisorAssignmentError } from '../services/advisorAssignment.js';

const mongoTestUri = process.env.MONGO_TEST_URI;
const TEST_DATABASE_PREFIX = 'px119a_';
const id = () => new mongoose.Types.ObjectId();
const studentFixture = (studentId, fullName) => ({
  _id: studentId,
  fullName,
  email: `fr119a.student.${studentId}@student.guc.edu.eg`,
  passwordHash: 'test-only-password-hash',
  role: 'ADVISING_STUDENT',
  accountStatus: 'ACTIVE',
  studentId: `FR119A-${studentId}`,
  type: 'Advising',
  gpa: 3.5,
  faculty: 'MET',
  major: 'CS',
  semester: 1,
  standing: 'Good Academic Standing',
  active: true,
  workflowStatus: 'Not Started',
});

test('MongoDB replica-set transactions serialize assignment requests and preserve idempotency', {
  skip: !mongoTestUri && 'Set MONGO_TEST_URI to a dedicated disposable MongoDB replica-set test deployment.',
}, async () => {
  const databaseName = `${TEST_DATABASE_PREFIX}${randomUUID().replaceAll('-', '').slice(0, 24)}`;
  assert.ok(Buffer.byteLength(databaseName, 'utf8') <= 38, 'Generated test database name must be at most 38 bytes.');
  await mongoose.connect(mongoTestUri, { dbName: databaseName, serverSelectionTimeoutMS: 8000 });
  const database = mongoose.connection.useDb(databaseName);
  try {
    const topology = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName || topology.msg === 'isdbgrid', 'MONGO_TEST_URI must point to a replica set or mongos.');

    const StudentModel = database.model('Student', Student.schema, Student.collection.name);
    const UserModel = database.model('User', User.schema, User.collection.name);
    const EventModel = database.model('ActivityEvent', ActivityEvent.schema, ActivityEvent.collection.name);
    const NoticeModel = database.model('InAppNotification', Notification.schema, Notification.collection.name);
    await Promise.all([StudentModel.createIndexes(), UserModel.createIndexes(), EventModel.createIndexes(), NoticeModel.createIndexes()]);

    const coordinatorId = id();
    const advisorA = id();
    const advisorB = id();
    const studentId = id();
    await UserModel.create([
      { _id: advisorA, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', fullName: 'Advisor A', email: `fr119a.advisor.${advisorA}@guc.edu.eg`, passwordHash: 'test-only-password-hash' },
      { _id: advisorB, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', fullName: 'Advisor B', email: `fr119a.advisor.${advisorB}@guc.edu.eg`, passwordHash: 'test-only-password-hash' },
    ]);
    await StudentModel.create(studentFixture(studentId, 'Test Student'));
    const createNotice = (values, { session } = {}) => NoticeModel.findOneAndUpdate(
      { sourceEventId: values.sourceEventId, recipientModel: values.recipientModel, recipientId: values.recipientId },
      { $setOnInsert: values }, { upsert: true, new: true, session, runValidators: true },
    ).exec();
    const assign = (advisorId, expectedAdvisorId, idempotencyKey) => assignAdvisingStudent({
      studentId, advisorId, expectedAdvisorId, idempotencyKey, actorId: coordinatorId, actorRole: 'COORDINATOR',
    }, { StudentModel, UserModel, EventModel, createNotice });

    const identical = await Promise.all([
      assign(advisorA, null, 'same-request'),
      assign(advisorA, null, 'same-request'),
    ]);
    assert.equal(identical.length, 2);
    assert.equal(await EventModel.countDocuments({ targetId: studentId }), 1);
    assert.equal(await NoticeModel.countDocuments({ recipientId: advisorA }), 1);
    const initialEvent = await EventModel.findOne({ targetId: studentId }).lean();
    const secondRecipientNotice = {
      sourceEventId: initialEvent._id, recipientId: coordinatorId, recipientModel: 'User',
      type: 'TEST_MULTI_RECIPIENT', title: 'Event notice', message: 'One event, another recipient.', relatedEntityId: studentId,
    };
    await createNotice(secondRecipientNotice);
    await createNotice(secondRecipientNotice);
    assert.equal(await NoticeModel.countDocuments({ sourceEventId: initialEvent._id }), 2);

    await assign(advisorB, advisorA, 'to-b');
    await assert.rejects(assign(advisorA, null, 'same-request'), (error) => error instanceof AdvisorAssignmentError && error.code === 'ASSIGNMENT_REQUEST_SUPERSEDED');
    await assign(advisorA, advisorB, 'new-to-a');
    assert.equal(String((await StudentModel.findById(studentId).lean()).advisor), String(advisorA));
    assert.equal(await EventModel.countDocuments({ targetId: studentId }), 3);
    assert.equal(await NoticeModel.countDocuments({ relatedEntityId: studentId }), 4);

    const conflictingStudentId = id();
    await StudentModel.create(studentFixture(conflictingStudentId, 'Conflict Student'));
    const conflict = (advisorId, key) => assignAdvisingStudent({
      studentId: conflictingStudentId, advisorId, expectedAdvisorId: null,
      idempotencyKey: key, actorId: coordinatorId, actorRole: 'COORDINATOR',
    }, { StudentModel, UserModel, EventModel, createNotice });
    const outcomes = await Promise.allSettled([conflict(advisorA, 'conflict-a'), conflict(advisorB, 'conflict-b')]);
    assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter((outcome) => outcome.status === 'rejected' && outcome.reason.code === 'ASSIGNMENT_CHANGED').length, 1);
    assert.equal(await EventModel.countDocuments({ targetId: conflictingStudentId }), 1);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
