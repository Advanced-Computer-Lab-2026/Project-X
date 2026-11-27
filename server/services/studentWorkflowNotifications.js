import Student from '../models/Student.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { createNotification } from './notificationService.js';

// Record the source event and its in-app notification inside the workflow's
// MongoDB transaction. The target student's active identity and type are
// rechecked in that transaction before a notice is created.
export async function notifyStudentWorkflowTransition({
  studentId,
  studentType,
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
}) {
  if (!session) throw new Error('Student workflow notifications require a MongoDB transaction.');

  const student = await Student.findOne({
    _id: studentId,
    type: studentType,
    active: true,
    accountStatus: 'ACTIVE',
  }).select('_id').session(session).lean();
  if (!student) return null;

  const idempotencyKey = `fr117:${eventKey}:${student._id}`;
  const eventFilter = { targetType: 'Student', targetId: student._id, idempotencyKey };
  let event = await ActivityEvent.findOne(eventFilter).session(session).lean();
  if (!event) {
    [event] = await ActivityEvent.create([{
      ...eventFilter,
      action: eventAction,
      actorId,
      actorRole,
      details,
      notificationStatus: 'PENDING',
    }], { session });
  }

  await createNotification({
    recipientId: student._id,
    recipientModel: 'Student',
    type: notificationType,
    title,
    message,
    relatedEntityId,
    sourceEventId: event._id,
  }, { session });

  const receipt = await ActivityEvent.updateOne({ _id: event._id }, { $set: { notificationStatus: 'SENT' } }, { session });
  if (receipt.matchedCount !== 1) throw new Error('Student workflow notification event was not updated.');
  return event;
}
