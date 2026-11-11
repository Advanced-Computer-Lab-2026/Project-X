import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import express from 'express';
import { Notification } from '../models/Notification.js';
import { listNotifications, markNotificationRead } from '../controllers/notificationController.js';
import { createNotification } from '../services/notificationService.js';
import notificationRoutes from '../routes/notificationRoutes.js';

const id = '64b000000000000000000001';
const notificationId = '64b000000000000000000002';
const originals = [];
function stub(key, fn) { originals.push([key, Notification[key]]); Notification[key] = fn; }
afterEach(() => { for (const [key, value] of originals.splice(0)) Notification[key] = value; });
const response = () => ({ statusCode: 200, set() {}, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } });
const req = (identityType = 'Student') => ({ auth: { id, identityType }, query: {}, params: { id: notificationId } });
const rejectNext = (error) => { throw error; };

test('all five roles list only their collection and account, with stable bounded pagination', async () => {
  for (const role of ['NORMAL_STUDENT', 'ADVISING_STUDENT', 'ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
    const identityType = role.endsWith('STUDENT') ? 'Student' : 'User';
    stub('find', (filter) => {
      assert.deepEqual(filter, { recipientId: id, recipientModel: identityType });
      return { select(fields) { assert.equal(fields.includes('recipientId'), false); return this; },
        sort(order) { assert.deepEqual(order, { createdAt: -1, _id: -1 }); return this; },
        skip(offset) { assert.equal(offset, 20); return this; },
        limit(limit) { assert.equal(limit, 21); return this; },
        lean: async () => Array.from({ length: 21 }, (_, i) => ({ _id: String(i) })) };
    });
    const request = req(identityType); request.query = { page: '2', recipientId: 'other-account' };
    const res = response(); await listNotifications(request, res, rejectNext);
    assert.equal(res.body.notifications.length, 20); assert.equal(res.body.hasMore, true);
    assert.equal(res.body.page, 2);
  }
});

test('invalid pages and IDs are rejected before database access', async () => {
  stub('find', () => assert.fail('Database queried'));
  for (const page of ['0', '-1', '1.5', 'abc', ['1'], '1000000']) {
    const request = req(); request.query.page = page;
    const res = response(); await listNotifications(request, res, rejectNext); assert.equal(res.statusCode, 400);
  }
  const request = req(); request.params.id = 'invalid';
  const res = response(); await markNotificationRead(request, res, rejectNext); assert.equal(res.statusCode, 400);
});

test('marking twice preserves read time and scopes both update and lookup to the owner', async () => {
  let readAt = null;
  stub('updateOne', async (filter, update) => {
    assert.deepEqual(filter, { recipientId: id, recipientModel: 'Student', _id: notificationId, readAt: null });
    readAt ??= update.$set.readAt;
  });
  stub('findOne', (filter) => {
    assert.deepEqual(filter, { recipientId: id, recipientModel: 'Student', _id: notificationId });
    return { select() { return this; }, lean: async () => ({ _id: notificationId, readAt }) };
  });
  const first = response(); await markNotificationRead(req(), first, rejectNext);
  const second = response(); await markNotificationRead(req(), second, rejectNext);
  assert.equal(first.body.notification.readAt, second.body.notification.readAt);
});

test('missing or another account notification returns 404 without exposing content', async () => {
  stub('updateOne', async () => ({ modifiedCount: 0 }));
  stub('findOne', () => ({ select() { return this; }, lean: async () => null }));
  const res = response(); await markNotificationRead(req(), res, rejectNext);
  assert.equal(res.statusCode, 404); assert.equal(res.body.notification, undefined);
});

test('database failures reach central error handling', async () => {
  const failure = new Error('database failure');
  stub('find', () => { throw failure; });
  let received; await listNotifications(req(), response(), (error) => { received = error; });
  assert.equal(received, failure);
  stub('updateOne', async () => { throw failure; });
  received = null; await markNotificationRead(req(), response(), (error) => { received = error; });
  assert.equal(received, failure);
});

test('notification model validates recipient, required content and content bounds', async () => {
  const valid = { recipientId: id, recipientModel: 'Student', type: 'TEST', title: 'Update', message: 'Ready for review' };
  const notification = new Notification(valid); await notification.validate(); assert.equal(notification.readAt, null);
  for (const patch of [{ recipientModel: 'Other' }, { title: '' }, { message: 'x'.repeat(2001) }, { recipientId: 'bad' }]) {
    await assert.rejects(new Notification({ ...valid, ...patch }).validate());
  }
});

test('internal helper saves validated fields and passes transaction session', async () => {
  const original = Notification.prototype.save;
  try {
    const session = {};
    Notification.prototype.save = async function (options) { assert.equal(options.session, session); await this.validate(); return this; };
    const notification = await createNotification({ recipientId: id, recipientModel: 'User', type: 'TEST', title: 'Hello', message: 'Update', readAt: new Date() }, { session });
    assert.equal(notification.readAt, null);
  } finally { Notification.prototype.save = original; }
});

test('event-backed notifications use recipient-scoped identity and idempotent upsert', async () => {
  const sourceEventId = '64b000000000000000000003';
  const created = { _id: notificationId, sourceEventId };
  let calls = 0;
  stub('findOneAndUpdate', async (filter, update, options) => {
    calls += 1;
    assert.deepEqual(filter, { sourceEventId, recipientModel: 'User', recipientId: id });
    assert.equal(update.$setOnInsert.sourceEventId, sourceEventId);
    assert.equal(options.upsert, true); assert.equal(options.new, true); assert.equal(options.runValidators, true);
    return created;
  });
  const fields = { recipientId: id, recipientModel: 'User', type: 'ADVISOR_STUDENT_ASSIGNED', title: 'Assigned', message: 'A student was assigned.', relatedEntityId: id, sourceEventId };
  assert.equal(await createNotification(fields), created);
  assert.equal(await createNotification(fields), created);
  assert.equal(calls, 2);
  assert.equal(Notification.schema.indexes().some(([keys, options]) => keys.sourceEventId === 1 && keys.recipientModel === 1 && keys.recipientId === 1 && options.unique && options.partialFilterExpression?.sourceEventId?.$type === 'objectId'), true);
});

test('one event can notify different recipients while legacy notices remain source-event optional', async () => {
  const sourceEventId = '64b000000000000000000003';
  const recipientIds = ['64b000000000000000000011', '64b000000000000000000012'];
  const filters = [];
  stub('findOneAndUpdate', async (filter, update) => {
    filters.push(filter);
    return { ...update.$setOnInsert };
  });
  const base = { recipientModel: 'User', type: 'TEST', title: 'Assigned', message: 'A student was assigned.', sourceEventId };
  await createNotification({ ...base, recipientId: recipientIds[0] });
  await createNotification({ ...base, recipientId: recipientIds[1] });
  assert.deepEqual(filters.map(({ recipientId }) => recipientId), recipientIds);
  const originalSave = Notification.prototype.save;
  try {
    Notification.prototype.save = async function () { await this.validate(); return this; };
    const legacy = await createNotification({ recipientId: id, recipientModel: 'User', type: 'LEGACY', title: 'Legacy', message: 'No event id.' });
    assert.equal(legacy.sourceEventId, undefined);
  } finally { Notification.prototype.save = originalSave; }
});

test('both HTTP routes reject unauthenticated access', async () => {
  const app = express(); app.use('/api/notifications', notificationRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/notifications`;
    assert.equal((await fetch(base)).status, 401);
    assert.equal((await fetch(`${base}/${notificationId}/read`, { method: 'PATCH' })).status, 401);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
