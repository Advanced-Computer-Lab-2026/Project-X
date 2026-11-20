import mongoose from 'mongoose';

const REQUEST_TYPES = [
  'Mandatory Course Removal',
  'Extra Hours',
  'Exit Exam',
  'Graduation Plan',
];

const REQUEST_STATUSES = ['Pending', 'Approved', 'Rejected', 'Withdrawn'];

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
    academicTerm: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      required: true,
      index: true,
    },
    requestType: {
      type: String,
      enum: REQUEST_TYPES,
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
    reason: {
      type: String,
      required: true,
      trim: true,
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

advisingRequestSchema.index({ student: 1, academicTerm: 1, requestType: 1, status: 1 });
advisingRequestSchema.index({ academicTerm: 1, status: 1 });

export const AdvisingRequest =
  mongoose.models.AdvisingRequest ||
  mongoose.model('AdvisingRequest', advisingRequestSchema);

export default AdvisingRequest;
