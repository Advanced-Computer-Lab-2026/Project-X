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

academicTermSchema.pre('validate', function validateDates() {
  const values = ['termStart','termEnd','teachingStart','teachingEnd'].map((field) => this[field]);
  if (values.some((value) => !value || Number.isNaN(value.getTime()))) return;
  if (this.termEnd < this.termStart) this.invalidate('termEnd','Term end must be on or after term start.');
  if (this.teachingEnd < this.teachingStart) this.invalidate('teachingEnd','Teaching end must be on or after teaching start.');
  if (this.teachingStart < this.termStart || this.teachingEnd > this.termEnd) this.invalidate('teachingStart','Teaching dates must fall within the term dates.');
});

export default mongoose.models.AcademicTerm || mongoose.model('AcademicTerm', academicTermSchema);
