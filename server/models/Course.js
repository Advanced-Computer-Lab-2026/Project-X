import mongoose from 'mongoose';
import {
  COURSE_MAJORS,
  COURSE_TYPES,
  OFFERING_SEASONS,
  isCanonicalCourseCode,
  normalizeCourseCode,
  normalizeCourseCodes,
} from '../../shared/courseCode.js';

const courseSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: [true, 'Course code is required.'],
      trim: true,
      unique: true,
      set: normalizeCourseCode,
      validate: {
        validator: isCanonicalCourseCode,
        message: 'Course code must use an alphabetic prefix, one space, and a numeric course number (for example, CSEN 301).',
      },
    },
    name: { type: String, required: [true, 'Course name is required.'], trim: true },
    creditHours: { type: Number, required: [true, 'Credit hours are required.'], min: [Number.EPSILON, 'Credit hours must be positive.'] },
    type: { type: String, required: [true, 'Course type is required.'], enum: { values: COURSE_TYPES, message: 'Course type must be core, elective, or huma.' } },
    major: { type: String, required: [true, 'Faculty / major is required.'], trim: true, enum: { values: COURSE_MAJORS, message: 'Faculty / major must be CSEN/DMET, CSEN, or DMET.' } },
    recommendedSemester: { type: Number, required: [true, 'Recommended semester is required.'], min: [1, 'Recommended semester must be positive.'], validate: { validator: Number.isInteger, message: 'Recommended semester must be a whole number.' } },
    offeringSeason: { type: String, required: [true, 'Offering season is required.'], trim: true, enum: { values: OFFERING_SEASONS, message: 'Offering season must be fall or spring.' } },
    prerequisites: {
      type: [String],
      default: [],
      set: normalizeCourseCodes,
      validate: {
        validator: (codes) => Array.isArray(codes) && codes.every(isCanonicalCourseCode),
        message: 'Prerequisites must use canonical course codes (for example, CSEN 301).',
      },
    },
  },
  { timestamps: true }
);

export default mongoose.models.Course || mongoose.model('Course', courseSchema);
