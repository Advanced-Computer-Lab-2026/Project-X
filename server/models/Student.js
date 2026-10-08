import { Student } from '../src/models/Student.js';

// The Student model itself belongs to the identity team (server/src/models/Student.js).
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
