import mongoose from 'mongoose';
import './LibraryBook.js';
import './LibraryCopy.js';

// A student waiting for a book whose copies are all out.
//   Waiting - in line
//   Offered - a copy is held for the student until offerExpiresAt (30 minutes)
//   Claimed - the student took the offered copy
//   Expired - the offer ran out; the copy moved to the next student or back on the shelf
//   Left    - the student left the line, or borrowed the book another way
const libraryWaitlistEntrySchema = new mongoose.Schema(
  {
    book: { type: mongoose.Schema.Types.ObjectId, ref: 'LibraryBook', required: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    status: { type: String, enum: ['Waiting', 'Offered', 'Claimed', 'Expired', 'Left'], default: 'Waiting' },
    joinedAt: { type: Date, default: Date.now },
    offeredAt: { type: Date, default: null },
    offerExpiresAt: { type: Date, default: null },
    copy: { type: mongoose.Schema.Types.ObjectId, ref: 'LibraryCopy', default: null },
    // Set when an Administrator cancelled the student's booking and moved them to the front of the line.
    priority: { type: Boolean, default: false },
  },
  { timestamps: true }
);

libraryWaitlistEntrySchema.index({ book: 1, status: 1, joinedAt: 1 });
libraryWaitlistEntrySchema.index({ status: 1, offerExpiresAt: 1 });
// A student can be in the line for one book only once at a time.
libraryWaitlistEntrySchema.index(
  { student: 1, book: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['Waiting', 'Offered'] } } }
);

export const LibraryWaitlistEntry =
  mongoose.models.LibraryWaitlistEntry || mongoose.model('LibraryWaitlistEntry', libraryWaitlistEntrySchema);
export default LibraryWaitlistEntry;
