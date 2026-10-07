import mongoose from 'mongoose';

export const STUDENT_TYPES = ['Normal', 'Advising'];
export const MAJORS = ['MET', 'DMET'];
export const STANDINGS = ['Good Academic Standing', 'Probation'];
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

const studentSchema = new mongoose.Schema(
    {
        studentId: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            match: [/^\d{2}-\d{4,5}$/, 'Student ID must use the XX-XXXXX format, for example 64-12345'],
        },
        name: { type: String, required: true, trim: true },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            match: [/^[^\s@]+@student\.guc\.edu\.eg$/, 'Student email must end in @student.guc.edu.eg'],
        },
        type: { type: String, enum: STUDENT_TYPES, required: true },
        faculty: { type: String, default: 'MET' },
        major: { type: String, enum: MAJORS, required: true },
        semester: { type: Number, required: true, min: 1, max: 10 },
        standing: { type: String, enum: STANDINGS, default: 'Good Academic Standing' },
        gpa: { type: Number, min: 0.7, max: 5 },
        active: { type: Boolean, default: true },
        advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        advisingReason: { type: String, enum: ADVISING_REASONS },
        workflowStatus: { type: String, enum: WORKFLOW_STATUSES, default: 'Not Started' },
        blockingStep: { type: String, default: '', trim: true },
        pendingRequestType: { type: String, enum: PENDING_REQUEST_TYPES, default: 'None' },
    preferences: [{
            category: { type: String, enum: PREFERENCE_CATEGORIES, required: true },
            value: { type: String, required: true },
            priority: { type: Number, required: true }
        }],
        preferencesUpdatedAt: { type: Date },
    },
    { timestamps: true }
);

const Student = mongoose.model('Student', studentSchema);

export default Student;
