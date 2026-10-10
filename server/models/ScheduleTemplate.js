import mongoose from 'mongoose';

const scheduleTemplateSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true },
        description: { type: String, trim: true },
        academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
    },
    { timestamps: true }
);

// Compound unique constraint: name must be unique within a specific academic term
scheduleTemplateSchema.index({ academicTerm: 1, name: 1 }, { unique: true });

const ScheduleTemplate = mongoose.model('ScheduleTemplate', scheduleTemplateSchema);

export default ScheduleTemplate;
