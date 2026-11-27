import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import Student from '../models/Student.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';
import { notifyStudentWorkflowTransition } from '../services/studentWorkflowNotifications.js';

const STUDENT = '000000000000000000000001';
const COORDINATOR = '000000000000000000000002';
const PLAN = '000000000000000000000003';
const EVENT = '000000000000000000000004';
const session = { marker: 'decision-transaction' };
const query = value => ({ select() { return this; }, session(value) { assert.equal(value, session); return this; }, lean: async () => value });

function mockEventStore({ active = true } = {}) {
  let event = null;
  const events = [], notices = [];
  mock.method(Student, 'findOne', filter => {
    assert.deepEqual(filter, { _id: STUDENT, type: 'Advising', active: true, accountStatus: 'ACTIVE' });
    return query(active ? { _id: STUDENT } : null);
  });
  mock.method(ActivityEvent, 'findOne', (filter) => {
    assert.deepEqual(filter, { targetType: 'Student', targetId: STUDENT, idempotencyKey: `fr117:graduation-plan:${PLAN}:submission:2:decision:ACCEPTED:${STUDENT}` });
    return query(event);
  });
  mock.method(ActivityEvent, 'create', async (records, options) => {
    assert.equal(options.session, session);
    event = { ...records[0], _id: EVENT };
    events.push(event);
    return [event];
  });
  mock.method(Notification, 'findOneAndUpdate', async (filter, update, options) => {
    assert.deepEqual(filter, { sourceEventId: EVENT, recipientModel: 'Student', recipientId: STUDENT });
    assert.equal(options.session, session);
    notices.push({ filter, update });
    return { _id: 'notification-id', ...update.$setOnInsert };
  });
  mock.method(ActivityEvent, 'updateOne', async (filter, update, options) => {
    assert.deepEqual(filter, { _id: EVENT });
    assert.deepEqual(update, { $set: { notificationStatus: 'SENT' } });
    assert.equal(options.session, session);
    return { matchedCount: 1 };
  });
  return { events, notices };
}

const transition = () => ({
  studentId: STUDENT,
  studentType: 'Advising',
  actorId: COORDINATOR,
  actorRole: 'COORDINATOR',
  eventAction: 'GRADUATION_PLAN_ACCEPTED',
  eventKey: `graduation-plan:${PLAN}:submission:2:decision:ACCEPTED`,
  notificationType: 'GRADUATION_PLAN_ACCEPTED',
  title: 'Graduation plan accepted',
  message: 'Your graduation plan was accepted by the Coordinator.',
  relatedEntityId: PLAN,
  details: { planId: PLAN, submissionVersion: 2, decision: 'Accepted' },
  session,
});

test('student workflow notification verifies an active advising-student recipient and uses the transaction session', async () => {
  const state = mockEventStore();
  try {
    const event = await notifyStudentWorkflowTransition(transition());
    assert.equal(event._id, EVENT);
    assert.equal(state.events.length, 1);
    assert.equal(state.notices.length, 1);
    assert.equal(state.notices[0].update.$setOnInsert.recipientId, STUDENT);
    assert.equal(state.notices[0].update.$setOnInsert.recipientModel, 'Student');
    assert.equal(state.notices[0].update.$setOnInsert.sourceEventId, EVENT);
    assert.equal(state.notices[0].update.$setOnInsert.relatedEntityId, PLAN);
    assert.ok(!state.notices[0].update.$setOnInsert.message.includes('private'));

    await notifyStudentWorkflowTransition(transition());
    assert.equal(state.events.length, 1, 'the persisted event identity is reused on retry');
    assert.equal(state.notices.length, 2, 'both upserts use the same recipient-scoped unique identity');
    assert.deepEqual(state.notices[0].filter, state.notices[1].filter);
  } finally {
    mock.restoreAll();
  }
});

test('inactive or non-current student identity is skipped without creating event or notification', async () => {
  const state = mockEventStore({ active: false });
  try {
    assert.equal(await notifyStudentWorkflowTransition(transition()), null);
    assert.equal(state.events.length, 0);
    assert.equal(state.notices.length, 0);
  } finally {
    mock.restoreAll();
  }
});
