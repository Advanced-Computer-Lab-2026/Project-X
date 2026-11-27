import mongoose from 'mongoose';

export const COURSE_STATUSES = ['passed', 'failed', 'unattended'];
// FR55: a transcript year also holds first and second make-up exam results.
export const TERMS = ['Winter', 'Spring', 'Summer', 'First-Makeup', 'Second-Makeup'];

// One document per student per course attempt. Shared by the mandatory-course
// candidates (FR61) and the academic history / transcript views (FR54-56).
const courseRecordSchema = new mongoose.Schema(
    {
        student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
        courseCode: { type: String, required: true, trim: true, uppercase: true },
        courseName: { type: String, required: true, trim: true },
        creditHours: { type: Number, required: true, min: 0 },
        semester: { type: Number, min: 1, max: 10 },
        academicYear: { type: String, required: true, match: [/^\d{4}-\d{4}$/, 'Academic year must look like 2025-2026'] },
        term: { type: String, enum: TERMS, required: true },
        status: { type: String, enum: COURSE_STATUSES, required: true },
        grade: { type: String, default: null, trim: true },
        // Exception to mandatory scheduling only; does not award credit or waive graduation requirements.
        removalApproved: { type: Boolean, default: false },
    },
    { timestamps: true }
);

courseRecordSchema.index({ student: 1, courseCode: 1, academicYear: 1, term: 1 }, { unique: true });

const CourseRecord = mongoose.model('CourseRecord', courseRecordSchema);

export default CourseRecord;
