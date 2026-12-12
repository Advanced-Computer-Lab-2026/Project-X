// Pure rules for the campus library (no database access, so they are easy to test).
//
// Dates are calendar days in the campus time zone, stored as 'YYYY-MM-DD' strings.
// A book borrowed on Monday for 3 days is due Thursday and may be kept until the end of that day.

export const CAMPUS_TIME_ZONE = 'Africa/Cairo';
export const MAX_LOAN_DAYS = 3;
export const MAX_ACTIVE_LOANS = 3;
export const MAX_QUEUE_LENGTH = 5;
export const OFFER_MINUTES = 30;
export const OFFER_MS = OFFER_MINUTES * 60 * 1000;

export const LIBRARY_FIELDS = Object.freeze([
  'Computer Science',
  'Computer Engineering',
  'Media & Design',
  'Mathematics',
  'Science',
  'Management',
  'General Reading',
]);

// Loans that still hold a copy (a pending return holds it until an Administrator confirms).
export const HOLDING_LOAN_STATUSES = Object.freeze(['Active', 'ReturnRequested']);

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export class LibraryError extends Error {
  constructor(status, code, message, hint = '') {
    super(message);
    this.name = 'LibraryError';
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

export function dateKey(date = new Date(), timeZone = CAMPUS_TIME_ZONE) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

const toUtcMs = (key) => {
  if (!DATE_KEY.test(String(key))) throw new TypeError(`Invalid date key: ${key}`);
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

export function addDays(key, days) {
  return new Date(toUtcMs(key) + days * DAY_MS).toISOString().slice(0, 10);
}

// Whole days from `fromKey` to `toKey` (negative when `toKey` is earlier).
export function diffDays(fromKey, toKey) {
  return Math.round((toUtcMs(toKey) - toUtcMs(fromKey)) / DAY_MS);
}

export function validateLoanDays(value) {
  const days = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(days) || days < 1 || days > MAX_LOAN_DAYS) {
    throw new LibraryError(
      400,
      'INVALID_LOAN_DAYS',
      `A book can be borrowed for 1 to ${MAX_LOAN_DAYS} days.`,
      `Choose 1, 2 or ${MAX_LOAN_DAYS} days.`
    );
  }
  return days;
}

export const dueDateFor = (borrowedOn, days) => addDays(borrowedOn, days);

// Days left until the due date. 0 means "due today", negative means overdue.
export const daysLeft = (dueDate, today) => diffDays(today, dueDate);

export const isOverdue = (loan, today) => loan.status === 'Active' && today > loan.dueDate;

export function validateExtension(loan, extraDays, today) {
  const extra = typeof extraDays === 'string' && extraDays.trim() !== '' ? Number(extraDays) : extraDays;
  if (loan.status !== 'Active') {
    throw new LibraryError(409, 'LOAN_NOT_EXTENDABLE', 'Only a book you are still holding can be extended.', 'A pending return cannot be extended.');
  }
  if (today > loan.dueDate) {
    throw new LibraryError(409, 'LOAN_OVERDUE', 'This book is overdue and cannot be extended.', 'Return it to the library as soon as possible.');
  }
  const room = MAX_LOAN_DAYS - loan.days;
  if (room <= 0) {
    throw new LibraryError(409, 'EXTENSION_LIMIT_REACHED', `A loan cannot be longer than ${MAX_LOAN_DAYS} days in total.`, 'This book is already on the longest loan.');
  }
  if (!Number.isInteger(extra) || extra < 1 || extra > room) {
    throw new LibraryError(
      400,
      'INVALID_EXTENSION_DAYS',
      `You can add 1${room > 1 ? ` to ${room}` : ''} more day${room > 1 ? 's' : ''} to this loan.`,
      `A loan can last ${MAX_LOAN_DAYS} days in total, and this one is on ${loan.days}.`
    );
  }
  return extra;
}

// What reminder (if any) a held loan needs today. Overdue wins over everything else.
export function reminderKindFor(loan, today) {
  if (loan.status !== 'Active') return null;
  const left = daysLeft(loan.dueDate, today);
  if (left < 0) return 'overdue';
  if (left === 0) return 'dueToday';
  // A student who borrowed for a single day already knows it is due tomorrow.
  if (left === 1 && loan.days > 1) return 'dueTomorrow';
  return null;
}

// Per-book summary shown in the catalogue: copies free, when each borrowed copy returns, and the queue.
export function summarizeBook({ copies, loans, queue, today, studentId }) {
  const activeCopies = copies.filter((copy) => copy.active !== false);
  const loanByCopy = new Map(
    loans.filter((loan) => HOLDING_LOAN_STATUSES.includes(loan.status)).map((loan) => [String(loan.copy), loan])
  );
  const available = activeCopies.filter((copy) => copy.status === 'Available');
  const unavailable = activeCopies.filter((copy) => copy.status === 'Unavailable');
  const withdrawn = activeCopies.filter((copy) => copy.status === 'Withdrawn');
  const pendingWithdrawal = activeCopies.filter((copy) => copy.withdrawAfterReturn && copy.status === 'OnLoan');
  // Copies that are out of circulation are not counted in what students see.
  const circulating = activeCopies.filter((copy) => copy.status !== 'Withdrawn');
  const reserved = activeCopies.filter((copy) => copy.status === 'Reserved');

  const returns = activeCopies
    .filter((copy) => copy.status === 'OnLoan')
    .map((copy) => {
      const loan = loanByCopy.get(String(copy._id));
      if (!loan) return { copyNumber: copy.copyNumber, daysLeft: null, overdue: false, pendingConfirmation: false };
      return {
        copyNumber: copy.copyNumber,
        daysLeft: daysLeft(loan.dueDate, today),
        dueDate: loan.dueDate,
        overdue: isOverdue(loan, today),
        pendingConfirmation: loan.status === 'ReturnRequested',
      };
    })
    .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0) || a.copyNumber - b.copyNumber);

  const waiting = queue.filter((entry) => ['Waiting', 'Offered'].includes(entry.status));
  const mine = studentId ? waiting.find((entry) => String(entry.student) === String(studentId)) : null;
  const queueOrder = [...waiting].sort((a, b) => new Date(a.joinedAt) - new Date(b.joinedAt));

  return {
    totalCopies: circulating.length,
    ownedCopies: activeCopies.length,
    availableCopies: available.length,
    heldCopies: reserved.length,
    unavailableCopies: unavailable.map((copy) => ({ copyNumber: copy.copyNumber, reason: copy.unavailableReason || '' })),
    // OutOfCirculation: every copy was withdrawn. Unavailable: the copies not on loan cannot be found.
    status:
      available.length > 0
        ? 'Available'
        : returns.length === 0 && reserved.length === 0 && withdrawn.length > 0 && unavailable.length === 0
          ? 'OutOfCirculation'
          : returns.length === 0 && reserved.length === 0 && unavailable.length + withdrawn.length > 0
            ? 'Unavailable'
            : 'Borrowed',
    withdrawnCopies: withdrawn.map((copy) => ({ copyNumber: copy.copyNumber, reason: copy.withdrawnReason || '', pending: false })).concat(
      pendingWithdrawal.map((copy) => ({ copyNumber: copy.copyNumber, reason: copy.withdrawnReason || '', pending: true }))
    ),
    circulationReason: (withdrawn[0] || pendingWithdrawal[0])?.withdrawnReason || '',
    copyStates: activeCopies
      .map((copy) => ({ copyNumber: copy.copyNumber, status: copy.status, withdrawPending: Boolean(copy.withdrawAfterReturn && copy.status === 'OnLoan') }))
      .sort((a, b) => a.copyNumber - b.copyNumber),
    returns,
    queueLength: waiting.length,
    queueFull: waiting.length >= MAX_QUEUE_LENGTH,
    myQueueEntry: mine
      ? {
          id: String(mine._id),
          status: mine.status,
          position: queueOrder.findIndex((entry) => String(entry._id) === String(mine._id)) + 1,
          offerExpiresAt: mine.offerExpiresAt || null,
        }
      : null,
  };
}

export function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeCourseCode(value) {
  const compact = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
  const match = /^([A-Z]{2,6})(\d{3,4})$/.exec(compact);
  return match ? `${match[1]} ${match[2]}` : null;
}

export const STUDENT_ID_PATTERN = /^\d{2}-\d{5}$/;
