import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import express from 'express';
import { Notification } from '../models/Notification.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import Student from '../models/Student.js';
import { listNotifications, getNotificationContext, markNotificationRead, markNotificationUnread, setNotificationStar } from '../controllers/notificationController.js';
import { createNotification } from '../services/notificationService.js';
import notificationRoutes from '../routes/notificationRoutes.js';

const id = '64b000000000000000000001';
const notificationId = '64b000000000000000000002';
const originals = [];
function stub(key, fn, target = Notification) { originals.push([target, key, target[key]]); target[key] = fn; }
afterEach(() => { for (const [target, key, value] of originals.splice(0)) target[key] = value; });
const found = value => ({ select() { return this; }, lean: async () => value });
const response = () => ({ statusCode: 200, set() {}, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } });
const req = (identityType = 'Student') => ({ auth: { id, identityType, role: identityType === 'User' ? 'ADVISOR' : 'ADVISING_STUDENT' }, query: {}, params: { id: notificationId } });
const rejectNext = (error) => { throw error; };

test('owned notification context uses the persisted schedule term without exposing the schedule', async () => {
  const termId = '64b000000000000000000003';
  stub('findOne', filter => { assert.deepEqual(filter, { recipientId: id, recipientModel: 'Student', _id: notificationId }); return found({ type: 'ADVISING_SCHEDULE_PROCESSED', relatedEntityId: notificationId, sourceEventId: id, recipientModel: 'Student' }); });
  stub('findById', eventId => { assert.equal(eventId, id); return found({ details: { scheduleVersion: 2 } }); }, ActivityEvent);
  stub('findOne', filter => { assert.deepEqual(filter, { _id: notificationId, student: id }); return found({ academicTerm: termId }); }, StudentSchedule);
  const res = response(); await getNotificationContext(req(), res, rejectNext);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { recordId: notificationId, academicTermId: termId });
  assert.equal(res.body.student, undefined);
});

test('advisor slot-change context resolves the event request only for the linked student', async () => {
  const requestId = '64b000000000000000000004', termId = '64b000000000000000000005';
  stub('findOne', filter => { assert.equal(filter.recipientModel, 'User'); assert.equal(filter.recipientId, id); return found({ type: 'ADVISING_SLOT_CHANGE_WITHDRAWN', recipientModel: 'User', relatedEntityId: notificationId, sourceEventId: id }); });
  stub('findById', () => found({ details: { requestId } }), ActivityEvent);
  stub('findOne', filter => { assert.deepEqual(filter, { _id: notificationId, type: 'Advising', advisor: id, active: true, accountStatus: 'ACTIVE' }); return found({ _id: notificationId }); }, Student);
  stub('findOne', filter => { assert.deepEqual(filter, { _id: requestId, student: notificationId }); return found({ academicTerm: termId }); }, AdvisingSlotChangeRequest);
  const res = response(); await getNotificationContext(req('User'), res, rejectNext);
  assert.deepEqual(res.body, { recordId: requestId, academicTermId: termId });
});

test('Advisor assignment context requires a current active assignment and safely falls back otherwise', async () => {
  stub('findOne', () => found({ type: 'ADVISOR_STUDENT_ASSIGNED', recipientModel: 'User', relatedEntityId: notificationId, sourceEventId: id }));
  stub('findById', () => found({ details: {} }), ActivityEvent);
  let assignmentFilter;
  stub('findOne', filter => { assignmentFilter = filter; return found({ _id: notificationId }); }, Student);
  let res = response(); await getNotificationContext(req('User'), res, rejectNext);
  assert.deepEqual(assignmentFilter, { _id: notificationId, type: 'Advising', advisor: id, active: true, accountStatus: 'ACTIVE' });
  assert.deepEqual(res.body, { recordId: notificationId, academicTermId: null });

  for (const unavailable of [null, null, null]) {
    Student.findOne = filter => { assignmentFilter = filter; return found(unavailable); };
    Notification.findOne = () => found({ type: 'ADVISOR_STUDENT_ASSIGNED', recipientModel: 'User', relatedEntityId: notificationId, sourceEventId: id });
    res = response(); await getNotificationContext(req('User'), res, rejectNext);
    assert.deepEqual(res.body, { recordId: null, academicTermId: null });
  }
});

test('deleted, legacy and unowned notifications have safe context fallbacks', async () => {
  stub('findOne', () => found(null));
  const missing = response(); await getNotificationContext(req(), missing, rejectNext);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.body.error.code, 'NOTIFICATION_NOT_FOUND');
  Notification.findOne = () => found({ type: 'ADVISING_SLOT_CHANGE_SUBMITTED', recipientModel: 'User', relatedEntityId: notificationId });
  Student.findOne = () => found(null);
  const legacy = response(); await getNotificationContext(req('User'), legacy, rejectNext);
  assert.deepEqual(legacy.body, { recordId: null, academicTermId: null });
  const invalid = req(); invalid.params.id = 'https://example.com';
  const rejected = response(); await getNotificationContext(invalid, rejected, rejectNext);
  assert.equal(rejected.statusCode, 400);
});

