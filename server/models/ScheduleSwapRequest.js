import mongoose from 'mongoose';

export const SWAP_STATUS = Object.freeze({
  OPEN: 'Open',
  COMPLETED: 'Completed',
  WITHDRAWN: 'Withdrawn',
  EXPIRED: 'Expired',
});

const scheduleSwapRequestSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: [true, 'Student reference is required.'],
    },
    academicTerm: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      required: [true, 'Academic term reference is required.'],
    },
    currentGroupNumber: {
      type: String,
      required: [true, 'Current group number is required.'],
      trim: true,
    },
    currentTemplate: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ScheduleTemplate',
    },
    currentSchedule: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'StudentSchedule',
      required: [true, 'Current processed schedule reference is required.'],
    },
    desiredGroupNumbers: {
      type: [String],
      validate: {
        validator(val) {
          return Array.isArray(val) && val.length > 0 && val.every((g) => typeof g === 'string' && g.trim().length > 0);
        },
        message: 'At least one valid desired group number must be selected.',
      },
      required: true,
    },
    desiredTemplates: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'ScheduleTemplate',
      },
    ],
    status: {
      type: String,
      enum: Object.values(SWAP_STATUS),
      default: SWAP_STATUS.OPEN,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: [true, 'Swap request expiration date is required.'],
    },
    completedWith: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      default: null,
    },
    completedAt: {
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

// Enforce single active (Open) swap request per student per academic term
scheduleSwapRequestSchema.index(
  { student: 1, academicTerm: 1 },
  {
    unique: true,
    partialFilterExpression: { status: SWAP_STATUS.OPEN },
  }
);

scheduleSwapRequestSchema.index({ academicTerm: 1, status: 1 });

export const ScheduleSwapRequest =
  mongoose.models.ScheduleSwapRequest ||
  mongoose.model('ScheduleSwapRequest', scheduleSwapRequestSchema);

export default ScheduleSwapRequest;

