import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notifyCoordinatorsOfWorkflowTransition } from '../services/coordinatorWorkflowNotifications.js';

const STUDENT = '000000000000000000000001';
const SESSION = { transaction: true };
const base = overrides => ({
  studentId: STUDENT, actorId: '000000000000000000000002', actorRole: 'ADVISOR',
  eventAction: 'EXTRA_HOURS_REQUEST_SUBMITTED', eventKey: 'extra-hours-request:request-1',
  notificationType: 'EXTRA_HOURS_REQUEST_SUBMITTED', title: 'Extra-hours request submitted',
  message: 'An extra-hours request is awaiting Coordinator review.', relatedEntityId: '000000000000000000000003',
  session: SESSION, ...overrides,
});
function query(value, captured, label) {
  const q = { select(fields) { captured?.push([label, 'select', fields]); return q; }, session(session) { captured?.push([label, 'session', session]); return q; }, lean() { return Promise.resolve(value); } };
  return q;
}

test('FR-120 fans out one actionable in-app notification to active Coordinator users only', async () => {
  const calls = { userFilter: null, event: null, notices: [], statusUpdate: null, querySessions: [] };
  const coordinators = [{ _id: 'coord-1' }, { _id: 'coord-2' }];
  const events = {
    findOne: filter => { calls.eventFilter = filter; return query(null, calls.querySessions, 'event'); },
    create: async ([event], options) => { calls.event = { ...event, _id: 'event-1' }; calls.eventSession = options.session; return [calls.event]; },
    updateOne: async (filter, update, options) => { calls.statusUpdate = { filter, update, session: options.session }; return { matchedCount: 1 }; },
  };
  const result = await notifyCoordinatorsOfWorkflowTransition(base(), {
    users: { find(filter) { calls.userFilter = filter; return query(coordinators, calls.querySessions, 'users'); } },
    students: { findById(id) { calls.studentId = id; return { ...query({ studentId: '64-01234' }, calls.querySessions, 'student'), select: fields => { calls.studentProjection = fields; return query({ studentId: '64-01234' }); } }; } },
    events,
    notify: async (notice, options) => calls.notices.push({ notice, session: options.session }),
  });
  assert.deepEqual(calls.userFilter, { role: 'COORDINATOR', accountStatus: 'ACTIVE' });
  assert.equal(calls.event.action, 'EXTRA_HOURS_REQUEST_SUBMITTED');
  assert.equal(calls.event.actorId, '000000000000000000000002');
  assert.equal(calls.event.actorRole, 'ADVISOR');
  assert.match(calls.event.idempotencyKey, /extra-hours-request:request-1/);
  assert.equal(result.recipientCount, 2);
  assert.deepEqual(calls.notices.map(({ notice }) => notice.recipientId), ['coord-1', 'coord-2']);
  assert.ok(calls.notices.every(({ notice, session }) => notice.recipientModel === 'User' && notice.sourceEventId === 'event-1' && session === SESSION));
  assert.ok(calls.notices.every(({ notice }) => notice.relatedEntityId === '000000000000000000000003' && /64-01234/.test(notice.message)));
  assert.ok(calls.notices.every(({ notice }) => notice.message.includes('Record ID: 000000000000000000000003')));
  assert.deepEqual(calls.statusUpdate.update, { $set: { notificationStatus: 'SENT' } });
  assert.equal(calls.statusUpdate.session, SESSION);
});

test('FR-120 records a no-recipient disposition without sending or choosing a fallback role', async () => {
  let createdEvent;
  const calls = [];
  const result = await notifyCoordinatorsOfWorkflowTransition(base(), {
    users: { find(filter) { calls.push(filter); return query([], null, 'users'); } },
    students: { findById() { return { select: () => query({ studentId: '64-01234' }) }; } },
    events: {
      findOne: () => query(null),
      create: async ([event]) => { createdEvent = event; return [{ ...event, _id: 'event-2' }]; },
      updateOne: async () => { throw new Error('must not mark an undelivered event as sent'); },
    },
    notify: async () => { throw new Error('must not notify a fallback recipient'); },
  });
  assert.equal(calls.length, 1);
  assert.equal(createdEvent.notificationStatus, 'NO_RECIPIENTS');
  assert.equal(result.recipientCount, 0);
  assert.equal(result.event._id, 'event-2');
});

test('FR-120 notification persistence failure propagates so the caller transaction can roll back', async () => {
  let created = false;
  await assert.rejects(notifyCoordinatorsOfWorkflowTransition(base(), {
    users: { find: () => query([{ _id: 'coord-1' }]) },
    students: { findById: () => ({ select: () => query({ studentId: '64-01234' }) }) },
    events: { findOne: () => query(null), create: async ([event]) => { created = true; return [{ ...event, _id: 'event-3' }]; }, updateOne: async () => ({ matchedCount: 1 }) },
    notify: async () => { throw new Error('notification storage failed'); },
  }), /notification storage failed/);
  assert.equal(created, true);
});

test('FR-120 retries of an already-recorded event do not fan out a second time', async () => {
  let userReads = 0, noticeWrites = 0;
  const result = await notifyCoordinatorsOfWorkflowTransition(base(), {
    users: { find: () => { userReads++; return query([{ _id: 'coord-1' }]); } },
    students: { findById: () => ({ select: () => query({ studentId: '64-01234' }) }) },
    events: { findOne: () => query({ _id: 'existing-event', notificationStatus: 'SENT' }) },
    notify: async () => { noticeWrites++; },
  });
  assert.equal(result.replay, true);
  assert.equal(userReads, 0);
  assert.equal(noticeWrites, 0);
});

test('FR-120 requires the authoritative transition transaction', async () => {
  await assert.rejects(notifyCoordinatorsOfWorkflowTransition(base({ session: null })), /require a MongoDB transaction/);
});
