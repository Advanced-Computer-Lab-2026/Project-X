import mongoose from 'mongoose';

const courseSchema = new mongoose.Schema(
  {
    code: { type: String, required: [true, 'Course code is required.'], trim: true, uppercase: true, unique: true },
    name: { type: String, required: [true, 'Course name is required.'], trim: true },
    creditHours: { type: Number, required: [true, 'Credit hours are required.'], min: [0.5, 'Credit hours must be positive.'] },
    type: { type: String, required: [true, 'Course type is required.'], enum: ['core', 'elective', 'huma'] },
    major: { type: String, required: [true, 'Faculty / major is required.'], trim: true },
    recommendedSemester: { type: Number, required: [true, 'Recommended semester is required.'], min: [1, 'Recommended semester must be positive.'] },
    offeringSeason: { type: String, required: [true, 'Offering season is required.'], trim: true },
    prerequisites: { type: [String], default: [] },
  },
  { timestamps: true }
);

export default mongoose.models.Course || mongoose.model('Course', courseSchema);
