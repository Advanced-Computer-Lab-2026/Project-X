import { Notification } from '../models/Notification.js';

// Internal only: the owning module determines recipients after its action succeeds.
// Pass a session when creation must commit atomically with the source event.
export async function createNotification({ recipientId, recipientModel, type, title, message, relatedEntityId = null }, { session } = {}) {
  const notification = new Notification({ recipientId, recipientModel, type, title, message, relatedEntityId });
  return notification.save({ session });
}
