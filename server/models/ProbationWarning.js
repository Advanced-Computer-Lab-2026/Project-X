import mongoose from 'mongoose';

export const PROBATION_WARNING_STATUSES = Object.freeze([
  'PENDING', 'SENDING', 'RETRYABLE', 'SENT', 'PERMANENT_FAILURE', 'UNKNOWN', 'CANCELLED',
]);

const attemptSchema = new mongoose.Schema({
  attempt: { type: Number, required: true, min: 1 },
  startedAt: { type: Date, required: true },
  completedAt: { type: Date, default: null },
  outcome: { type: String, enum: ['ACCEPTED', 'NOT_ACCEPTED', 'UNKNOWN', 'CANCELLED'], default: 'UNKNOWN' },
  errorCode: { type: String, trim: true, maxlength: 100, default: '' },
}, { _id: false });

const reconciliationSchema = new mongoose.Schema({
  occurredAt: { type: Date, required: true },
  standingRecordId: { type: mongoose.Schema.Types.ObjectId, ref: 'StudentSemesterStanding', required: true },
  revision: { type: Number, required: true },
  action: { type: String, enum: ['CANCELLED_BEFORE_SEND', 'INVALIDATED_AFTER_SEND', 'EPISODE_REVALIDATED'], required: true },
}, { _id: false });

const probationWarningSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, immutable: true },
  episodeId: { type: String, required: true, immutable: true, trim: true },
  episodeKey: { type: String, required: true, trim: true },
  episodeStartSequence: { type: Number, required: true },
  qualifyingPeriodIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'StudentSemesterStanding' }],
  triggerPeriodId: { type: mongoose.Schema.Types.ObjectId, ref: 'StudentSemesterStanding', required: true },
  triggerAcademicYear: { type: String, required: true },
  triggerSemester: { type: String, enum: ['Winter', 'Spring'], required: true },
  status: { type: String, enum: PROBATION_WARNING_STATUSES, required: true, default: 'PENDING' },
  attempts: { type: Number, min: 0, default: 0 },
  nextAttemptAt: { type: Date, default: null },
  lastAttemptAt: { type: Date, default: null },
  sendStartedAt: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  lastErrorCode: { type: String, trim: true, maxlength: 100, default: '' },
  leaseToken: { type: String, default: '', select: false },
  leaseUntil: { type: Date, default: null },
  attemptsHistory: { type: [attemptSchema], default: [] },
  reconciliationHistory: { type: [reconciliationSchema], default: [] },
}, { timestamps: true });

probationWarningSchema.index({ student: 1, episodeKey: 1 }, { unique: true });
probationWarningSchema.index({ student: 1, episodeId: 1 }, { unique: true });
probationWarningSchema.index({ status: 1, nextAttemptAt: 1, leaseUntil: 1 });

export const ProbationWarning = mongoose.models.ProbationWarning
  || mongoose.model('ProbationWarning', probationWarningSchema);
export default ProbationWarning;
