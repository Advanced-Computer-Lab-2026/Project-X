import mongoose from 'mongoose';

const slotSnapshotSchema = new mongoose.Schema({
  slotId: { type: mongoose.Schema.Types.ObjectId, required: true },
  type: { type: String, enum: ['Lecture', 'Tutorial', 'Lab'], required: true },
  group: String,
  day: String,
  period: Number,
  meetingNumber: Number,
  startTime: String,
  endTime: String,
  location: String,
}, { _id: false });

const courseSnapshotSchema = new mongoose.Schema({
  offeringId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  courseCode: { type: String, required: true },
  courseName: { type: String, required: true },
  creditHours: { type: Number, default: null },
  slots: { type: [slotSnapshotSchema], required: true },
}, { _id: false });

const groupSnapshotSchema = new mongoose.Schema({
  templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleTemplate', required: true },
  name: { type: String, required: true },
  groupNumber: { type: String, required: true },
}, { _id: false });

const scheduleSwapRequestSchema = new mongoose.Schema({
  requester: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  requesterSchedule: { type: mongoose.Schema.Types.ObjectId, ref: 'StudentSchedule', required: true },
  currentGroup: { type: groupSnapshotSchema, required: true },
  currentSchedule: { type: [courseSnapshotSchema], required: true },
  desiredGroups: { type: [groupSnapshotSchema], required: true },
  circleOptIn: { type: Boolean, default: false },
  reservedCircle: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleSwapCircle', default: null },
  circleRevision: { type: Number, default: 0 },
  completedCircle: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleSwapCircle', default: null },
  status: { type: String, enum: ['Open', 'Completed', 'Withdrawn', 'Expired'], default: 'Open', required: true },
  completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', default: null },
  completedByGroup: { type: groupSnapshotSchema, default: null },
  completedAt: { type: Date, default: null },
  withdrawnAt: { type: Date, default: null },
  expiredAt: { type: Date, default: null },
}, { timestamps: true });

// A student may have one open request across all terms. Closing or expiring a
// request releases the index entry without deleting its history.
scheduleSwapRequestSchema.index({ requester: 1 }, {
  unique: true,
  partialFilterExpression: { status: 'Open' },
});
scheduleSwapRequestSchema.index({ academicTerm: 1, status: 1, createdAt: -1 });
scheduleSwapRequestSchema.index({ requester: 1, createdAt: -1 });
scheduleSwapRequestSchema.index({ completedBy: 1, academicTerm: 1 }, { partialFilterExpression: { status: 'Completed' } });
scheduleSwapRequestSchema.index({ academicTerm: 1, status: 1, circleOptIn: 1, reservedCircle: 1 });

export default mongoose.models.ScheduleSwapRequest
  || mongoose.model('ScheduleSwapRequest', scheduleSwapRequestSchema);
