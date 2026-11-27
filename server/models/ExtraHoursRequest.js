import mongoose from 'mongoose';

const extraCourseItemSchema = new mongoose.Schema(
  {
    courseCode: { type: String, required: true, trim: true, uppercase: true },
    courseName: { type: String, trim: true, default: '' },
    creditHours: { type: Number, required: true, min: 1 },
    isRepeated: { type: Boolean, default: false },
    pricePerHour: { type: Number, required: true, min: 0 }, // 1000 for repeated, 800 for new
    subtotal: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const eligibilityChecksSchema = new mongoose.Schema(
  {
    isProbation: { type: Boolean, default: false },
    standardAllowance: { type: Number, default: 0 },
    maxAllowedExtra: { type: Number, default: 0 },
    totalHours: { type: Number, default: 0 },
    eligible: { type: Boolean, default: true },
    remarks: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

// Reqs 90-96: append-only history of everything that happened to a request (never edited, never removed).
const statusHistoryItemSchema = new mongoose.Schema(
  {
    status: { type: String, required: true, trim: true },
    at: { type: Date, default: Date.now },
    actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
    actorRole: { type: String, trim: true, default: '' },
    note: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const extraHoursRequestSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
      index: true,
    },
    advisor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    academicTerm: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      required: true,
      index: true,
    },
    courses: {
      type: [extraCourseItemSchema],
      validate: {
        validator: (v) => Array.isArray(v) && v.length > 0,
        message: 'At least one course must be specified for extra hours.',
      },
    },
    requestedHours: {
      type: Number,
      required: true,
      min: 1,
      max: 12,
    },
    standardAllowance: {
      type: Number,
      required: true,
      min: 0,
    },
    totalHours: {
      type: Number,
      required: true,
      min: 0,
      max: 34,
    },
    graduatingWithinOneYear: {
      type: Boolean,
      default: false,
    },
    eligibilityChecks: {
      type: eligibilityChecksSchema,
      required: true,
    },
    itemizedCost: {
      type: [extraCourseItemSchema],
      required: true,
    },
    totalCost: {
      type: Number,
      required: true,
      min: 0,
    },
    reason: {
      type: String,
      trim: true,
      default: '',
    },
    coordinatorDecision: {
      type: String,
      enum: ['Pending', 'Approved', 'Rejected'],
      default: 'Pending',
      index: true,
    },
    responseNote: {
      type: String,
      trim: true,
      default: '',
    },
    coordinator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    decidedAt: {
      type: Date,
      default: null,
    },
    withdrawnAt: { type: Date, default: null },
    withdrawnBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    settlementOption: {
      type: String,
      enum: ['None', 'Next Installment', 'Immediate Payment', 'Wallet'],
      default: 'None',
      index: true,
    },
    settlementStatus: {
      type: String,
      enum: ['Unsettled', 'Pending', 'Deferred', 'Settled', 'Failed', 'Cancelled', 'Refunded'],
      default: 'Unsettled',
      index: true,
    },
    settledAt: {
      type: Date,
      default: null,
    },
    statusHistory: {
      type: [statusHistoryItemSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

extraHoursRequestSchema.index({ student: 1, academicTerm: 1, coordinatorDecision: 1 });
extraHoursRequestSchema.index({ academicTerm: 1, coordinatorDecision: 1 });
extraHoursRequestSchema.index({ advisor: 1, coordinatorDecision: 1 });

export const ExtraHoursRequest =
  mongoose.models.ExtraHoursRequest ||
  mongoose.model('ExtraHoursRequest', extraHoursRequestSchema);

export default ExtraHoursRequest;
