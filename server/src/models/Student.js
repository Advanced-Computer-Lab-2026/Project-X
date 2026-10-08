import mongoose from 'mongoose';
import { ROLES, ACCOUNT_STATUS, STUDENT_ROLES } from '../constants/identity.js';

// Keep academic field names used by the existing student records.
const studentSchema = new mongoose.Schema({
  fullName: { type: String, required: true, trim: true },
  email: {
    type: String, required: true, trim: true, lowercase: true, unique: true,
    match: [/^[^\s@]+@student\.guc\.edu\.eg$/, 'Students require an email ending in @student.guc.edu.eg'],
  },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, required: true, enum: STUDENT_ROLES },
  accountStatus: {
    type: String, required: true, enum: Object.values(ACCOUNT_STATUS),
    default: ACCOUNT_STATUS.ACTIVE,
  },
  studentId: { type: String, required: true, trim: true, unique: true },
  type: { type: String, required: true, enum: ['Normal', 'Advising'] },
  gpa: { type: Number, required() { return this.type === 'Advising'; } },
  faculty: { type: String, required: true, trim: true },
  major: { type: String, required: true, enum: ['CS', 'DMET'] },
  semester: { type: Number, required: true },
  standing: {
    type: String, required: true, enum: ['Probation', 'Good Academic Standing'],
  },
  // Existing enrollment field; separate from login accountStatus.
  active: { type: Boolean, required: true },
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  // Values are owned/calculated by scheduling, not by authentication.
  workflowStatus: { type: String, required: true, trim: true },
  blockingStep: { type: String, default: '' },
  advisingReason: { type: String, default: '' },
  pendingRequestType: { type: String, default: '' },
}, {
  timestamps: true,
  toJSON: {
    transform(_document, result) {
      delete result.passwordHash;
      delete result.__v;
      return result;
    },
  },
});

studentSchema.pre('validate', function () {
  if (!this.type || !this.role) return;
  const expectedRole = this.type === 'Advising' ? ROLES.ADVISING_STUDENT : ROLES.NORMAL_STUDENT;
  if (this.role !== expectedRole) this.invalidate('role', 'Student role must match student type.');
});

export const Student = mongoose.models.Student || mongoose.model('Student', studentSchema);
