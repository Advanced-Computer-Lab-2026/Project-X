import mongoose from 'mongoose';

const exitExamRequestSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, immutable: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  courseCode: { type: String, required: true, trim: true, uppercase: true, immutable: true },
  courseName: { type: String, required: true, immutable: true },
  academicYear: { type: String, required: true, match: /^\d{4}-\d{4}$/, immutable: true },
  reason: { type: String, required: true, trim: true, maxlength: 2000, immutable: true },
  graduationPlan: { type: mongoose.Schema.Types.ObjectId, ref: 'GraduationPlan', required: true, immutable: true },
  eligibilityEvidence: { type: mongoose.Schema.Types.Mixed, required: true, immutable: true },
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending', required: true },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  decidedAt: { type: Date, default: null },
  responseNote: { type: String, trim: true, maxlength: 2000, default: '' },
  decisionValidation: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true });

// One active request per student, even if two Advisors submit at the same time.
exitExamRequestSchema.index({ student: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['Pending', 'Approved'] } } });
exitExamRequestSchema.index({ student: 1, requestedBy: 1, createdAt: -1 });

export default mongoose.models.ExitExamRequest || mongoose.model('ExitExamRequest', exitExamRequestSchema);
