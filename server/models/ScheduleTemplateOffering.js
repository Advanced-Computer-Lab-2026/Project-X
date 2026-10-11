import mongoose from 'mongoose';

const scheduleTemplateOfferingSchema = new mongoose.Schema(
    {
        template: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleTemplate', required: true, index: true },
        courseOffering: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
        slotIds: [{ type: mongoose.Schema.Types.ObjectId }],
    }
);

// Prevent duplicate courses within the same template
scheduleTemplateOfferingSchema.index({ template: 1, courseOffering: 1 }, { unique: true });

const ScheduleTemplateOffering = mongoose.model('ScheduleTemplateOffering', scheduleTemplateOfferingSchema);

export default ScheduleTemplateOffering;
