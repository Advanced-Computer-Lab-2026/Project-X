import { Student } from '../src/models/Student.js';

// Advising uses the same Student model and collection as authentication and the directory.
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
  'Preferred Day',
  'Avoided Day',
  'Preferred Time Range',
  'Avoided Time Range',
  'Preferred Group',
  'Day Off',
  'Note',
];

if (!Student.schema.path('preferences')) {
  Student.schema.add({
    preferences: [{
      category: { type: String, enum: PREFERENCE_CATEGORIES, required: true },
      value: { type: String, required: true },
      priority: { type: Number, required: true },
    }],
    preferencesUpdatedAt: { type: Date },
  });
}

export default Student;
