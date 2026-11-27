import mongoose from 'mongoose';
import { passwordResetFields } from './passwordResetFields.js';
import { isAllowedIdentityEmail } from '../config/identityEmail.js';
import { ROLES, ACCOUNT_STATUS, STUDENT_ROLES } from '../constants/identity.js';

// Keep academic field names used by the existing student records.
const studentSchema = new mongoose.Schema({
  ...passwordResetFields,
  fullName: { type: String, required: true, trim: true },
  email: {
    type: String, required: true, trim: true, lowercase: true, unique: true,
    validate: { validator(value) { return isAllowedIdentityEmail(value, true, this.role); },
      message: 'Students require an email ending in @student.guc.edu.eg' },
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
  workflowStatus: { type: String, required: true },
  // Internal write fence: request changes and schedule processing increment this
  // in the same transaction so concurrent creation cannot race past readiness.
  workflowRevision: { type: Number, default: 0, min: 0, select: false },
}, {
  timestamps: true,
  toJSON: {
    transform(_document, result) {
      delete result.passwordHash;
      delete result.passwordReset;
      delete result.authVersion;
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

// The Student model itself belongs to the identity team.
// This file only adds the advising fields that model does not have yet, so there is
// still one model for the students collection.
export const MAJORS = Student.schema.path('major').enumValues;
export const ADVISING_REASONS = [
    'Probation',
    'More than two failed courses',
    'Unattended courses',
    'Undeclared CS/DMET major',
    'Transfer student',
];
export const WORKFLOW_STATUSES = [
    'Not Started',
    'Draft',
    'Ready for Student Review',
    'Change Request Pending',
    'Pending Approval',
    'Awaiting Payment Choice',
    'Deferred to Next Installment',
    'Ready to Process',
    'Processed',
    'Reopened',
];
export const PENDING_REQUEST_TYPES = [
    'None',
    'Slot Change',
    'Mandatory Course Removal',
    'Extra Hours',
    'Exit Exam',
    'Graduation Plan',
];
export const PREFERENCE_CATEGORIES = [
    'Preferred Day', 'Avoided Day', 'Preferred Time Range',
    'Avoided Time Range', 'Preferred Group', 'Day Off', 'Note'
];

if (!Student.schema.path('advisingReason')) {
    Student.schema.add({
        advisingReason: { type: String, enum: ADVISING_REASONS },
        blockingStep: { type: String, default: '', trim: true },
        pendingRequestType: { type: String, enum: PENDING_REQUEST_TYPES, default: 'None' },
        preferences: [{
            category: { type: String, enum: PREFERENCE_CATEGORIES, required: true },
            value: { type: String, required: true },
            priority: { type: Number, required: true }
        }],
        preferencesUpdatedAt: { type: Date },
    });
}

export default Student;
