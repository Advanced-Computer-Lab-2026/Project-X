import mongoose from 'mongoose';

const studentScheduleSchema = new mongoose.Schema(
    {
        student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
        template: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleTemplate', required: true },
        academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
    },
    { timestamps: true }
);

// Compound unique constraint: a student can only have one schedule per academic term
studentScheduleSchema.index({ student: 1, academicTerm: 1 }, { unique: true });

const StudentSchedule = mongoose.model('StudentSchedule', studentScheduleSchema);

export default StudentSchedule;
