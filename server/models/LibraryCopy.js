import mongoose from 'mongoose';
import './LibraryBook.js';

// One physical copy of a book. Its status changes only through atomic conditional updates,
// so two students can never take the same copy.
//   Available - on the shelf
//   OnLoan    - with a student (or waiting for the Administrator to confirm its return)
//   Reserved  - returned, and held for the student at the front of the waiting list until reservedUntil
//   Unavailable - the Administrator found the copy is not physically there; it stays out until restored
//   Withdrawn   - the Administrator took the copy out of circulation (kept in the library, under repair, ...)
const libraryCopySchema = new mongoose.Schema(
  {
    book: { type: mongoose.Schema.Types.ObjectId, ref: 'LibraryBook', required: true },
    copyNumber: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ['Available', 'OnLoan', 'Reserved', 'Unavailable', 'Withdrawn'], default: 'Available' },
    reservedFor: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', default: null },
    reservedUntil: { type: Date, default: null },
    unavailableReason: { type: String, trim: true, maxlength: 200, default: '' },
    withdrawnReason: { type: String, trim: true, maxlength: 200, default: '' },
    // A copy that is on loan when it is withdrawn leaves circulation as soon as it is returned.
    withdrawAfterReturn: { type: Boolean, default: false },
    // Withdrawn copies stay in the collection so loan history keeps pointing at them.
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

libraryCopySchema.index({ book: 1, copyNumber: 1 }, { unique: true });
libraryCopySchema.index({ book: 1, status: 1, active: 1 });

export const LibraryCopy = mongoose.models.LibraryCopy || mongoose.model('LibraryCopy', libraryCopySchema);
export default LibraryCopy;
