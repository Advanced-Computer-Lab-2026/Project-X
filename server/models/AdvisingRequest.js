import mongoose from 'mongoose';

export const REQUEST_TYPES = [
  'Mandatory Course Removal',
  'Extra Hours',
  'Exit Exam',
  'Graduation Plan',
];

export const REQUEST_STATUSES = ['Pending', 'Approved', 'Rejected', 'Withdrawn'];

export const MANDATORY_REMOVAL_REASON_CATEGORIES = [
  'Incorrect Mandatory Designation (First Makeup Eligibility)',
  'Incorrect Mandatory Designation (Second Makeup Eligibility)',
  'Deferral (Completed > 157 Credit Hours)',
  'Deferral (Restricted CS/Math/Physics Course Pair)',
  'Other Academic Justification',
];

const plannedCourseSchema = new mongoose.Schema(
  {
    courseCode: { type: String, trim: true, uppercase: true },
    courseName: { type: String, trim: true },
    creditHours: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

const plannedTermSchema = new mongoose.Schema(
  {
    termName: { type: String, trim: true },
    courses: [plannedCourseSchema],
  },
  { _id: false }
);

const advisingRequestSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
      index: true,
    },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    academicTerm: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      default: null,
      index: true,
    },
    requestType: {
      type: String,
      enum: REQUEST_TYPES,
      default: 'Mandatory Course Removal',
      required: true,
      index: true,
    },
    courseCode: {
      type: String,
      trim: true,
      uppercase: true,
      default: null,
    },
    courseName: {
      type: String,
      trim: true,
      default: '',
    },
    requestedHours: {
      type: Number,
      min: 1,
      max: 12,
      default: null,
    },
    approvedHours: {
      type: Number,
      min: 0,
      default: 0,
    },
    currentAllowedHours: {
      type: Number,
      min: 0,
      default: 0,
    },
    graduationPlan: {
      expectedGraduationTerm: { type: String, trim: true, default: null },
      totalRemainingHours: { type: Number, min: 0, default: 0 },
      termsPlan: [plannedTermSchema],
    },
    reasonCategory: {
      type: String,
      trim: true,
      default: '',
    },
    removalEvidence: {
      completedHours: Number,
      failedCourseCount: Number,
      latestAttempt: { status: String, term: String, academicYear: String, grade: String },
      makeupAttempts: [{ term: String, academicYear: String, status: String, grade: String, _id: false }],
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    status: {
      type: String,
      enum: REQUEST_STATUSES,
      default: 'Pending',
      index: true,
    },
    responseNote: {
      type: String,
      trim: true,
      default: '',
    },
    respondedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    respondedAt: {
      type: Date,
      default: null,
    },
    withdrawnAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

advisingRequestSchema.index({ student: 1, requestType: 1, status: 1 });
advisingRequestSchema.index({ requestedBy: 1, status: 1 });
advisingRequestSchema.index({ status: 1, createdAt: -1 });
advisingRequestSchema.index({ academicTerm: 1, status: 1 });

export const AdvisingRequest =
  mongoose.models.AdvisingRequest ||
  mongoose.model('AdvisingRequest', advisingRequestSchema);

export default AdvisingRequest;
