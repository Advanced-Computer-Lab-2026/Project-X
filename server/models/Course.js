import mongoose from 'mongoose';

const courseSchema = new mongoose.Schema(
  {
    code: { type: String, required: [true, 'Course code is required.'], trim: true, uppercase: true, unique: true },
    name: { type: String, required: [true, 'Course name is required.'], trim: true },
    creditHours: { type: Number, required: [true, 'Credit hours are required.'], min: [Number.EPSILON, 'Credit hours must be positive.'] },
    type: { type: String, required: [true, 'Course type is required.'], enum: { values: ['core', 'elective', 'huma'], message: 'Course type must be core, elective, or huma.' } },
    major: { type: String, required: [true, 'Faculty / major is required.'], trim: true },
    recommendedSemester: { type: Number, required: [true, 'Recommended semester is required.'], min: [1, 'Recommended semester must be positive.'], validate: { validator: Number.isInteger, message: 'Recommended semester must be a whole number.' } },
    offeringSeason: { type: String, required: [true, 'Offering season is required.'], trim: true },
    prerequisites: { type: [String], default: [], set: (codes) => codes.map((code) => code.trim().toUpperCase()) },
  },
  { timestamps: true }
);

export default mongoose.models.Course || mongoose.model('Course', courseSchema);
