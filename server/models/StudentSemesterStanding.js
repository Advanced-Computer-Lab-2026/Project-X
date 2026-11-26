import mongoose from 'mongoose';

export const QUALIFYING_SEMESTERS = Object.freeze(['Winter', 'Spring']);
export const ACADEMIC_STANDING_VALUES = Object.freeze(['Probation', 'Good Academic Standing']);

const correctionSchema = new mongoose.Schema({
  revision: { type: Number, required: true, min: 2 },
  previousGpa: { type: Number, required: true },
  previousStanding: { type: String, enum: ACADEMIC_STANDING_VALUES, required: true },
  correctedAt: { type: Date, required: true },
  correctedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reason: { type: String, required: true, trim: true, maxlength: 500 },
}, { _id: false });

const studentSemesterStandingSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, immutable: true },
  academicYear: { type: String, required: true, match: /^\d{4}-\d{4}$/ },
  semester: { type: String, enum: QUALIFYING_SEMESTERS, required: true },
  academicPeriodKey: { type: String, required: true, immutable: true },
  periodSequence: { type: Number, required: true, immutable: true },
  officialGpa: { type: Number, required: true, min: 0, validate: Number.isFinite },
  standing: { type: String, enum: ACADEMIC_STANDING_VALUES, required: true },
  finalizedAt: { type: Date, required: true, immutable: true },
  finalizedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  provenance: {
    source: { type: String, enum: ['ADMIN_FINALIZATION'], required: true, default: 'ADMIN_FINALIZATION' },
    reference: { type: String, trim: true, maxlength: 120, default: '' },
  },
  revision: { type: Number, required: true, min: 1, default: 1 },
  corrections: { type: [correctionSchema], default: [] },
}, { timestamps: true });

studentSemesterStandingSchema.pre('validate', function validateStanding() {
  const match = /^(\d{4})-(\d{4})$/.exec(this.academicYear || '');
  if (match && Number(match[2]) !== Number(match[1]) + 1) {
    this.invalidate('academicYear', 'Academic year must contain consecutive years.');
  }
  if (match && this.semester) {
    const seasonIndex = this.semester === 'Spring' ? 1 : 0;
    const expectedKey = `${this.academicYear}:${this.semester}`;
    const expectedSequence = Number(match[1]) * 2 + seasonIndex;
    if (this.academicPeriodKey !== expectedKey) this.invalidate('academicPeriodKey', 'Academic period identity does not match the year and semester.');
    if (this.periodSequence !== expectedSequence) this.invalidate('periodSequence', 'Academic period sequence does not match the year and semester.');
  }
  if (Number.isFinite(this.officialGpa)) {
    const expected = this.officialGpa >= 3.7 ? 'Probation' : 'Good Academic Standing';
    if (this.standing !== expected) this.invalidate('standing', 'Standing must be derived from the official GPA.');
  }
});

studentSemesterStandingSchema.index({ student: 1, academicPeriodKey: 1 }, { unique: true });
studentSemesterStandingSchema.index({ student: 1, periodSequence: 1 });

export const StudentSemesterStanding = mongoose.models.StudentSemesterStanding
  || mongoose.model('StudentSemesterStanding', studentSemesterStandingSchema);
export default StudentSemesterStanding;
