import mongoose from 'mongoose';

const academicTermSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Term name is required.'], trim: true },
    termStart: { type: Date, required: [true, 'Term start is required.'] },
    termEnd: { type: Date, required: [true, 'Term end is required.'] },
    teachingStart: { type: Date, required: [true, 'Teaching start is required.'] },
    teachingEnd: { type: Date, required: [true, 'Teaching end is required.'] },
    advisingDeadline: { type: Date, required: [true, 'Advising deadline is required.'] },
    swapDeadline: { type: Date, required: [true, 'Whole-schedule swap deadline is required.'] },
  },
  { timestamps: true }
);

export default mongoose.models.AcademicTerm || mongoose.model('AcademicTerm', academicTermSchema);
