import mongoose from 'mongoose';

const slotSnapshotSchema = new mongoose.Schema({
  slotId: { type: mongoose.Schema.Types.ObjectId, required: true },
  type: { type: String, enum: ['Lecture', 'Tutorial', 'Lab'], required: true },
  meetingNumber: { type: Number, min: 1 },
  group: String,
  day: String,
  period: Number,
  startTime: String,
  endTime: String,
  location: String,
}, { _id: false });

const advisingSlotChangeRequestSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  schedule: { type: mongoose.Schema.Types.ObjectId, ref: 'StudentSchedule', required: true },
  offering: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  courseCode: { type: String, required: true, trim: true },
  courseName: { type: String, required: true, trim: true },
  componentType: { type: String, enum: ['Lecture', 'Tutorial', 'Lab'], required: true },
  currentSlotId: { type: mongoose.Schema.Types.ObjectId, required: true },
  currentSlot: { type: slotSnapshotSchema, required: true },
  preferenceNote: { type: String, default: '', trim: true, maxlength: 500 },
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Withdrawn'], default: 'Pending', required: true },
  responseNote: { type: String, default: '', trim: true, maxlength: 1000 },
  replacementSlot: { type: slotSnapshotSchema, default: null },
  respondedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  respondedAt: { type: Date, default: null },
  withdrawnAt: { type: Date, default: null },
}, { timestamps: true });

// Prevent duplicate pending requests for the same assigned slot while allowing
// a later request after the earlier one has been resolved or withdrawn.
advisingSlotChangeRequestSchema.index(
  { schedule: 1, currentSlotId: 1 },
  { unique: true, partialFilterExpression: { status: 'Pending' } },
);
advisingSlotChangeRequestSchema.index({ student: 1, academicTerm: 1, createdAt: -1 });

export default mongoose.models.AdvisingSlotChangeRequest
  || mongoose.model('AdvisingSlotChangeRequest', advisingSlotChangeRequestSchema);
