import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema({
  recipientId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  recipientEmail: { type: String, required: true, lowercase: true, trim: true },
  eventType: { type: String, required: true, enum: ['ADVISOR_ADDED', 'ADVISOR_REMOVED'] },
  status: { type: String, required: true, enum: ['PENDING', 'SENT', 'FAILED'], default: 'PENDING' },
  errorCode: { type: String, default: '' },
  sentAt: { type: Date, default: null },
}, { timestamps: true });

// Keep advisor delivery records in the existing collection under a distinct schema/model.
export const Notification = mongoose.models.AdvisorMembershipNotification || mongoose.model('AdvisorMembershipNotification', notificationSchema, 'notifications');