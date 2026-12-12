import mongoose from 'mongoose';
import './LibraryBook.js';
import './LibraryCopy.js';

// A student borrowing one copy of a book. Dates are campus calendar days ('YYYY-MM-DD').
//   Active          - the student has the book
//   ReturnRequested - the student says they returned it; waiting for an Administrator to confirm
//   Returned        - an Administrator confirmed the return
//   Cancelled       - an Administrator cancelled the booking (for example the copy was not really there)
const libraryLoanSchema = new mongoose.Schema(
  {
    book: { type: mongoose.Schema.Types.ObjectId, ref: 'LibraryBook', required: true },
    copy: { type: mongoose.Schema.Types.ObjectId, ref: 'LibraryCopy', required: true },
    copyNumber: { type: Number, required: true, min: 1 },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    // Snapshots so the Administrator's reports stay readable even if the student record changes later.
    studentName: { type: String, default: '', trim: true },
    studentId: { type: String, default: '', trim: true },
    studentEmail: { type: String, default: '', trim: true },
    bookTitle: { type: String, default: '', trim: true },
    borrowedOn: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    days: { type: Number, required: true, min: 1, max: 3 },
    dueDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: ['Active', 'ReturnRequested', 'Returned', 'Cancelled'], default: 'Active' },
    returnRequestedAt: { type: Date, default: null },
    returnedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    cancelReason: { type: String, trim: true, maxlength: 200, default: '' },
    returnConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // 'Student-reported' = the student said they returned it; 'Admin-received' = the Administrator recorded it directly.
    returnMethod: { type: String, enum: ['Student-reported', 'Admin-received', null], default: null },
    returnDeniedAt: { type: Date, default: null },
    returnDeniedCount: { type: Number, default: 0, min: 0 },
    extensionCount: { type: Number, default: 0, min: 0 },
    // Each reminder is sent at most once; the flag is set atomically before the notification is created.
    reminders: {
      dueTomorrowAt: { type: Date, default: null },
      dueTodayAt: { type: Date, default: null },
      overdueAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

libraryLoanSchema.index({ student: 1, status: 1 });
libraryLoanSchema.index({ book: 1, status: 1 });
libraryLoanSchema.index({ status: 1, dueDate: 1 });
// A student can hold only one loan of the same book at a time.
libraryLoanSchema.index(
  { student: 1, book: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['Active', 'ReturnRequested'] } } }
);

export const LibraryLoan = mongoose.models.LibraryLoan || mongoose.model('LibraryLoan', libraryLoanSchema);
export default LibraryLoan;
