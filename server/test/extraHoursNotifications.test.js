import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import mongoose from 'mongoose';
import Student from '../models/Student.js';
import { Notification } from '../models/Notification.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { notifyExtraHoursDecision, notifyExtraHoursSettlement } from '../services/extraHoursNotifications.js';

const studentId = new mongoose.Types.ObjectId();
const requestId = new mongoose.Types.ObjectId();
const settlementId = new mongoose.Types.ObjectId();
const session = { transaction: true };
const events = new Map();
const notifications = new Map();
const createdEvents = [];
const createdNotifications = [];

function query(value) {
  const q = {
    select: () => q,
    session: () => q,
    lean: async () => value,
  };
  return q;
}

function installNotificationMocks({ active = true, notificationError = false } = {}) {
  mock.method(Student, 'findOne', () => query(active ? { _id: studentId } : null));
  mock.method(ActivityEvent, 'findOne', (filter) => query(events.get(filter.idempotencyKey) || null));
  mock.method(ActivityEvent, 'create', async ([value]) => {
    const event = { ...value, _id: new mongoose.Types.ObjectId() };
    events.set(value.idempotencyKey, event);
    createdEvents.push(event);
    return [event];
  });
  mock.method(ActivityEvent, 'updateOne', async () => ({ matchedCount: 1 }));
  mock.method(Notification, 'findOneAndUpdate', async (filter, update, options) => {
    if (notificationError) throw new Error('notification persistence failed');
    assert.equal(options.session, session);
    const key = `${filter.sourceEventId}:${filter.recipientModel}:${filter.recipientId}`;
    if (!notifications.has(key)) {
      notifications.set(key, update.$setOnInsert);
      createdNotifications.push(update.$setOnInsert);
    }
    return notifications.get(key);
  });
}

afterEach(() => {
  mock.restoreAll();
  events.clear();
  notifications.clear();
  createdEvents.length = 0;
  createdNotifications.length = 0;
});

test('extra-hours approval notifies only its active advising student and does not imply payment', async () => {
  installNotificationMocks();
  const request = { _id: requestId, student: studentId };
  await notifyExtraHoursDecision({ request, decision: 'Approved', actorId: new mongoose.Types.ObjectId(), actorRole: 'COORDINATOR', session });
  const notice = createdNotifications[0];
  assert.equal(notice.recipientId, studentId);
  assert.equal(notice.recipientModel, 'Student');
  assert.equal(notice.relatedEntityId, requestId);
  assert.equal(notice.type, 'EXTRA_HOURS_APPROVED');
  assert.match(notice.message, /choose how to settle/i);
  assert.doesNotMatch(notice.message, /paid|payment confirmed|activated/i);
  assert.equal(createdEvents[0].action, 'EXTRA_HOURS_APPROVED');
  assert.equal(createdEvents[0].notificationStatus, 'PENDING');
});

test('extra-hours rejection does not expose the Coordinator response note', async () => {
  installNotificationMocks();
  await notifyExtraHoursDecision({
    request: { _id: requestId, student: studentId }, decision: 'Rejected',
    actorId: new mongoose.Types.ObjectId(), actorRole: 'COORDINATOR', session,
  });
  assert.equal(createdNotifications[0].type, 'EXTRA_HOURS_REJECTED');
  assert.match(createdNotifications[0].message, /rejected/i);
  assert.doesNotMatch(JSON.stringify(createdNotifications[0]), /private coordinator note/i);
});

test('wallet and verified gateway payment messages describe confirmed settlement only', async () => {
  installNotificationMocks();
  for (const method of ['WALLET', 'GATEWAY']) {
    const settlement = { _id: settlementId, request: requestId, student: studentId, method, status: 'SUCCEEDED', anomaly: null };
    await notifyExtraHoursSettlement({ settlement, session });
    const notice = createdNotifications.at(-1);
    assert.equal(notice.type, 'EXTRA_HOURS_PAYMENT_CONFIRMED');
    assert.equal(notice.relatedEntityId, requestId);
    assert.match(notice.message, /confirmed/i);
  }
});

