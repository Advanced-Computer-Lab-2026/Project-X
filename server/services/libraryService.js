// Campus library: borrowing, returning, extending and the waiting list.
//
// All state changes use atomic conditional updates (a copy is only taken if it is still Available,
// an offer is only claimed if it is still Offered and unexpired, ...), so two students can never take
// the same copy and a late request can never overwrite a newer one.
//
// The service is built by a factory so tests can inject in-memory models and a fake clock.
import { LibraryBook } from '../models/LibraryBook.js';
import { LibraryCopy } from '../models/LibraryCopy.js';
import { LibraryLoan } from '../models/LibraryLoan.js';
import { LibraryWaitlistEntry } from '../models/LibraryWaitlistEntry.js';
import { Student } from '../models/Student.js';
import { User } from '../models/User.js';
import Course from '../models/Course.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { createNotification } from './notificationService.js';
import {
  HOLDING_LOAN_STATUSES,
  LIBRARY_FIELDS,
  LibraryError,
  MAX_ACTIVE_LOANS,
  MAX_LOAN_DAYS,
  MAX_QUEUE_LENGTH,
  OFFER_MINUTES,
  OFFER_MS,
  STUDENT_ID_PATTERN,
  addDays,
  dateKey,
  daysLeft,
  dueDateFor,
  escapeRegex,
  isOverdue,
  normalizeCourseCode,
  reminderKindFor,
  summarizeBook,
  validateExtension,
  validateLoanDays,
} from './libraryRules.js';

const plain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc);
const idOf = (value) => String(value?._id ?? value);
const QUEUE_STATUSES = ['Waiting', 'Offered'];
const MAX_COPIES = 10;
const REMINDER_FLAG = {
  dueTomorrow: 'reminders.dueTomorrowAt',
  dueToday: 'reminders.dueTodayAt',
  overdue: 'reminders.overdueAt',
};

const fmtDate = (key) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const inDays = (n) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

async function defaultStudentCourseCodes(studentId) {
  const schedules = await StudentSchedule.find({ student: studentId }).sort({ updatedAt: -1 }).lean();
  const withCourses = schedules.find((schedule) => (schedule.courses || []).length > 0);
  const codes = (withCourses?.courses || []).map((course) => normalizeCourseCode(course.courseCode)).filter(Boolean);
  return [...new Set(codes)];
}

