import mongoose from 'mongoose';

const channelSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['PENDING', 'FAILED', 'SENDING', 'SENT', 'UNKNOWN', 'SKIPPED'],
    default: 'PENDING',
  },
  attempts: { type: Number, min: 0, default: 0 },
  nextAttemptAt: { type: Date, default: null },
  lastAttemptAt: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  lastErrorCode: { type: String, default: '', trim: true, maxlength: 100 },
  leaseToken: { type: String, default: '', select: false },
  leaseUntil: { type: Date, default: null },
}, { _id: false });

const advisorDeadlineReminderSchema = new mongoose.Schema({
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipientRole: { type: String, enum: ['ADVISOR', 'COORDINATOR'], required: true },
  deadlineAt: { type: Date, required: true },
  targetLocalDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  leadDays: { type: Number, required: true, min: 1, max: 365 },
  timeZone: { type: String, required: true, trim: true },
  scheduleCount: { type: Number, required: true, min: 1 },
  inApp: { type: channelSchema, default: () => ({}) },
  email: { type: channelSchema, default: () => ({}) },
}, { timestamps: true });

advisorDeadlineReminderSchema.index({ academicTerm: 1, recipientId: 1 }, { unique: true });
advisorDeadlineReminderSchema.index({ 'email.status': 1, 'email.nextAttemptAt': 1, 'email.leaseUntil': 1 });
advisorDeadlineReminderSchema.index({ 'inApp.status': 1, 'inApp.nextAttemptAt': 1 });

export const AdvisorDeadlineReminder = mongoose.models.AdvisorDeadlineReminder
  || mongoose.model('AdvisorDeadlineReminder', advisorDeadlineReminderSchema);

export default AdvisorDeadlineReminder;
