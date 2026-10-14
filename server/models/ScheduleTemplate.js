import mongoose from 'mongoose';
import { MAJORS } from './Student.js';

const scheduleTemplateSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true },
        description: { type: String, trim: true },
        major: { type: String, enum: MAJORS },
        semester: { type: Number, min: 1, max: 12 },
        groupNumber: { type: String, trim: true },
        published: { type: Boolean, default: false },
        revision: { type: Number, default: 0 },
        academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
    },
    { timestamps: true }
);

// Compound unique constraint: name must be unique within a specific academic term
scheduleTemplateSchema.index({ academicTerm: 1, name: 1 }, { unique: true });
scheduleTemplateSchema.index({ academicTerm: 1, major: 1, semester: 1, groupNumber: 1 }, {
    unique: true, partialFilterExpression: { major: { $type: 'string' }, semester: { $type: 'number' }, groupNumber: { $type: 'string' } },
});

const ScheduleTemplate = mongoose.model('ScheduleTemplate', scheduleTemplateSchema);

export default ScheduleTemplate;
