import { Notification } from '../models/Notification.js';

// Internal only: the owning module determines recipients after its action succeeds.
// Pass a session when creation must commit atomically with the source event.
export async function createNotification({
  recipientId,
  recipientModel,
  type,
  title,
  message,
  relatedEntityId = null,
  sourceEventId,
}, { session } = {}) {
  if (sourceEventId) {
    const filter = { sourceEventId, recipientModel, recipientId };
    const values = { recipientId, recipientModel, type, title, message, relatedEntityId, sourceEventId };
    try {
      return await Notification.findOneAndUpdate(filter, { $setOnInsert: values }, {
        upsert: true,
        new: true,
        runValidators: true,
        setDefaultsOnInsert: true,
        ...(session ? { session } : {}),
      });
    } catch (error) {
      // A concurrent retry for this recipient may win the unique source-event insert.
      if (error.code !== 11000 || session) throw error;
      const existing = await Notification.findOne(filter);
      if (existing) return existing;
      throw error;
    }
  }

  const notification = new Notification({ recipientId, recipientModel, type, title, message, relatedEntityId });
  return notification.save({ session });
}
