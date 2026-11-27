import User from '../models/User.js';
import Student from '../models/Student.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { createNotification } from './notificationService.js';

// Coordinator notices are part of the source workflow transaction. A durable
// NO_RECIPIENTS event records that no authorized recipient existed at submit
// time; it is intentionally not replayed later as a retroactive notification.
export async function notifyCoordinatorsOfWorkflowTransition({
  studentId,
  actorId,
  actorRole,
  eventAction,
  eventKey,
  notificationType,
  title,
  message,
  relatedEntityId,
  details = {},
  session,
}, {
  users = User,
  students = Student,
  events = ActivityEvent,
  notify = createNotification,
} = {}) {
  if (!session) throw new Error('Coordinator workflow notifications require a MongoDB transaction.');
  if (!studentId || !eventKey || !relatedEntityId) throw new Error('Coordinator workflow notification identity is incomplete.');

  const idempotencyKey = `fr120:${eventKey}:${studentId}`;
  const eventFilter = { targetType: 'Student', targetId: studentId, idempotencyKey };
  const existing = await events.findOne(eventFilter).session(session).lean();
  if (existing) return { event: existing, recipientCount: 0, replay: true };

  const student = await students.findById(studentId).select('studentId').session(session).lean();
  const actionableMessage = `${message} Student ID: ${student?.studentId || String(studentId)}. Record ID: ${String(relatedEntityId)}.`;
  const coordinators = await users.find({ role: 'COORDINATOR', accountStatus: 'ACTIVE' })
    .select('_id').session(session).lean();
  const eventStatus = coordinators.length ? 'PENDING' : 'NO_RECIPIENTS';
  const [event] = await events.create([{
    ...eventFilter,
    action: eventAction,
    actorId,
    actorRole,
    details,
    notificationStatus: eventStatus,
  }], { session });

  if (!coordinators.length) return { event, recipientCount: 0, replay: false };

  for (const coordinator of coordinators) {
    await notify({
      recipientId: coordinator._id,
      recipientModel: 'User',
      type: notificationType,
      title,
      message: actionableMessage,
      relatedEntityId,
      sourceEventId: event._id,
    }, { session });
  }

  const receipt = await events.updateOne({ _id: event._id, notificationStatus: 'PENDING' }, {
    $set: { notificationStatus: 'SENT' },
  }, { session });
  if (receipt.matchedCount !== 1) throw new Error('Coordinator workflow notification event was not updated.');
  return { event, recipientCount: coordinators.length, replay: false };
}

export function logNoActiveCoordinatorRecipients(result) {
  if (result && !result.replay && result.recipientCount === 0) {
    console.info('FR-120 workflow event recorded without notification: no active Coordinator recipient; no fallback used.');
  }
}
