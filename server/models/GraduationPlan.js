import mongoose from 'mongoose';

const graduationPlanSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  status: { type: String, enum: ['Draft', 'Submitted', 'Accepted'], default: 'Draft', required: true },
  submissionVersion: { type: Number, default: 0, min: 0 },
  decisions: [{
    _id: false,
    submissionVersion: { type: Number, required: true, min: 0 },
    decision: { type: String, enum: ['Accepted', 'Rejected'], required: true },
    note: { type: String, default: '', required: function () { return this.decision === 'Rejected'; }, trim: true, maxlength: 2000 },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    decidedAt: { type: Date, required: true },
    submission: { type: mongoose.Schema.Types.Mixed, required: true },
    validation: { type: mongoose.Schema.Types.Mixed, default: null },
  }],
  submittedAt: { type: Date, default: null },
  submissionValidation: { type: mongoose.Schema.Types.Mixed, default: null },
  academicYear: { type: String, required: true, match: /^\d{4}-\d{4}$/ },
  assignments: [{
    _id: false,
    courseCode: { type: String, required: true, trim: true, uppercase: true },
    term: { type: String, enum: ['Winter', 'Spring', 'Summer', null], default: null },
  }],
}, { timestamps: true });
graduationPlanSchema.index({ createdBy: 1, student: 1, status: 1, createdAt: -1 });
export default mongoose.models.GraduationPlan || mongoose.model('GraduationPlan', graduationPlanSchema);
