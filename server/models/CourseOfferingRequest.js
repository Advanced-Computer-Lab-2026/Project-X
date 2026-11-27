import mongoose from 'mongoose';
import './Course.js';
import './AcademicTerm.js';
import './Student.js';
import './User.js';
import './CourseOffering.js';

const schema = new mongoose.Schema({
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  offering: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', default: null },
  status: { type: String, enum: ['Pending', 'Fulfilled'], default: 'Pending', required: true },
  fulfilledAt: { type: Date, default: null },
}, { timestamps: true });

schema.index(
  { course: 1, academicTerm: 1, student: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'Pending' } },
);

export const CourseOfferingRequest = mongoose.models.CourseOfferingRequest
  || mongoose.model('CourseOfferingRequest', schema);