export function createLibraryService(overrides = {}) {
  const deps = {
    Book: LibraryBook,
    Copy: LibraryCopy,
    Loan: LibraryLoan,
    Waitlist: LibraryWaitlistEntry,
    Student,
    User,
    Course,
    notify: createNotification,
    getStudentCourseCodes: defaultStudentCourseCodes,
    ...overrides,
  };
  const { Book, Copy, Loan, Waitlist } = deps;
  let lastMaintenance = 0;

  // ---------------------------------------------------------------- notifications
  async function notifyStudent(studentId, type, title, message, relatedEntityId = null) {
    try {
      await deps.notify({ recipientId: studentId, recipientModel: 'Student', type, title, message, relatedEntityId });
    } catch (error) {
      console.error('Library notification failed:', error.message);
    }
  }

  async function notifyAdministrators(type, title, message, relatedEntityId = null) {
    try {
      const admins = await deps.User.find({ role: 'ADMINISTRATOR', accountStatus: 'ACTIVE' }).lean();
      await Promise.all(
        admins.map((admin) =>
          deps.notify({ recipientId: admin._id, recipientModel: 'User', type, title, message, relatedEntityId })
        )
      );
    } catch (error) {
      console.error('Library notification failed:', error.message);
    }
  }

  // ---------------------------------------------------------------- queue and copies
  // A copy just came back (or was released): offer it to the first student in line, or put it on the shelf.
  async function releaseCopy(copyId, bookId, now) {
    // A copy the Administrator withdrew while it was on loan leaves circulation now instead of going back on the shelf.
    const returning = await Copy.findOne({ _id: copyId }).lean();
    if (returning?.withdrawAfterReturn) {
      await Copy.updateOne(
        { _id: copyId },
        { $set: { status: 'Withdrawn', withdrawAfterReturn: false, reservedFor: null, reservedUntil: null } }
      );
      return null;
    }
    for (let guard = 0; guard < 20; guard += 1) {
      const next = await Waitlist.findOne({ book: bookId, status: 'Waiting' }).sort({ joinedAt: 1 }).lean();
      if (!next) {
        await Copy.updateOne(
          { _id: copyId, status: { $ne: 'Available' } },
          { $set: { status: 'Available', reservedFor: null, reservedUntil: null } }
        );
        // A student may have joined the line while we were deciding: if so, take the copy back and offer it.
        const lateJoiner = await Waitlist.findOne({ book: bookId, status: 'Waiting' }).lean();
        if (!lateJoiner) return null;
        const retaken = await Copy.findOneAndUpdate({ _id: copyId, status: 'Available' }, { $set: { status: 'OnLoan' } }, { new: true }).lean();
        if (!retaken) return null;
        continue;
      }
      const expires = new Date(now.getTime() + OFFER_MS);
      const offered = await Waitlist.findOneAndUpdate(
        { _id: next._id, status: 'Waiting' },
        { $set: { status: 'Offered', offeredAt: now, offerExpiresAt: expires, copy: copyId } },
        { new: true }
      ).lean();
      if (!offered) continue; // the student left the line at the same moment
      await Copy.updateOne(
        { _id: copyId },
        { $set: { status: 'Reserved', reservedFor: next.student, reservedUntil: expires } }
      );
      const book = await Book.findOne({ _id: bookId }).lean();
      await notifyStudent(
        next.student,
        'LIBRARY_BOOK_AVAILABLE',
        'A book you were waiting for is available',
        `"${book?.title || 'Your book'}" is ready for you. Borrow it within ${OFFER_MINUTES} minutes, or it will be offered to the next student.`,
        bookId
      );
      return offered;
    }
    return null;
  }

  // Offers that were not claimed in 30 minutes move on to the next student (or back on the shelf).
  async function releaseExpiredOffers({ bookId = null, now = new Date() } = {}) {
    let released = 0;
    for (let guard = 0; guard < 100; guard += 1) {
      const filter = { status: 'Offered', offerExpiresAt: { $lte: now } };
      if (bookId) filter.book = bookId;
      const entry = await Waitlist.findOneAndUpdate(filter, { $set: { status: 'Expired' } }, { new: true }).lean();
      if (!entry) break;
      released += 1;
      const book = await Book.findOne({ _id: entry.book }).lean();
      await notifyStudent(
        entry.student,
        'LIBRARY_OFFER_EXPIRED',
        'Your reserved book was released',
        `You did not borrow "${book?.title || 'the book'}" within ${OFFER_MINUTES} minutes, so it was offered to the next student.`,
        entry.book
      );
      await releaseCopy(entry.copy, entry.book, now);
    }
    return released;
  }

  // Copies that are on the shelf while students are waiting (for example after new copies are added).
  async function handOutAvailableCopies(bookId, now) {
    for (let guard = 0; guard < MAX_COPIES * 2; guard += 1) {
      const waiting = await Waitlist.findOne({ book: bookId, status: 'Waiting' }).lean();
      if (!waiting) return;
      const copy = await Copy.findOneAndUpdate(
        { book: bookId, active: true, status: 'Available' },
        { $set: { status: 'OnLoan' } },
        { sort: { copyNumber: 1 }, new: true }
      ).lean();
      if (!copy) return;
      await releaseCopy(copy._id, bookId, now);
    }
  }

  // ---------------------------------------------------------------- borrowing
  async function assertCanBorrow(studentId, bookId, today) {
    const holding = await Loan.find({ student: studentId, status: { $in: HOLDING_LOAN_STATUSES } }).lean();
    if (holding.some((loan) => idOf(loan.book) === idOf(bookId))) {
      throw new LibraryError(409, 'ALREADY_BORROWED', 'You already have this book.', 'Return it before borrowing it again.');
    }
    if (holding.some((loan) => isOverdue(loan, today))) {
      throw new LibraryError(
        409,
        'OVERDUE_BOOK',
        'You have an overdue book, so you cannot borrow another one.',
        'Return the overdue book to the library first.'
      );
    }
    if (holding.length >= MAX_ACTIVE_LOANS) {
      throw new LibraryError(
        409,
        'LOAN_LIMIT_REACHED',
        `You can borrow at most ${MAX_ACTIVE_LOANS} books at a time.`,
        'Return a book first. A return counts once an Administrator confirms it.'
      );
    }
  }

  async function loadActiveBook(bookId) {
    const book = await Book.findOne({ _id: bookId, active: true }).lean();
    if (!book) throw new LibraryError(404, 'BOOK_NOT_FOUND', 'That book was not found.', 'Refresh the library and pick a book from the list.');
    return book;
  }

  async function loadStudent(studentId) {
    const student = await deps.Student.findOne({ _id: studentId }).lean();
    if (!student) throw new LibraryError(404, 'STUDENT_NOT_FOUND', 'Student account not found.', 'Sign in again.');
    return student;
  }

  async function finishLoan({ student, book, copy, days, now }) {
    const borrowedOn = dateKey(now);
    let loan;
    try {
      loan = plain(
        await Loan.create({
          book: book._id,
          copy: copy._id,
          copyNumber: copy.copyNumber,
          student: student._id,
          studentName: student.fullName || '',
          studentId: student.studentId || '',
          studentEmail: student.email || '',
          bookTitle: book.title,
          borrowedOn,
          days,
          dueDate: dueDateFor(borrowedOn, days),
          status: 'Active',
        })
      );
    } catch (error) {
      await releaseCopy(copy._id, book._id, now);
      if (error?.code === 11000) {
        throw new LibraryError(409, 'ALREADY_BORROWED', 'You already have this book.', 'Return it before borrowing it again.');
      }
      throw error;
    }

    // Two requests at the same moment could both pass the limit check: the later loan is undone.
    const holding = await Loan.countDocuments({ student: student._id, status: { $in: HOLDING_LOAN_STATUSES } });
    if (holding > MAX_ACTIVE_LOANS) {
      await Loan.deleteOne({ _id: loan._id });
      await releaseCopy(copy._id, book._id, now);
      throw new LibraryError(
        409,
        'LOAN_LIMIT_REACHED',
        `You can borrow at most ${MAX_ACTIVE_LOANS} books at a time.`,
        'Return a book first. A return counts once an Administrator confirms it.'
      );
    }

    await Waitlist.updateMany(
      { student: student._id, book: book._id, status: { $in: QUEUE_STATUSES } },
      { $set: { status: 'Left' } }
    );
    return loan;
  }

  async function borrowBook({ studentId, bookId, days, now = new Date() }) {
    const loanDays = validateLoanDays(days);
    const book = await loadActiveBook(bookId);
    const student = await loadStudent(studentId);
    await releaseExpiredOffers({ bookId, now });
    await assertCanBorrow(studentId, bookId, dateKey(now));

    const copy = await Copy.findOneAndUpdate(
      { book: bookId, active: true, status: 'Available' },
      { $set: { status: 'OnLoan', reservedFor: null, reservedUntil: null } },
      { sort: { copyNumber: 1 }, new: true }
    ).lean();
    if (!copy) {
      throw new LibraryError(
        409,
        'NO_COPY_AVAILABLE',
        'Every copy of this book is borrowed, held for another student or out of circulation.',
        'Join the waiting list to be notified when a copy is returned.'
      );
    }
    return finishLoan({ student, book, copy, days: loanDays, now });
  }

  async function claimOffer({ studentId, entryId, days, now = new Date() }) {
    const loanDays = validateLoanDays(days);
    const entry = await Waitlist.findOne({ _id: entryId, student: studentId }).lean();
    if (!entry) throw new LibraryError(404, 'OFFER_NOT_FOUND', 'That waiting-list entry was not found.', 'Refresh the library.');
    if (entry.status === 'Offered' && entry.offerExpiresAt <= now) {
      await releaseExpiredOffers({ bookId: entry.book, now });
      throw new LibraryError(409, 'OFFER_EXPIRED', `Your ${OFFER_MINUTES} minutes ran out.`, 'The book was offered to the next student or put back on the shelf.');
    }
    if (entry.status !== 'Offered') {
      throw new LibraryError(409, 'NO_ACTIVE_OFFER', 'There is no book waiting for you right now.', 'You will be notified when a copy is ready.');
    }
    const book = await loadActiveBook(entry.book);
    const student = await loadStudent(studentId);
    await assertCanBorrow(studentId, entry.book, dateKey(now));

    const claimed = await Waitlist.findOneAndUpdate(
      { _id: entry._id, student: studentId, status: 'Offered', offerExpiresAt: { $gt: now } },
      { $set: { status: 'Claimed' } },
      { new: true }
    ).lean();
    if (!claimed) throw new LibraryError(409, 'OFFER_EXPIRED', `Your ${OFFER_MINUTES} minutes ran out.`, 'The book was offered to the next student.');

    const copy = await Copy.findOneAndUpdate(
      { _id: entry.copy, status: 'Reserved', reservedFor: studentId },
      { $set: { status: 'OnLoan', reservedFor: null, reservedUntil: null } },
      { new: true }
    ).lean();
    if (!copy) throw new LibraryError(409, 'OFFER_UNAVAILABLE', 'The reserved copy is no longer available.', 'Join the waiting list again.');
    return finishLoan({ student, book, copy, days: loanDays, now });
  }

  // ---------------------------------------------------------------- waiting list
  async function joinQueue({ studentId, bookId, now = new Date() }) {
    await loadActiveBook(bookId);
    await releaseExpiredOffers({ bookId, now });
    const holding = await Loan.find({ student: studentId, book: bookId, status: { $in: HOLDING_LOAN_STATUSES } }).lean();
    if (holding.length) throw new LibraryError(409, 'ALREADY_BORROWED', 'You already have this book.', 'Return it before joining its waiting list.');

    const activeCopies = await Copy.countDocuments({ book: bookId, active: true });
    if (activeCopies === 0) throw new LibraryError(409, 'NO_COPIES', 'The library has no copies of this book right now.', 'Ask an Administrator to add a copy.');
    const onShelf = await Copy.countDocuments({ book: bookId, active: true, status: 'Available' });
    if (onShelf > 0) {
      throw new LibraryError(409, 'COPY_AVAILABLE', 'A copy is on the shelf right now.', 'Borrow it instead of joining the waiting list.');
    }
    const existing = await Waitlist.findOne({ student: studentId, book: bookId, status: { $in: QUEUE_STATUSES } }).lean();
    if (existing) throw new LibraryError(409, 'ALREADY_IN_QUEUE', 'You are already on the waiting list for this book.', 'You will be notified when a copy is ready.');

    const tooLong = () =>
      new LibraryError(
        409,
        'QUEUE_FULL',
        'This book is in high demand and its waiting list is full.',
        `Only ${MAX_QUEUE_LENGTH} students can wait at once. Check back later.`
      );
    if ((await Waitlist.countDocuments({ book: bookId, status: { $in: QUEUE_STATUSES } })) >= MAX_QUEUE_LENGTH) throw tooLong();

    let entry;
    try {
      entry = plain(await Waitlist.create({ book: bookId, student: studentId, status: 'Waiting', joinedAt: now }));
    } catch (error) {
      if (error?.code === 11000) throw new LibraryError(409, 'ALREADY_IN_QUEUE', 'You are already on the waiting list for this book.', 'You will be notified when a copy is ready.');
      throw error;
    }
    if ((await Waitlist.countDocuments({ book: bookId, status: { $in: QUEUE_STATUSES } })) > MAX_QUEUE_LENGTH) {
      await Waitlist.updateOne({ _id: entry._id }, { $set: { status: 'Left' } });
      throw tooLong();
    }
    await handOutAvailableCopies(bookId, now);
    return plain(await Waitlist.findOne({ _id: entry._id }).lean());
  }

  async function leaveQueue({ studentId, bookId, now = new Date() }) {
    const before = await Waitlist.findOneAndUpdate(
      { student: studentId, book: bookId, status: { $in: QUEUE_STATUSES } },
      { $set: { status: 'Left' } }
    ).lean();
    if (!before) throw new LibraryError(404, 'NOT_IN_QUEUE', 'You are not on the waiting list for this book.', 'Refresh the library.');
    if (before.status === 'Offered') await releaseCopy(before.copy, bookId, now);
    return { left: true };
  }

  // ---------------------------------------------------------------- returning and extending
  async function requestReturn({ studentId, loanId, now = new Date() }) {
    const loan = await Loan.findOneAndUpdate(
      { _id: loanId, student: studentId, status: 'Active' },
      { $set: { status: 'ReturnRequested', returnRequestedAt: now } },
      { new: true }
    ).lean();
    if (!loan) {
      const exists = await Loan.findOne({ _id: loanId, student: studentId }).lean();
      if (!exists) throw new LibraryError(404, 'LOAN_NOT_FOUND', 'That loan was not found.', 'Refresh your borrowed books.');
      throw new LibraryError(409, 'RETURN_NOT_AVAILABLE', 'This book is not waiting to be returned.', 'It may already be returned or waiting for confirmation.');
    }
    await notifyAdministrators(
      'LIBRARY_RETURN_REQUESTED',
      'Book return to verify',
      `${loan.studentName} (${loan.studentId}) says they returned "${loan.bookTitle}" (copy ${loan.copyNumber}). Please confirm that it is back.`,
      loan._id
    );
    return loan;
  }

  async function confirmReturn({ adminId, loanId, now = new Date() }) {
    const loan = await Loan.findOne({ _id: loanId }).lean();
    if (!loan) throw new LibraryError(404, 'LOAN_NOT_FOUND', 'That loan was not found.', 'Refresh the list.');
    if (!HOLDING_LOAN_STATUSES.includes(loan.status)) {
      throw new LibraryError(409, 'ALREADY_RETURNED', 'This book has already been returned.', 'Refresh the list.');
    }
    const updated = await Loan.findOneAndUpdate(
      { _id: loanId, status: loan.status },
      {
        $set: {
          status: 'Returned',
          returnedAt: now,
          returnConfirmedBy: adminId,
          returnMethod: loan.status === 'ReturnRequested' ? 'Student-reported' : 'Admin-received',
        },
      },
      { new: true }
    ).lean();
    if (!updated) throw new LibraryError(409, 'ALREADY_RETURNED', 'This book has already been returned.', 'Refresh the list.');
    await releaseCopy(updated.copy, updated.book, now);
    await notifyStudent(
      updated.student,
      'LIBRARY_RETURN_CONFIRMED',
      'Book return confirmed',
      `The library confirmed that you returned "${updated.bookTitle}". Thank you!`,
      updated._id
    );
    return updated;
  }

  async function denyReturn({ loanId, now = new Date() }) {
    const loan = await Loan.findOneAndUpdate(
      { _id: loanId, status: 'ReturnRequested' },
      { $set: { status: 'Active', returnDeniedAt: now }, $inc: { returnDeniedCount: 1 } },
      { new: true }
    ).lean();
    if (!loan) throw new LibraryError(409, 'NO_PENDING_RETURN', 'This book is not waiting for a return check.', 'Refresh the list.');
    await notifyStudent(
      loan.student,
      'LIBRARY_RETURN_DENIED',
      'Book return not confirmed',
      `The library could not find "${loan.bookTitle}" among the returned books. If you still have it, please bring it back to the library.`,
      loan._id
    );
    if (dateKey(now) > loan.dueDate) {
      await Loan.updateOne({ _id: loan._id }, { $set: { 'reminders.overdueAt': now } });
      await notifyStudent(
        loan.student,
        'LIBRARY_OVERDUE',
        'Book overdue',
        `"${loan.bookTitle}" was due on ${fmtDate(loan.dueDate)} and is now overdue. Please return it as soon as possible.`,
        loan._id
      );
    }
    return loan;
  }

  async function extendLoan({ studentId, loanId, extraDays, now = new Date() }) {
    const loan = await Loan.findOne({ _id: loanId, student: studentId }).lean();
    if (!loan) throw new LibraryError(404, 'LOAN_NOT_FOUND', 'That loan was not found.', 'Refresh your borrowed books.');
    const extra = validateExtension(loan, extraDays, dateKey(now));
    const days = loan.days + extra;
    const dueDate = dueDateFor(loan.borrowedOn, days);
    const updated = await Loan.findOneAndUpdate(
      { _id: loanId, student: studentId, status: 'Active', days: loan.days, dueDate: loan.dueDate },
      { $set: { days, dueDate, 'reminders.dueTomorrowAt': null, 'reminders.dueTodayAt': null }, $inc: { extensionCount: 1 } },
      { new: true }
    ).lean();
    if (!updated) throw new LibraryError(409, 'LOAN_CHANGED', 'This loan just changed.', 'Refresh your borrowed books and try again.');

    const left = daysLeft(dueDate, dateKey(now));
    await notifyAdministrators(
      'LIBRARY_LOAN_EXTENDED',
      'Loan extended',
      `${updated.studentName} (${updated.studentId}) extended "${updated.bookTitle}" by ${extra} day${extra > 1 ? 's' : ''}. It is now due ${fmtDate(dueDate)}.`,
      updated._id
    );
    const waiting = await Waitlist.find({ book: updated.book, status: 'Waiting' }).lean();
    await Promise.all(
      waiting.map((entry) =>
        notifyStudent(
          entry.student,
          'LIBRARY_RETURN_DATE_UPDATED',
          'Return date updated',
          `A copy of "${updated.bookTitle}" you are waiting for is now expected back on ${fmtDate(dueDate)} (${inDays(left)}).`,
          updated.book
        )
      )
    );
    return updated;
  }

  // ---------------------------------------------------------------- reminders and maintenance
  async function sweepReminders({ now = new Date() } = {}) {
    const today = dateKey(now);
    const tomorrow = addDays(today, 1);
    const loans = await Loan.find({ status: 'Active', dueDate: { $lte: tomorrow } }).lean();
    const sent = { dueTomorrow: 0, dueToday: 0, overdue: 0 };
    for (const loan of loans) {
      const kind = reminderKindFor(loan, today);
      if (!kind) continue;
      const flag = REMINDER_FLAG[kind];
      const claimed = await Loan.findOneAndUpdate(
        { _id: loan._id, status: 'Active', [flag]: null },
        { $set: { [flag]: now } },
        { new: true }
      ).lean();
      if (!claimed) continue;
      sent[kind] += 1;
      const title = loan.bookTitle;
      if (kind === 'dueTomorrow') {
        await notifyStudent(loan.student, 'LIBRARY_DUE_TOMORROW', 'Book due tomorrow', `"${title}" is due back tomorrow (${fmtDate(loan.dueDate)}).`, loan._id);
      } else if (kind === 'dueToday') {
        await notifyStudent(loan.student, 'LIBRARY_DUE_TODAY', 'Book due today', `"${title}" is due back today. Please return it to the library.`, loan._id);
      } else {
        await notifyStudent(loan.student, 'LIBRARY_OVERDUE', 'Book overdue', `"${title}" was due on ${fmtDate(loan.dueDate)} and is now overdue. Please return it as soon as possible.`, loan._id);
      }
    }
    return sent;
  }

  async function runMaintenance({ now = new Date() } = {}) {
    const releasedOffers = await releaseExpiredOffers({ now });
    const reminders = await sweepReminders({ now });
    lastMaintenance = now.getTime();
    return { releasedOffers, reminders };
  }

  // Called by read endpoints so the data is fresh even if the background timer has not run yet.
  async function maintainIfStale({ now = new Date(), maxAgeMs = 20_000 } = {}) {
    if (now.getTime() - lastMaintenance < maxAgeMs) return null;
    lastMaintenance = now.getTime();
    return runMaintenance({ now });
  }

  // ---------------------------------------------------------------- catalogue (students)
  function loanView(loan, today, bookInfo = null) {
    const left = daysLeft(loan.dueDate, today);
    const canExtend = loan.status === 'Active' && left >= 0 && loan.days < MAX_LOAN_DAYS;
    return {
      id: idOf(loan),
      bookId: idOf(loan.book),
      bookTitle: loan.bookTitle,
      author: bookInfo?.author || '',
      copyNumber: loan.copyNumber,
      status: loan.status,
      borrowedOn: loan.borrowedOn,
      days: loan.days,
      dueDate: loan.dueDate,
      daysLeft: left,
      overdue: isOverdue(loan, today),
      canExtend,
      maxExtraDays: canExtend ? MAX_LOAN_DAYS - loan.days : 0,
      returnRequestedAt: loan.returnRequestedAt || null,
      returnedAt: loan.returnedAt || null,
      returnDeniedAt: loan.returnDeniedAt || null,
      cancelledAt: loan.cancelledAt || null,
      cancelReason: loan.cancelReason || '',
    };
  }

  async function listBooks({ studentId = null, q = '', field = '', course = '', mine = false, page = 1, limit = 12, now = new Date() } = {}) {
    const trimmed = String(q || '').trim();
    if (trimmed.length > 100) throw new LibraryError(400, 'INVALID_SEARCH', 'The search text is too long.', 'Use at most 100 characters.');
    if (field && !LIBRARY_FIELDS.includes(field)) {
      throw new LibraryError(400, 'INVALID_FIELD', `Field "${field}" is not valid.`, `Choose one of: ${LIBRARY_FIELDS.join(', ')}.`);
    }
    let courseCode = '';
    if (course) {
      courseCode = normalizeCourseCode(course);
      if (!courseCode) throw new LibraryError(400, 'INVALID_COURSE', `Course "${course}" is not valid.`, 'Use a course code like CSEN 701.');
    }
    const pageNumber = Number(page);
    const pageSize = Number(limit);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) throw new LibraryError(400, 'INVALID_PAGE', 'Page number must be a positive integer.', 'Request page 1 or higher.');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new LibraryError(400, 'INVALID_LIMIT', 'Page size must be between 1 and 50.', 'Use the default page size.');

    const filter = { active: true };
    const and = [];
    if (field) filter.field = field;
    if (courseCode) and.push({ courses: courseCode });
    let myCourses = null;
    if (mine) {
      myCourses = studentId ? await deps.getStudentCourseCodes(studentId) : [];
      and.push({ courses: { $in: myCourses.length ? myCourses : ['__none__'] } });
    }
    if (trimmed) {
      // The search box also finds a book by its field and by its course (code like "csen701" or course name).
      const rx = { $regex: escapeRegex(trimmed), $options: 'i' };
      const spaced = trimmed.replace(/\s+/g, '').replace(/([A-Za-z])(\d)/g, '$1 $2');
      const courseMatches = await deps.Course.find({
        $or: [{ code: { $regex: escapeRegex(spaced), $options: 'i' } }, { name: rx }],
      }).limit(50).lean();
      const codes = courseMatches.map((match) => match.code);
      and.push({
        $or: [
          { title: rx }, { author: rx }, { isbn: rx }, { description: rx }, { field: rx },
          ...(codes.length ? [{ courses: { $in: codes } }] : []),
        ],
      });
    }
    if (and.length) filter.$and = and;

    const total = await Book.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(pageNumber, totalPages);
    const books = await Book.find(filter)
      .sort({ title: 1 })
      .skip((safePage - 1) * pageSize)
      .limit(pageSize)
      .lean();

    await Promise.all(books.map((book) => releaseExpiredOffers({ bookId: book._id, now })));
    const ids = books.map((book) => book._id);
    const [copies, loans, queue] = ids.length
      ? await Promise.all([
          Copy.find({ book: { $in: ids } }).lean(),
          Loan.find({ book: { $in: ids }, status: { $in: HOLDING_LOAN_STATUSES } }).lean(),
          Waitlist.find({ book: { $in: ids }, status: { $in: QUEUE_STATUSES } }).lean(),
        ])
      : [[], [], []];

    const today = dateKey(now);
    const rows = books.map((book) => {
      const key = idOf(book);
      const bookLoans = loans.filter((loan) => idOf(loan.book) === key);
      const summary = summarizeBook({
        copies: copies.filter((copy) => idOf(copy.book) === key),
        loans: bookLoans,
        queue: queue.filter((entry) => idOf(entry.book) === key),
        today,
        studentId,
      });
      const myLoan = studentId ? bookLoans.find((loan) => idOf(loan.student) === String(studentId)) : null;
      return {
        id: key,
        title: book.title,
        author: book.author,
        field: book.field,
        courses: book.courses || [],
        isbn: book.isbn || '',
        publisher: book.publisher || '',
        year: book.year ?? null,
        description: book.description || '',
        ...summary,
        myLoan: myLoan ? loanView(myLoan, today) : null,
      };
    });

    return {
      books: rows,
      pagination: { page: safePage, limit: pageSize, total, totalPages },
      filters: { q: trimmed, field, course: courseCode, mine: Boolean(mine) },
      myCourses,
    };
  }

  async function getFilters() {
    const books = await Book.find({ active: true }).lean();
    const codes = [...new Set(books.flatMap((book) => book.courses || []))].sort();
    const courses = codes.length ? await deps.Course.find({ code: { $in: codes } }).lean() : [];
    const names = new Map(courses.map((course) => [course.code, course.name]));
    return {
      // fields: fields that have books (search filter). allFields: everything the catalogue accepts (add/edit form).
      fields: LIBRARY_FIELDS.filter((name) => books.some((book) => book.field === name)),
      allFields: [...LIBRARY_FIELDS],
      courses: codes.map((code) => ({ code, name: names.get(code) || '' })),
    };
  }

  async function listMyLoans({ studentId, view = 'current', now = new Date() }) {
    if (!['current', 'history'].includes(view)) {
      throw new LibraryError(400, 'INVALID_VIEW', `View "${view}" is not valid.`, 'Use "current" or "history".');
    }
    const today = dateKey(now);
    const loans =
      view === 'current'
        ? await Loan.find({ student: studentId, status: { $in: HOLDING_LOAN_STATUSES } }).sort({ dueDate: 1 }).lean()
        : (await Loan.find({ student: studentId, status: { $in: ['Returned', 'Cancelled'] } }).lean()).sort(
            (a, b) => new Date(b.returnedAt || b.cancelledAt || 0) - new Date(a.returnedAt || a.cancelledAt || 0)
          );
    const books = loans.length ? await Book.find({ _id: { $in: loans.map((loan) => loan.book) } }).lean() : [];
    const byId = new Map(books.map((book) => [idOf(book), book]));
    const queue = view === 'current'
      ? await Waitlist.find({ student: studentId, status: { $in: QUEUE_STATUSES } }).sort({ joinedAt: 1 }).lean()
      : [];
    const queueBooks = queue.length ? await Book.find({ _id: { $in: queue.map((entry) => entry.book) } }).lean() : [];
    const queueTitles = new Map(queueBooks.map((book) => [idOf(book), book.title]));
    return {
      loans: loans.map((loan) => loanView(loan, today, byId.get(idOf(loan.book)))),
      waiting: queue.map((entry) => ({
        id: idOf(entry),
        bookId: idOf(entry.book),
        bookTitle: queueTitles.get(idOf(entry.book)) || '',
        status: entry.status,
        offerExpiresAt: entry.offerExpiresAt || null,
      })),
      limits: { maxLoans: MAX_ACTIVE_LOANS, maxDays: MAX_LOAN_DAYS },
    };
  }

  // ---------------------------------------------------------------- administrator
  function adminLoanView(loan, today) {
    return {
      id: idOf(loan),
      bookId: idOf(loan.book),
      bookTitle: loan.bookTitle,
      copyNumber: loan.copyNumber,
      student: { id: idOf(loan.student), fullName: loan.studentName, studentId: loan.studentId, email: loan.studentEmail },
      status: loan.status,
      borrowedOn: loan.borrowedOn,
      days: loan.days,
      dueDate: loan.dueDate,
      daysLeft: daysLeft(loan.dueDate, today),
      overdue: isOverdue(loan, today),
      extensionCount: loan.extensionCount || 0,
      returnRequestedAt: loan.returnRequestedAt || null,
      returnDeniedCount: loan.returnDeniedCount || 0,
      returnedAt: loan.returnedAt || null,
      returnMethod: loan.returnMethod || null,
    };
  }

  async function adminListLoans({ view = 'active', q = '', page = 1, limit = 20, now = new Date() } = {}) {
    const views = ['active', 'overdue', 'pending', 'returned'];
    if (!views.includes(view)) throw new LibraryError(400, 'INVALID_VIEW', `View "${view}" is not valid.`, `Use one of: ${views.join(', ')}.`);
    const pageNumber = Number(page);
    const pageSize = Number(limit);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) throw new LibraryError(400, 'INVALID_PAGE', 'Page number must be a positive integer.', 'Request page 1 or higher.');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new LibraryError(400, 'INVALID_LIMIT', 'Page size must be between 1 and 100.', 'Use the default page size.');
    const trimmed = String(q || '').trim();
    if (trimmed.length > 100) throw new LibraryError(400, 'INVALID_SEARCH', 'The search text is too long.', 'Use at most 100 characters.');

    const today = dateKey(now);
    const base = {
      active: { status: { $in: HOLDING_LOAN_STATUSES } },
      overdue: { status: 'Active', dueDate: { $lt: today } },
      pending: { status: 'ReturnRequested' },
      returned: { status: 'Returned' },
    };
    const search = trimmed
      ? (() => {
          const rx = { $regex: escapeRegex(trimmed), $options: 'i' };
          return { $or: [{ studentName: rx }, { studentId: rx }, { studentEmail: rx }, { bookTitle: rx }] };
        })()
      : null;
    const withSearch = (filter) => (search ? { ...filter, ...search } : filter);

    const total = await Loan.countDocuments(withSearch(base[view]));
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(pageNumber, totalPages);
    const sort = view === 'returned' ? { returnedAt: -1 } : { dueDate: 1 };
    const loans = await Loan.find(withSearch(base[view])).sort(sort).skip((safePage - 1) * pageSize).limit(pageSize).lean();
    const counts = {};
    for (const name of views) counts[name] = await Loan.countDocuments(base[name]);

    return {
      loans: loans.map((loan) => adminLoanView(loan, today)),
      counts,
      pagination: { page: safePage, limit: pageSize, total, totalPages },
    };
  }

  async function adminStudentLookup({ studentId }) {
    const code = String(studentId || '').trim();
    if (!STUDENT_ID_PATTERN.test(code)) {
      throw new LibraryError(400, 'INVALID_STUDENT_ID', 'A student ID looks like 61-30101.', 'Enter the ID exactly as printed on the student card.');
    }
    const student = await deps.Student.findOne({ studentId: code }).lean();
    if (!student) throw new LibraryError(404, 'STUDENT_NOT_FOUND', `No student has the ID ${code}.`, 'Check the ID and try again.');
    const today = dateKey(new Date());
    const loans = await Loan.find({ student: student._id, status: { $in: HOLDING_LOAN_STATUSES } }).sort({ dueDate: 1 }).lean();
    return {
      student: { id: idOf(student), fullName: student.fullName, studentId: student.studentId, email: student.email },
      loans: loans.map((loan) => adminLoanView(loan, today)),
    };
  }

  function cleanBookInput(input, { partial = false } = {}) {
    const out = {};
    const text = (key, label, max, required) => {
      if (input[key] === undefined && partial) return;
      const value = String(input[key] ?? '').trim();
      if (required && !value) throw new LibraryError(400, `${key.toUpperCase()}_REQUIRED`, `${label} is required.`, `Enter the ${label.toLowerCase()}.`);
      if (value.length > max) throw new LibraryError(400, `${key.toUpperCase()}_TOO_LONG`, `${label} must be at most ${max} characters.`, 'Shorten the text.');
      out[key] = value;
    };
    text('title', 'Title', 200, true);
    text('author', 'Author', 200, true);
    text('isbn', 'ISBN', 30, false);
    text('publisher', 'Publisher', 120, false);
    text('description', 'Description', 600, false);
    if (input.field !== undefined || !partial) {
      if (!LIBRARY_FIELDS.includes(input.field)) {
        throw new LibraryError(400, 'INVALID_FIELD', `Field "${input.field ?? ''}" is not valid.`, `Choose one of: ${LIBRARY_FIELDS.join(', ')}.`);
      }
      out.field = input.field;
    }
    if (input.year !== undefined && input.year !== null && input.year !== '') {
      const year = Number(input.year);
      if (!Number.isInteger(year) || year < 1400 || year > 2100) throw new LibraryError(400, 'INVALID_YEAR', 'Year must be a four-digit year.', 'Enter a year like 2014, or leave it empty.');
      out.year = year;
    } else if (input.year === null || input.year === '') {
      out.year = null;
    }
    if (input.courses !== undefined || !partial) {
      if (!Array.isArray(input.courses ?? [])) throw new LibraryError(400, 'INVALID_COURSES', 'Courses must be a list of course codes.', 'Send courses like ["CSEN 701"].');
      const codes = (input.courses ?? []).map((code) => {
        const normalized = normalizeCourseCode(code);
        if (!normalized) throw new LibraryError(400, 'INVALID_COURSE', `Course "${code}" is not valid.`, 'Use course codes like CSEN 701.');
        return normalized;
      });
      out.courses = [...new Set(codes)];
    }
    return out;
  }

  async function assertCoursesExist(codes) {
    if (!codes.length) return;
    const found = await deps.Course.find({ code: { $in: codes } }).lean();
    const known = new Set(found.map((course) => course.code));
    const missing = codes.filter((code) => !known.has(code));
    if (missing.length) {
      throw new LibraryError(400, 'COURSE_NOT_FOUND', `Course ${missing.join(', ')} does not exist.`, 'Pick course codes from the course catalogue.');
    }
  }

  function parseCopies(value, { min = 1 } = {}) {
    const copies = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (!Number.isInteger(copies) || copies < min || copies > MAX_COPIES) {
      throw new LibraryError(400, 'INVALID_COPIES', `Copies must be a whole number from ${min} to ${MAX_COPIES}.`, 'Enter how many physical copies the library owns.');
    }
    return copies;
  }

  async function addCopies(bookId, count, now) {
    const existing = await Copy.find({ book: bookId }).lean();
    let next = existing.reduce((max, copy) => Math.max(max, copy.copyNumber), 0);
    for (let i = 0; i < count; i += 1) {
      next += 1;
      await Copy.create({ book: bookId, copyNumber: next, status: 'Available' });
    }
    await handOutAvailableCopies(bookId, now);
  }

  async function adminCreateBook({ input, now = new Date() }) {
    const data = cleanBookInput(input || {});
    const copies = parseCopies(input?.copies ?? 1);
    await assertCoursesExist(data.courses);
    let book;
    try {
      book = plain(await Book.create({ ...data, active: true }));
    } catch (error) {
      if (error?.code === 11000) throw new LibraryError(409, 'BOOK_EXISTS', 'A book with this title and author already exists.', 'Edit that book to change its number of copies.');
      throw error;
    }
    await addCopies(book._id, copies, now);
    return book;
  }

  async function adminUpdateBook({ bookId, input, now = new Date() }) {
    const book = await Book.findOne({ _id: bookId, active: true }).lean();
    if (!book) throw new LibraryError(404, 'BOOK_NOT_FOUND', 'That book was not found.', 'Refresh the book list.');
    const data = cleanBookInput(input || {}, { partial: true });
    if (data.courses) await assertCoursesExist(data.courses);
    if (Object.keys(data).length) {
      try {
        await Book.updateOne({ _id: bookId }, { $set: data });
      } catch (error) {
        if (error?.code === 11000) throw new LibraryError(409, 'BOOK_EXISTS', 'A book with this title and author already exists.', 'Change the title or author.');
        throw error;
      }
    }
    if (input?.copies !== undefined) {
      const target = parseCopies(input.copies);
      const active = (await Copy.find({ book: bookId, active: true }).sort({ copyNumber: -1 }).lean());
      if (target > active.length) {
        await addCopies(bookId, target - active.length, now);
      } else if (target < active.length) {
        let toRemove = active.length - target;
        const inUse = () =>
          new LibraryError(409, 'COPIES_IN_USE', 'Some of those copies are borrowed or held right now.', 'Wait for the copies to be returned, then lower the number again.');
        // Only copies on the shelf can be withdrawn. Check first so nothing changes when it cannot be done.
        const removable = ['Available', 'Unavailable', 'Withdrawn'];
        if (active.filter((copy) => removable.includes(copy.status)).length < toRemove) throw inUse();
        // Copies that cannot be found go first.
        const outOfUse = (copy) => copy.status === 'Unavailable' || copy.status === 'Withdrawn';
        active.sort((a, b) => outOfUse(b) - outOfUse(a) || b.copyNumber - a.copyNumber);
        for (const copy of active) {
          if (toRemove === 0) break;
          const removed = await Copy.findOneAndUpdate({ _id: copy._id, status: { $in: removable }, active: true }, { $set: { active: false } }).lean();
          if (removed) toRemove -= 1;
        }
        if (toRemove > 0) throw inUse();
      }
    }
    return plain(await Book.findOne({ _id: bookId }).lean());
  }

  async function adminRemoveBook({ bookId }) {
    const book = await Book.findOne({ _id: bookId, active: true }).lean();
    if (!book) throw new LibraryError(404, 'BOOK_NOT_FOUND', 'That book was not found.', 'Refresh the book list.');
    const holding = await Loan.countDocuments({ book: bookId, status: { $in: HOLDING_LOAN_STATUSES } });
    const waiting = await Waitlist.countDocuments({ book: bookId, status: { $in: QUEUE_STATUSES } });
    if (holding > 0 || waiting > 0) {
      throw new LibraryError(409, 'BOOK_IN_USE', 'This book is borrowed or has students waiting for it.', 'Remove it after every copy is returned and the waiting list is empty.');
    }
    await Book.updateOne({ _id: bookId }, { $set: { active: false } });
    await Copy.updateMany({ book: bookId }, { $set: { active: false } });
    return { removed: true };
  }

  // ---------------------------------------------------------------- circulation and cancelled bookings
  function cleanReason(value, fallback = '') {
    const text = String(value ?? '').trim();
    if (text.length > 200) throw new LibraryError(400, 'REASON_TOO_LONG', 'The reason must be at most 200 characters.', 'Shorten the text.');
    return text || fallback;
  }

  function selectedCopyNumbers(copies) {
    if (copies === undefined || copies === null) return null;
    if (!Array.isArray(copies) || copies.length === 0 || copies.some((n) => !Number.isInteger(n) || n < 1)) {
      throw new LibraryError(400, 'INVALID_COPIES', 'Copies must be a list of copy numbers.', 'Choose one or more copies, for example [1, 2]. Leave it out to choose every copy.');
    }
    return new Set(copies);
  }

  // Take copies of a book out of circulation, or put them back. Leave `copies` out to choose every copy.
  // A withdrawn copy cannot be borrowed. If a student is borrowing the copy, their booking is cancelled: they are told and
  // placed first in the waiting list. If they already reported the return, it leaves circulation once that is confirmed.
  // Putting copies back offers them to the waiting list, exactly like a returned book.
  async function adminSetCirculation({ adminId = null, bookId, inCirculation, copies = null, reason = '', now = new Date() }) {
    if (typeof inCirculation !== 'boolean') {
      throw new LibraryError(400, 'INVALID_CIRCULATION', 'inCirculation must be true or false.', 'Send { "inCirculation": false } to withdraw copies or true to put them back.');
    }
    const note = cleanReason(reason);
    const wanted = selectedCopyNumbers(copies);
    const book = await Book.findOne({ _id: bookId, active: true }).lean();
    if (!book) throw new LibraryError(404, 'BOOK_NOT_FOUND', 'That book was not found.', 'Refresh the book list.');
    const all = await Copy.find({ book: bookId, active: true }).sort({ copyNumber: 1 }).lean();
    if (wanted) {
      const known = new Set(all.map((copy) => copy.copyNumber));
      const missing = [...wanted].filter((n) => !known.has(n));
      if (missing.length) throw new LibraryError(404, 'COPY_NOT_FOUND', `This book has no copy ${missing.join(', ')}.`, 'Refresh the book list.');
    }
    const chosen = all.filter((copy) => !wanted || wanted.has(copy.copyNumber));

    if (!inCirculation) {
      const pausedStudents = [];
      const cancelledLoans = [];
      let withdrawn = 0;
      let pendingReturn = 0;
      for (const copy of chosen) {
        if (['Withdrawn', 'Unavailable'].includes(copy.status)) continue;
        const set = { status: 'Withdrawn', withdrawnReason: note, reservedFor: null, reservedUntil: null };
        // The copy is on the shelf.
        if (await Copy.findOneAndUpdate({ _id: copy._id, status: 'Available' }, { $set: set }).lean()) {
          withdrawn += 1;
          continue;
        }
        // The copy is held for a student: that student keeps their place and may be offered another copy.
        const held = await Copy.findOneAndUpdate({ _id: copy._id, status: 'Reserved' }, { $set: set }).lean();
        if (held) {
          const offer = await Waitlist.findOneAndUpdate(
            { book: bookId, copy: copy._id, status: 'Offered' },
            { $set: { status: 'Waiting', offeredAt: null, offerExpiresAt: null, copy: null } },
            { new: true }
          ).lean();
          if (offer) pausedStudents.push(offer.student);
          withdrawn += 1;
          continue;
        }
        // The copy is with a student who is borrowing it: the booking is cancelled, the student is told and goes first in line.
        const borrowing = await Loan.findOne({ copy: copy._id, status: 'Active' }).lean();
        if (borrowing) {
          const cancelledLoan = await Loan.findOneAndUpdate(
            { _id: borrowing._id, status: 'Active' },
            { $set: { status: 'Cancelled', cancelledAt: now, cancelledBy: adminId, cancelReason: `Taken out of circulation${note ? `: ${note}` : ''}` } },
            { new: true }
          ).lean();
          if (cancelledLoan) {
            await Copy.updateOne(
              { _id: copy._id },
              { $set: { status: 'Withdrawn', withdrawnReason: note, withdrawAfterReturn: false, reservedFor: null, reservedUntil: null } }
            );
            cancelledLoans.push(cancelledLoan);
            withdrawn += 1;
            continue;
          }
        }
        // The student already says they returned it: it leaves circulation once the Administrator confirms the return.
        if (await Copy.findOneAndUpdate({ _id: copy._id, status: 'OnLoan', withdrawAfterReturn: { $ne: true } }, { $set: { withdrawAfterReturn: true, withdrawnReason: note } }).lean()) {
          pendingReturn += 1;
        }
      }
      if (withdrawn + pendingReturn === 0) {
        throw new LibraryError(409, 'NOTHING_TO_WITHDRAW', 'Those copies are already out of circulation.', 'Refresh the book list.');
      }
      for (const cancelledLoan of cancelledLoans) {
        await putCancelledStudentFirst(
          cancelledLoan,
          `this copy was taken out of circulation${note ? ` (${note})` : ''}`,
          now
        );
      }
      if (pausedStudents.length || cancelledLoans.length) {
        await handOutAvailableCopies(bookId, now);
        for (const studentId of pausedStudents) {
          const entry = await Waitlist.findOne({ book: bookId, student: studentId, status: 'Waiting' }).lean();
          if (!entry) continue; // another copy was offered to them right away
          await notifyStudent(
            studentId,
            'LIBRARY_OFFER_PAUSED',
            'Your reserved book was taken out of circulation',
            `The copy of "${book.title}" held for you was taken out of circulation${note ? ` (${note})` : ''}. You keep your place in the waiting list and will be notified when a copy is ready.`,
            bookId
          );
        }
      }
      return { withdrawn, pendingReturn, cancelledBookings: cancelledLoans.length };
    }

    let restored = 0;
    for (const copy of chosen) {
      if (copy.status === 'Withdrawn') {
        const back = await Copy.findOneAndUpdate(
          { _id: copy._id, status: 'Withdrawn' },
          { $set: { status: 'OnLoan', withdrawnReason: '' } },
          { new: true }
        ).lean();
        if (back) {
          restored += 1;
          await releaseCopy(back._id, bookId, now);
        }
      } else if (copy.withdrawAfterReturn) {
        const cleared = await Copy.findOneAndUpdate(
          { _id: copy._id, withdrawAfterReturn: true },
          { $set: { withdrawAfterReturn: false, withdrawnReason: '' } }
        ).lean();
        if (cleared) restored += 1;
      }
    }
    if (restored === 0) throw new LibraryError(409, 'NOTHING_TO_RESTORE', 'Those copies are already in circulation.', 'Refresh the book list.');
    return { restored };
  }

  // After a booking was cancelled: the student goes to the front of the waiting list and is told.
  async function putCancelledStudentFirst(cancelled, note, now) {
    const line = await Waitlist.find({ book: cancelled.book, status: { $in: QUEUE_STATUSES } }).lean();
    const earliest = line.reduce((min, entry) => Math.min(min, new Date(entry.joinedAt).getTime()), now.getTime());
    try {
      await Waitlist.create({ book: cancelled.book, student: cancelled.student, status: 'Waiting', joinedAt: new Date(earliest - 1), priority: true });
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    await notifyStudent(
      cancelled.student,
      'LIBRARY_BOOKING_CANCELLED',
      'Your book booking was cancelled',
      `The library had to cancel your booking of "${cancelled.bookTitle}": ${note.replace(/[.!?\s]*$/, '')}. You are first in line and will be notified as soon as a copy is ready.`,
      cancelled._id
    );
  }

  // The student booked a copy but it is not really available. Cancel the booking, mark the copy unavailable and
  // put the student at the front of the waiting list.
  async function adminCancelLoan({ adminId, loanId, reason = '', now = new Date() }) {
    const note = cleanReason(reason, 'The copy could not be found.');
    const loan = await Loan.findOne({ _id: loanId }).lean();
    if (!loan) throw new LibraryError(404, 'LOAN_NOT_FOUND', 'That loan was not found.', 'Refresh the list.');
    const cancelled = await Loan.findOneAndUpdate(
      { _id: loanId, status: 'Active' },
      { $set: { status: 'Cancelled', cancelledAt: now, cancelledBy: adminId, cancelReason: note } },
      { new: true }
    ).lean();
    if (!cancelled) {
      throw new LibraryError(
        409,
        'CANNOT_CANCEL',
        loan.status === 'ReturnRequested' ? 'This student already says they returned the book.' : 'Only a book the student is borrowing can be cancelled.',
        loan.status === 'ReturnRequested' ? 'Confirm or reject the return instead.' : 'Refresh the list.'
      );
    }
    await Copy.updateOne({ _id: cancelled.copy }, { $set: { status: 'Unavailable', unavailableReason: note, reservedFor: null, reservedUntil: null } });

    await putCancelledStudentFirst(cancelled, note, now);
    // Another copy may already be on the shelf: the student gets it straight away.
    await handOutAvailableCopies(cancelled.book, now);
    return cancelled;
  }

  // A copy marked unavailable has been found: put it back. The first student in line is offered it.
  async function adminRestoreCopy({ bookId, copyNumber = null, now = new Date() }) {
    const book = await Book.findOne({ _id: bookId, active: true }).lean();
    if (!book) throw new LibraryError(404, 'BOOK_NOT_FOUND', 'That book was not found.', 'Refresh the book list.');
    const filter = { book: bookId, active: true, status: 'Unavailable' };
    if (copyNumber !== null && copyNumber !== undefined) {
      if (!Number.isInteger(copyNumber) || copyNumber < 1) throw new LibraryError(400, 'INVALID_COPY', 'Copy number must be a whole number.', 'Choose one of the unavailable copies.');
      filter.copyNumber = copyNumber;
    }
    const copy = await Copy.findOneAndUpdate(
      filter,
      { $set: { status: 'OnLoan', unavailableReason: '' } },
      { sort: { copyNumber: 1 }, new: true }
    ).lean();
    if (!copy) throw new LibraryError(409, 'NO_UNAVAILABLE_COPY', 'This book has no unavailable copy to put back.', 'Refresh the book list.');
    await releaseCopy(copy._id, bookId, now);
    return { restored: copy.copyNumber };
  }

  return {
    // students
    listBooks,
    getFilters,
    listMyLoans,
    borrowBook,
    claimOffer,
    joinQueue,
    leaveQueue,
    requestReturn,
    extendLoan,
    // administrators
    adminListLoans,
    adminStudentLookup,
    confirmReturn,
    denyReturn,
    adminCreateBook,
    adminUpdateBook,
    adminRemoveBook,
    adminSetCirculation,
    adminCancelLoan,
    adminRestoreCopy,
    // background work
    releaseExpiredOffers,
    sweepReminders,
    runMaintenance,
    maintainIfStale,
  };
}

export const libraryService = createLibraryService();
