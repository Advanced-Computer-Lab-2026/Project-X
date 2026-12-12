import mongoose from 'mongoose';
import { LIBRARY_FIELDS } from '../services/libraryRules.js';

// A title in the campus library. Physical copies live in LibraryCopy so each one can be borrowed independently.
const libraryBookSchema = new mongoose.Schema(
  {
    title: { type: String, required: [true, 'Book title is required.'], trim: true, maxlength: 200 },
    author: { type: String, required: [true, 'Author is required.'], trim: true, maxlength: 200 },
    field: { type: String, required: [true, 'Field is required.'], enum: LIBRARY_FIELDS },
    // Course codes (for example "CSEN 701") this book is a reading for. Empty for general reading.
    courses: { type: [String], default: [] },
    isbn: { type: String, trim: true, maxlength: 30, default: '' },
    publisher: { type: String, trim: true, maxlength: 120, default: '' },
    year: { type: Number, min: 1400, max: 2100, default: null },
    description: { type: String, trim: true, maxlength: 600, default: '' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

libraryBookSchema.index({ title: 1, author: 1 }, { unique: true });
libraryBookSchema.index({ active: 1, field: 1 });
libraryBookSchema.index({ active: 1, courses: 1 });

export const LibraryBook = mongoose.models.LibraryBook || mongoose.model('LibraryBook', libraryBookSchema);
export default LibraryBook;
