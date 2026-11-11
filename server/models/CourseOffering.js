import mongoose from 'mongoose';
import './Course.js';
import './AcademicTerm.js';
import './User.js';

const slotSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['Lecture', 'Tutorial', 'Lab'],
      required: [true, 'Slot type is required.'],
    },
    day: {
      type: String,
      enum: ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'],
      required: [true, 'Day of week is required.'],
    },
    period: {
      type: Number,
      required: [true, 'Period number (1-5) is required.'],
      min: 1,
      max: 5,
    },
    location: {
      type: String,
      required: [true, 'Location / Room / Hall is required.'],
      trim: true,
    },
    group: {
      type: String,
      default: 'All',
      trim: true,
    },
    meetingNumber: { type: Number, min: 1 },
    optionNumber: { type: Number, min: 1 },
    instructor: {
      type: String,
      default: '',
      trim: true,
    },
    capacity: {
      type: Number,
      default: 30,
      min: [1, 'Slot capacity must be at least 1.'],
    },
    enrolledCount: {
      type: Number,
      default: 0,
      min: [0, 'Slot enrolled count cannot be negative.'],
    },
    startTime: {
      type: String,
      trim: true,
    },
    endTime: {
      type: String,
      trim: true,
    },
  },
  { _id: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

slotSchema.virtual('remainingCapacity').get(function () {
  return Math.max(0, this.capacity - (this.enrolledCount || 0));
});

const courseOfferingSchema = new mongoose.Schema(
  {
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: [true, 'Course reference is required.'],
    },
    academicTerm: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      required: [true, 'Academic Term reference is required.'],
    },
    status: {
      type: String,
      enum: ['Open', 'Closed', 'Cancelled', 'Draft'],
      default: 'Open',
    },
    capacity: {
      type: Number,
      required: [true, 'Total course offering capacity is required.'],
      default: 60,
      min: [1, 'Capacity must be at least 1.'],
    },
    enrolledCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    coordinator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    instructors: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    instructorNames: [{ type: String, trim: true }],
    teachingAssistants: [
      {
        type: String,
        trim: true,
      },
    ],
    eligibleMajors: [
      {
        type: String,
        trim: true,
      },
    ],
    eligibleSemesters: [
      {
        type: Number,
      },
    ],
    eligibleCohorts: [{
      _id: false,
      major: { type: String, enum: ['CS', 'DMET'], required: true },
      semester: { type: Number, min: 1, max: 10, required: true },
    }],
    scheduleSlots: [slotSchema],
    notes: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { timestamps: true, optimisticConcurrency: true }
);

// Prevent duplicate offerings for the same course in the same term
courseOfferingSchema.index({ course: 1, academicTerm: 1 }, { unique: true });

export default mongoose.models.CourseOffering || mongoose.model('CourseOffering', courseOfferingSchema);