test('all five roles list only their collection and account, with stable bounded pagination', async () => {
  for (const role of ['NORMAL_STUDENT', 'ADVISING_STUDENT', 'ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
    const identityType = role.endsWith('STUDENT') ? 'Student' : 'User';
    stub('countDocuments', async (filter) => {
      assert.equal(filter.recipientId, id);
      assert.equal(filter.recipientModel, identityType);
      return filter.readAt === null ? 5 : 41;
    });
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
    assert.equal(res.body.total, 41);
    assert.equal(res.body.unreadCount, 5);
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

test('inbox search and unread filter apply before pagination and remain owner-scoped', async () => {
  let listFilter;
  stub('find', (filter) => {
    listFilter = filter;
    return { select() { return this; }, sort() { return this; }, skip(offset) { assert.equal(offset, 0); return this; }, limit() { return this; }, lean: async () => [] };
  });
  stub('countDocuments', async (filter) => {
    assert.equal(filter.recipientId, id);
    assert.equal(filter.recipientModel, 'Student');
    assert.equal(filter.readAt, null);
    return filter.$or ? 0 : 7;
  });
  const request = req(); request.query = { q: ' PHYS[202] ', readStatus: 'unread' };
  const res = response(); await listNotifications(request, res, rejectNext);
  assert.equal(res.statusCode, 200);
  assert.equal(listFilter.recipientId, id);
  assert.equal(listFilter.readAt, null);
  assert.ok(listFilter.$or[0].title.test('Update: phys[202]'));
  assert.ok(!listFilter.$or[0].title.test('PHYS2'));
  assert.ok(listFilter.$or[1].message.test('Offering PHYS[202] is available'));
  assert.equal(res.body.total, 0);
  assert.equal(res.body.unreadCount, 7);
});

test('inbox rejects malformed search and read filters with retry guidance', async () => {
  stub('find', () => assert.fail('Database queried'));
  for (const query of [{ q: ['one', 'two'] }, { q: 'x'.repeat(101) }, { readStatus: 'read' }, { starred: 'yes' }, { starred: ['true'] }]) {
    const request = req(); request.query = query;
    const res = response(); await listNotifications(request, res, rejectNext);
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error.hint);
  }
});

test('Starred folder is filtered before pagination without changing unread totals', async () => {
  stub('find', filter => {
    assert.deepEqual(filter, { recipientId: id, recipientModel: 'User', starred: true });
    return { select() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [] };
  });
  stub('countDocuments', async filter => filter.starred ? 0 : 3);
  const request = req('User'); request.query = { starred: 'true' };
  const res = response(); await listNotifications(request, res, rejectNext);
  assert.equal(res.body.total, 0);
  assert.equal(res.body.unreadCount, 3);
});

test('star, unstar and unread persist only on the authenticated recipient record', async () => {
  for (const identityType of ['Student', 'User']) {
    let record = { _id: notificationId, starred: false, readAt: new Date('2026-11-27T10:00:00Z') };
    stub('findOneAndUpdate', (filter, update, options) => {
      assert.deepEqual(filter, { recipientId: id, recipientModel: identityType, _id: notificationId });
      assert.deepEqual(options, { new: true, runValidators: true });
      Object.assign(record, update.$set);
      return { select() { return this; }, lean: async () => ({ ...record }) };
    });
    const request = req(identityType);
    request.body = { starred: true, recipientId: 'somebody-else', readAt: null };
    let res = response(); await setNotificationStar(request, res, rejectNext);
    assert.equal(res.body.notification.starred, true);
    assert.ok(res.body.notification.readAt, 'Starring must not change read status');
    request.body = { starred: false };
    res = response(); await setNotificationStar(request, res, rejectNext);
    assert.equal(res.body.notification.starred, false);
    res = response(); await markNotificationUnread(request, res, rejectNext);
    assert.equal(res.body.notification.readAt, null);
    assert.equal(res.body.notification.starred, false);
  }
});

test('star/unread actions validate input and return 404 for unavailable notifications', async () => {
  stub('findOneAndUpdate', () => assert.fail('Database queried before input validation'));
  for (const body of [undefined, {}, { starred: 'true' }, { starred: 1 }, { starred: null }]) {
    const request = req(); request.body = body;
    const res = response(); await setNotificationStar(request, res, rejectNext);
    assert.equal(res.statusCode, 400); assert.ok(res.body.error.hint);
  }
  const request = req(); request.params.id = 'invalid';
  let res = response(); await markNotificationUnread(request, res, rejectNext);
  assert.equal(res.statusCode, 400);
  stub('findOneAndUpdate', () => ({ select() { return this; }, lean: async () => null }));
  res = response(); await markNotificationUnread(req(), res, rejectNext);
  assert.equal(res.statusCode, 404);
  const star = req(); star.body = { starred: true };
  res = response(); await setNotificationStar(star, res, rejectNext);
  assert.equal(res.statusCode, 404);
});

test('star/unread database failures reach central error handling', async () => {
  const failure = new Error('database failure');
  stub('findOneAndUpdate', () => { throw failure; });
  let received;
  await markNotificationUnread(req(), response(), error => { received = error; });
  assert.equal(received, failure);
  const request = req(); request.body = { starred: true };
  received = null; await setNotificationStar(request, response(), error => { received = error; });
  assert.equal(received, failure);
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
  const notification = new Notification(valid); await notification.validate(); assert.equal(notification.readAt, null); assert.equal(notification.starred, false);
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

test('all notification HTTP routes reject unauthenticated access', async () => {
  const app = express(); app.use('/api/notifications', notificationRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/notifications`;
    assert.equal((await fetch(base)).status, 401);
    assert.equal((await fetch(`${base}/${notificationId}/context`)).status, 401);
    assert.equal((await fetch(`${base}/${notificationId}/read`, { method: 'PATCH' })).status, 401);
    assert.equal((await fetch(`${base}/${notificationId}/unread`, { method: 'PATCH' })).status, 401);
    assert.equal((await fetch(`${base}/${notificationId}/star`, { method: 'PATCH' })).status, 401);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
