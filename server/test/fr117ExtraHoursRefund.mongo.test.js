import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock, test } from 'node:test';
import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';
import Student from '../models/Student.js';
import Wallet from '../models/Wallet.js';
import WalletTransaction from '../models/WalletTransaction.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';
import { reverseFinancialRecord } from '../services/extraHoursFinancialService.js';
import { resolveFr117RefundTestDatabase } from './helpers/isolatedMongoTestTarget.js';

const enabled = Boolean(process.env.MONGO_TEST_URI);
const idKey = (key) => Object.entries(key).map(([field, direction]) => `${field}:${direction}`).join('|');
const requiredCollections = [
  'students', 'academicterms', 'extrahoursrequests', 'extrahourssettlements',
  'wallets', 'wallettransactions', 'activityevents', 'notifications',
];
const requiredUniqueIndexes = [
  ['students', { email: 1 }],
  ['students', { studentId: 1 }],
  ['extrahourssettlements', { reference: 1 }],
  ['extrahourssettlements', { activeKey: 1 }],
  ['extrahourssettlements', { request: 1, attempt: 1 }],
  ['wallets', { student: 1 }],
  ['wallettransactions', { student: 1, sourceEventId: 1 }],
  ['activityevents', { targetType: 1, targetId: 1, idempotencyKey: 1 }],
  ['notifications', { sourceEventId: 1, recipientModel: 1, recipientId: 1 }],
];

async function requirePreprovisionedTarget(db) {
  const present = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name));
  const missing = requiredCollections.filter((name) => !present.has(name));
  assert.deepEqual(missing, [], 'FR-117 refund test collections must be provisioned before the test; the test never creates them.');

  for (const [collectionName, key] of requiredUniqueIndexes) {
    const indexes = await db.collection(collectionName).listIndexes().toArray();
    assert.ok(indexes.some((index) => index.unique === true && idKey(index.key) === idKey(key)),
      `Required pre-existing unique index is missing on ${collectionName}; provision it separately before testing.`);
  }
  for (const collectionName of ['activityevents', 'notifications']) {
    const indexes = await db.collection(collectionName).listIndexes().toArray();
    const index = indexes.find((candidate) => idKey(candidate.key) === idKey(collectionName === 'activityevents'
      ? { targetType: 1, targetId: 1, idempotencyKey: 1 }
      : { sourceEventId: 1, recipientModel: 1, recipientId: 1 }));
    assert.equal(index?.partialFilterExpression?.[collectionName === 'activityevents' ? 'idempotencyKey' : 'sourceEventId']?.$type,
      collectionName === 'activityevents' ? 'string' : 'objectId',
      `The ${collectionName} unique index must retain its legacy-safe partial filter.`);
  }
}

