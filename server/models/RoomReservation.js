import mongoose from 'mongoose';
import './AcademicTerm.js';
import './Student.js';

const instructorProofSchema = new mongoose.Schema(
  {
    fileName: { type: String, required: true, trim: true, maxlength: 200 },
    mimeType: {
      type: String,
      required: true,
      enum: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'],
    },
    sizeBytes: { type: Number, required: true, min: 1, max: 2 * 1024 * 1024 },
    dataBase64: { type: String, required: true, select: false },
  },
  { _id: false }
);

const roomReservationSchema = new mongoose.Schema(
  {
    academicTerm: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      required: [true, 'Academic term is required.'],
    },
    roomCode: {
      type: String,
      required: [true, 'Room code is required.'],
      trim: true,
      uppercase: true,
    },
    building: {
      type: String,
      enum: ['A', 'B', 'C', 'D'],
      required: [true, 'Building (A, B, C, or D) is required.'],
    },
    branch: {
      type: Number,
      enum: [2, 3, 4, 5, 6, 7],
      required: [true, 'Building branch (2-7) is required.'],
    },
    day: {
      type: String,
      enum: ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'],
      required: [true, 'Day of week is required.'],
    },
    period: {
      type: Number,
      required: [true, 'Time slot period (1-5) is required.'],
      min: 1,
      max: 5,
    },
    startTime: { type: String, required: true, trim: true },
    endTime: { type: String, required: true, trim: true },
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: [true, 'Student reference is required.'],
    },
    studentName: { type: String, default: '', trim: true },
    studentId: { type: String, default: '', trim: true },
    reason: {
      type: String,
      enum: ['Studying', 'Meeting'],
      required: [true, 'Reservation reason (Studying or Meeting) is required.'],
    },
    attendeesCount: {
      type: Number,
      required: true,
      min: [1, 'At least 1 student must be present.'],
      max: [10, 'Maximum room capacity is 10 students.'],
      default: 1,
    },
    cost: {
      type: Number,
      default: 0,
      min: 0,
      max: 0,
    },
    instructorProof: {
      type: instructorProofSchema,
      default: null,
    },
    status: {
      type: String,
      enum: ['Active', 'Cancelled'],
      default: 'Active',
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

roomReservationSchema.index({ academicTerm: 1, roomCode: 1, day: 1, period: 1, status: 1 });
roomReservationSchema.index({ academicTerm: 1, student: 1, day: 1, period: 1, status: 1 });

const RoomReservation = mongoose.model('RoomReservation', roomReservationSchema);

export default RoomReservation;