test('gateway payment pending activation and duplicate capture use accurate review messages', async () => {
  installNotificationMocks();
  await notifyExtraHoursSettlement({ settlement: {
    _id: settlementId, request: requestId, student: studentId, method: 'GATEWAY', status: 'SUCCEEDED', anomaly: 'ACTIVATION_PENDING',
  }, session });
  assert.match(createdNotifications.at(-1).message, /received.*pending review/i);
  await notifyExtraHoursSettlement({ settlement: {
    _id: new mongoose.Types.ObjectId(), request: requestId, student: studentId, method: 'GATEWAY', status: 'SUCCEEDED', anomaly: 'DUPLICATE_PAYMENT',
  }, session });
  assert.equal(createdNotifications.at(-1).type, 'EXTRA_HOURS_PAYMENT_REQUIRES_REVIEW');
  assert.match(createdNotifications.at(-1).message, /contact Student Affairs/i);
});

test('confirmed deferral identifies the installment and is not called payment', async () => {
  installNotificationMocks();
  await notifyExtraHoursSettlement({ settlement: {
    _id: settlementId, request: requestId, student: studentId, method: 'NEXT_INSTALLMENT',
    status: 'OUTSTANDING',
    installmentLabel: 'Spring 2027', installmentDeadline: new Date('2027-03-01'),
  }, session });
  const notice = createdNotifications[0];
  assert.equal(notice.type, 'EXTRA_HOURS_DEFERRED');
  assert.match(notice.message, /Spring 2027/);
  assert.doesNotMatch(notice.message, /payment confirmed|paid/i);
});

test('repeated callback identity reuses one event and one in-app notice', async () => {
  installNotificationMocks();
  const settlement = { _id: settlementId, request: requestId, student: studentId, method: 'GATEWAY', status: 'SUCCEEDED' };
  await notifyExtraHoursSettlement({ settlement, session });
  await notifyExtraHoursSettlement({ settlement, session });
  assert.equal(createdEvents.length, 1);
  assert.equal(createdNotifications.length, 1);
});

test('inactive or missing advising student is skipped without creating an event or notice', async () => {
  installNotificationMocks({ active: false });
  await notifyExtraHoursDecision({
    request: { _id: requestId, student: studentId }, decision: 'Approved',
    actorId: new mongoose.Types.ObjectId(), actorRole: 'COORDINATOR', session,
  });
  assert.equal(createdEvents.length, 0);
  assert.equal(createdNotifications.length, 0);
});

test('pending and failed settlement attempts cannot emit success notices', async () => {
  installNotificationMocks();
  for (const status of ['PENDING', 'FAILED', 'CANCELLED']) {
    assert.throws(() => notifyExtraHoursSettlement({ settlement: {
      _id: settlementId, request: requestId, student: studentId, method: 'GATEWAY', status,
    }, session }), /confirmed extra-hours payment/i);
  }
  assert.throws(() => notifyExtraHoursSettlement({ settlement: {
    _id: settlementId, request: requestId, student: studentId, method: 'NEXT_INSTALLMENT', status: 'PENDING',
  }, session }), /confirmed extra-hours deferral/i);
  assert.equal(createdEvents.length, 0);
  assert.equal(createdNotifications.length, 0);
});

test('notification writer requires the workflow transaction session', async () => {
  await assert.rejects(notifyExtraHoursDecision({ request: { _id: requestId, student: studentId }, decision: 'Approved' }), /transaction/i);
});

test('notification persistence errors propagate to the surrounding transaction', async () => {
  installNotificationMocks({ notificationError: true });
  await assert.rejects(notifyExtraHoursDecision({
    request: { _id: requestId, student: studentId }, decision: 'Approved',
    actorId: new mongoose.Types.ObjectId(), actorRole: 'COORDINATOR', session,
  }), /notification persistence failed/);
});
