import mongoose from 'mongoose';

const groupSchema = new mongoose.Schema({
  templateId: { type: mongoose.Schema.Types.ObjectId, required: true },
  name: { type: String, required: true },
  groupNumber: { type: String, required: true },
}, { _id: false });

const participantSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  request: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleSwapRequest', required: true },
  schedule: { type: mongoose.Schema.Types.ObjectId, ref: 'StudentSchedule', required: true },
  fingerprint: { type: String, required: true },
  sourceGroup: { type: groupSchema, required: true },
  destinationGroup: { type: groupSchema, required: true },
  // An immutable copy of the timetable this participant has reviewed.
  destinationCourses: { type: [mongoose.Schema.Types.Mixed], required: true },
  acceptedAt: { type: Date, default: null },
}, { _id: false });

const schema = new mongoose.Schema({
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  participants: { type: [participantSchema], validate: value => value.length === 3 },
  status: { type: String, enum: ['Awaiting confirmations', 'Completed', 'Declined', 'Expired', 'Invalidated'], default: 'Awaiting confirmations' },
  expiresAt: { type: Date, required: true },
  completedAt: Date,
  closedReason: String,
  revision: { type: Number, default: 0 },
}, { timestamps: true });
schema.index({ 'participants.student': 1, academicTerm: 1, createdAt: -1 });
schema.index({ status: 1, expiresAt: 1 });

export default mongoose.models.ScheduleSwapCircle || mongoose.model('ScheduleSwapCircle', schema);
