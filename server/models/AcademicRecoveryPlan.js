import mongoose from 'mongoose';

const assignmentSchema = new mongoose.Schema({
  courseCode: { type: String, required: true, trim: true, uppercase: true },
  courseName: { type: String, required: true, trim: true },
  creditHours: { type: Number, required: true, min: 0 },
  termId: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  termName: { type: String, required: true, trim: true },
}, { _id: false });

const feedbackSchema = new mongoose.Schema({
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  advisorName: { type: String, required: true, trim: true },
  note: { type: String, required: true, trim: true, maxlength: 2000 },
  idempotencyKey: { type: String, trim: true, maxlength: 64, default: null },
  createdAt: { type: Date, required: true, default: Date.now },
}, { _id: true });

const academicRecoveryPlanSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
  advisorAtShare: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  strategy: { type: String, enum: ['fastest', 'balanced', 'lighter-load'], required: true },
  strategyLabel: { type: String, required: true, trim: true },
  completeness: { type: String, enum: ['Complete', 'Partial'], default: 'Complete', required: true },
  status: { type: String, enum: ['Draft', 'Shared', 'Reviewed'], default: 'Draft', required: true, index: true },
  assignments: { type: [assignmentSchema], required: true },
  explanation: { type: [String], default: [] },
  limitations: { type: [String], default: [] },
  sourceSummary: {
    currentGpa: { type: Number, default: null },
    currentStanding: { type: String, default: null },
    completedCourses: { type: Number, default: 0 },
    completedCreditHours: { type: Number, default: 0 },
    remainingCourses: { type: Number, default: 0 },
    plannedCourses: { type: Number, default: 0 },
    unresolvedCourses: { type: Number, default: 0 },
    sourceFingerprint: { type: String, trim: true, default: null },
    sourceCapturedAt: { type: Date, default: null },
  },
  unresolvedCourses: { type: [new mongoose.Schema({ courseCode: String, courseName: String, reason: String }, { _id: false })], default: [] },
  sharedAt: { type: Date, default: null },
  feedback: { type: [feedbackSchema], default: [] },
}, { timestamps: true });

academicRecoveryPlanSchema.index({ student: 1, createdAt: -1 });
academicRecoveryPlanSchema.index({ advisorAtShare: 1, status: 1, createdAt: -1 });

export default mongoose.models.AcademicRecoveryPlan
  || mongoose.model('AcademicRecoveryPlan', academicRecoveryPlanSchema);