test('FR-117 paid refund is atomic, revision-fenced, and deduplicated under concurrent reversal', { skip: !enabled }, async () => {
  const databaseName = resolveFr117RefundTestDatabase({
    testUri: process.env.MONGO_TEST_URI,
    applicationUri: process.env.MONGO_URI,
  });
  let db;
  const runId = randomUUID();
  const fixture = {
    studentId: new mongoose.Types.ObjectId(),
    termId: new mongoose.Types.ObjectId(),
    requestId: new mongoose.Types.ObjectId(),
    settlementId: new mongoose.Types.ObjectId(),
    actorId: new mongoose.Types.ObjectId(),
    advisorId: new mongoose.Types.ObjectId(),
    studentCode: `FR117-${runId}`,
    studentEmail: `fr117.${runId}@student.guc.edu.eg`,
    termName: `FR117 refund test ${runId}`,
    reference: `FR117-${runId}`,
    walletSourceEvent: '',
    eventKey: '',
  };
  fixture.walletSourceEvent = `extra-hours:${fixture.requestId}:refund`;
  fixture.eventKey = `fr117:extra-hours-refund:${fixture.settlementId}:${fixture.studentId}`;
  const eventIds = [];
  const notificationIds = [];
  const walletTransactionIds = [];
  let primaryError;
  let phase = 'connect';

  try {
    await mongoose.connect(process.env.MONGO_TEST_URI, {
      dbName: databaseName,
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000,
    });
    db = mongoose.connection.db;
    phase = 'replica-set and pre-existing index preflight';
    const hello = await db.admin().command({ hello: 1 });
    assert.ok(hello.setName || hello.msg === 'isdbgrid', 'Refund transaction test requires a replica set or compatible sharded deployment.');
    await db.command({ ping: 1 });
    await requirePreprovisionedTarget(db);

    phase = 'fixture creation';
    await Student.create({
      _id: fixture.studentId,
      fullName: `FR117 Refund Fixture ${runId}`,
      email: fixture.studentEmail,
      passwordHash: 'offline-integration-fixture-only',
      role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE', studentId: fixture.studentCode,
      type: 'Advising', gpa: 2.5, faculty: 'MET', major: 'CS', semester: 5,
      standing: 'Good Academic Standing', active: true, advisor: fixture.advisorId,
      workflowStatus: 'Processed', blockingStep: '',
    });
    await AcademicTerm.create({
      _id: fixture.termId, name: fixture.termName,
      termStart: new Date('2026-01-01'), termEnd: new Date('2026-12-31'),
      teachingStart: new Date('2026-01-05'), teachingEnd: new Date('2026-12-20'),
      advisingDeadline: new Date('2026-01-03'), swapDeadline: new Date('2026-01-04'),
    });
    await ExtraHoursRequest.create({
      _id: fixture.requestId, student: fixture.studentId, advisor: fixture.advisorId,
      academicTerm: fixture.termId,
      courses: [{ courseCode: 'FR117X', courseName: 'Fixture course', creditHours: 1, pricePerHour: 1000, subtotal: 1000 }],
      requestedHours: 1, standardAllowance: 30, totalHours: 31,
      eligibilityChecks: { isProbation: false, standardAllowance: 30, maxAllowedExtra: 12, totalHours: 31, eligible: true },
      itemizedCost: [{ courseCode: 'FR117X', courseName: 'Fixture course', creditHours: 1, pricePerHour: 1000, subtotal: 1000 }],
      totalCost: 1000, coordinatorDecision: 'Approved', settlementStatus: 'Settled',
    });
    await ExtraHoursSettlement.create({
      _id: fixture.settlementId, request: fixture.requestId, student: fixture.studentId,
      academicTerm: fixture.termId, amount: 10, method: 'WALLET', status: 'SUCCEEDED',
      reference: fixture.reference, attempt: 1, activeKey: String(fixture.requestId),
      reversalRequest: {
        status: 'PENDING', reason: 'test-only request', requestedAt: new Date(),
        requestedBy: fixture.studentId,
      },
    });

    phase = 'transaction rollback scenario';
    const originalNotifyWrite = Notification.findOneAndUpdate;
    mock.method(Notification, 'findOneAndUpdate', async () => { throw new Error('test-only notification persistence failure'); });
    await assert.rejects(reverseFinancialRecord(String(fixture.settlementId), {
      actor: { id: fixture.actorId, role: 'COORDINATOR' }, reason: 'Integration rollback scenario',
    }), /test-only notification persistence failure/);
    mock.restoreAll();
    assert.equal(Notification.findOneAndUpdate, originalNotifyWrite);
    assert.equal((await ExtraHoursSettlement.findById(fixture.settlementId).lean()).status, 'SUCCEEDED');
    assert.equal((await Student.findById(fixture.studentId).lean()).workflowRevision || 0, 0);
    assert.equal((await ExtraHoursRequest.findById(fixture.requestId).lean()).settlementStatus, 'Settled');
    assert.equal(await WalletTransaction.countDocuments({ student: fixture.studentId }), 0);
    assert.equal(await ActivityEvent.countDocuments({ targetId: fixture.studentId, idempotencyKey: fixture.eventKey }), 0);
    assert.equal(await Notification.countDocuments({ recipientId: fixture.studentId, recipientModel: 'Student' }), 0);

    phase = 'concurrent refund and deduplication scenario';
    const attempts = await Promise.allSettled([
      reverseFinancialRecord(String(fixture.settlementId), { actor: { id: fixture.actorId, role: 'COORDINATOR' }, reason: 'Concurrent refund' }),
      reverseFinancialRecord(String(fixture.settlementId), { actor: { id: fixture.actorId, role: 'COORDINATOR' }, reason: 'Concurrent refund' }),
    ]);
    assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal((await ExtraHoursSettlement.findById(fixture.settlementId).lean()).status, 'REFUNDED');
    assert.equal((await ExtraHoursSettlement.findById(fixture.settlementId).lean()).reversalRequest.status, 'APPROVED');
    assert.equal((await Student.findById(fixture.studentId).lean()).workflowRevision, 1);
    const transactions = await WalletTransaction.find({ student: fixture.studentId }).lean();
    assert.equal(transactions.length, 1);
    walletTransactionIds.push(...transactions.map((doc) => doc._id));
    assert.equal((await Wallet.findOne({ student: fixture.studentId }).lean()).balance, 1000);
    const events = await ActivityEvent.find({ targetId: fixture.studentId, idempotencyKey: fixture.eventKey }).lean();
    assert.equal(events.length, 1);
    eventIds.push(...events.map((doc) => doc._id));
    const notifications = await Notification.find({ sourceEventId: { $in: eventIds }, recipientModel: 'Student', recipientId: fixture.studentId }).lean();
    assert.equal(notifications.length, 1);
    notificationIds.push(...notifications.map((doc) => doc._id));
    assert.equal(notifications[0].type, 'EXTRA_HOURS_REFUNDED');
    assert.equal(notifications[0].message, 'Your extra-hours payment has been refunded to your wallet.');
  } catch (error) {
    primaryError = error;
    if (error?.name === 'AssertionError') throw error;
    const code = Number.isInteger(error?.code) ? ` (code ${error.code})` : '';
    throw new Error(`FR-117 refund integration test failed during ${phase}${code}; database details are suppressed.`);
  } finally {
    try {
      mock.restoreAll();
      if (db && fixture.studentId) {
        const persistedEvents = await ActivityEvent.find({ targetId: fixture.studentId, idempotencyKey: fixture.eventKey }).select('_id').lean();
        eventIds.push(...persistedEvents.map((doc) => doc._id));
        const persistedNotifications = eventIds.length
          ? await Notification.find({ sourceEventId: { $in: eventIds }, recipientId: fixture.studentId, recipientModel: 'Student' }).select('_id').lean()
          : [];
        notificationIds.push(...persistedNotifications.map((doc) => doc._id));
        const persistedWalletTransactions = await WalletTransaction.find({ student: fixture.studentId, sourceEventId: fixture.walletSourceEvent }).select('_id').lean();
        walletTransactionIds.push(...persistedWalletTransactions.map((doc) => doc._id));
        await Notification.deleteMany({ _id: { $in: notificationIds }, recipientId: fixture.studentId, recipientModel: 'Student' });
        await ActivityEvent.deleteMany({ _id: { $in: eventIds }, targetId: fixture.studentId });
        if (walletTransactionIds.length) await db.collection('wallettransactions').deleteMany({ _id: { $in: walletTransactionIds }, student: fixture.studentId });
        const wallet = await Wallet.findOne({ student: fixture.studentId }).select('_id').lean();
        if (wallet) await Wallet.deleteOne({ _id: wallet._id, student: fixture.studentId });
        await ExtraHoursSettlement.deleteOne({ _id: fixture.settlementId, student: fixture.studentId, request: fixture.requestId });
        await ExtraHoursRequest.deleteOne({ _id: fixture.requestId, student: fixture.studentId, academicTerm: fixture.termId });
        await AcademicTerm.deleteOne({ _id: fixture.termId, name: fixture.termName });
        await Student.deleteOne({ _id: fixture.studentId, studentId: fixture.studentCode, email: fixture.studentEmail });

        const leftovers = {
          students: await Student.countDocuments({ _id: fixture.studentId, studentId: fixture.studentCode }),
          academicTerms: await AcademicTerm.countDocuments({ _id: fixture.termId, name: fixture.termName }),
          extraHoursRequests: await ExtraHoursRequest.countDocuments({ _id: fixture.requestId, student: fixture.studentId }),
          settlements: await ExtraHoursSettlement.countDocuments({ _id: fixture.settlementId, request: fixture.requestId }),
          wallets: await Wallet.countDocuments({ student: fixture.studentId }),
          walletTransactions: await db.collection('wallettransactions').countDocuments({ student: fixture.studentId, sourceEventId: fixture.walletSourceEvent }),
          activityEvents: await ActivityEvent.countDocuments({ targetId: fixture.studentId, idempotencyKey: fixture.eventKey }),
          notifications: await Notification.countDocuments({ recipientId: fixture.studentId, recipientModel: 'Student', sourceEventId: { $in: eventIds } }),
          schedules: await db.collection('studentschedules').countDocuments({ student: fixture.studentId, academicTerm: fixture.termId }),
          offerings: await db.collection('courseofferings').countDocuments({ academicTerm: fixture.termId }),
        };
        assert.deepEqual(leftovers, Object.fromEntries(Object.keys(leftovers).map((key) => [key, 0])), 'Only run-owned fixtures may remain after cleanup.');
      }
    } catch (cleanupError) {
      const cleanupCode = Number.isInteger(cleanupError?.code) ? ` (code ${cleanupError.code})` : '';
      const primarySuffix = primaryError ? ' The test also failed.' : '';
      throw new Error(`FR-117 refund fixture cleanup did not complete${cleanupCode}; inspect only the exact generated fixture IDs.${primarySuffix}`);
    } finally {
      if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    }
  }
});
