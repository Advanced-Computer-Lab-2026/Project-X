import mongoose from 'mongoose';

const courseSchema = new mongoose.Schema(
  {
    code: { type: String, required: [true, 'Course code is required.'], trim: true, uppercase: true, unique: true },
    name: { type: String, required: [true, 'Course name is required.'], trim: true },
    // The catalogue uses the curriculum sheet's Total Hours value for course credit hours.
    // The lecture/tutorial/lab breakdown remains separately available as contactHours.
    creditHours: { type: Number, min: [Number.EPSILON, 'Credit hours must be positive.'], default: null },
    contactHours: {
      lecture: { type: Number, min: 0, default: null },
      tutorial: { type: Number, min: 0, default: null },
      lab: { type: Number, min: 0, default: null },
      total: { type: Number, min: 0, required: false },
    },
    type: { type: String, enum: { values: ['core', 'elective', 'huma'], message: 'Course type must be core, elective, or huma.' }, default: null },
    major: { type: String, trim: true, default: null },
    recommendedSemester: { type: Number, min: [1, 'Recommended semester must be positive.'], validate: { validator: (value) => value == null || Number.isInteger(value), message: 'Recommended semester must be a whole number.' }, default: null },
    offeringSeason: { type: String, trim: true, default: null },
    prerequisites: { type: [String], default: [], set: (codes) => codes.map((code) => code.trim().toUpperCase()) },
    // Placements describe availability. Flexible courses are not compulsory in every listed semester.
    curriculumTiming: { type: String, enum: ['Fixed', 'Flexible'], default: 'Fixed' },
    curriculumPlacements: [{ semester: { type: Number, min: 1, max: 10, required: true }, scope: { type: String, enum: ['Common', 'CS', 'DMET'], required: true }, worksheetRow: { type: Number, min: 1, required: true } }],
    curriculumSource: { workbook: { type: String, trim: true }, sheet: { type: String, trim: true }, worksheetRows: [{ type: Number, min: 1 }] },
    curriculumFlags: [{ type: String, trim: true }],
    curriculumOnly: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.models.Course || mongoose.model('Course', courseSchema);
