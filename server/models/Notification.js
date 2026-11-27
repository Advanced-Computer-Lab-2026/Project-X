import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  recipientId: { type: mongoose.Schema.Types.ObjectId, required: true },
  recipientModel: { type: String, enum: ['User', 'Student'], required: true },
  type: { type: String, required: true, trim: true, maxlength: 80 },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  message: { type: String, required: true, trim: true, maxlength: 2000 },
  relatedEntityId: { type: mongoose.Schema.Types.ObjectId, default: null },
  sourceEventId: { type: mongoose.Schema.Types.ObjectId, default: undefined },
  readAt: { type: Date, default: null },
  starred: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ recipientId: 1, recipientModel: 1, createdAt: -1, _id: -1 });
schema.index({ sourceEventId: 1, recipientModel: 1, recipientId: 1 }, {
  unique: true,
  partialFilterExpression: { sourceEventId: { $type: 'objectId' } },
});

// This shares the notifications collection with advisor email delivery, but has its own Mongoose model/schema.
export const Notification = mongoose.models.InAppNotification || mongoose.model('InAppNotification', schema, 'notifications');
