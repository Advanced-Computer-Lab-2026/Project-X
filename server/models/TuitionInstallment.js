import mongoose from 'mongoose';
import { validateInstallmentDates } from '../services/installmentDates.js';

// Req 92: the tuition installment calendar that "Defer to next installment" points at. Rows are created only by
// server/seed/seedTuitionInstallments.js. Tuition amounts are intentionally NOT stored.
const tuitionInstallmentSchema = new mongoose.Schema({
  academicYear: { type: String, required: true, trim: true, match: /^\d{4}\/\d{4}$/ },
  semester: { type: String, required: true, enum: ['Winter', 'Spring'] },
  number: { type: Number, required: true, enum: [1, 2] },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', default: null },
  windowOpensAt: { type: Date, required: true },
  windowClosesAt: { type: Date, required: true },
  deadline: { type: Date, required: true, index: true },
  label: { type: String, required: true, trim: true },
}, { timestamps: true });

tuitionInstallmentSchema.index({ academicYear: 1, semester: 1, number: 1 }, { unique: true });

tuitionInstallmentSchema.pre('validate', function checkDates() {
  if (!this.windowOpensAt || !this.windowClosesAt || !this.deadline) return;
  try {
    validateInstallmentDates(this);
  } catch (error) {
    this.invalidate('windowOpensAt', error.message);
  }
});

export const TuitionInstallment = mongoose.models.TuitionInstallment || mongoose.model('TuitionInstallment', tuitionInstallmentSchema);
export default TuitionInstallment;
