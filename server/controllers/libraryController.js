import mongoose from 'mongoose';
import { libraryService } from '../services/libraryService.js';
import { LibraryError } from '../services/libraryRules.js';

const sendError = (res, error) =>
  res.status(error.status).json({ success: false, error: { code: error.code, message: error.message, hint: error.hint } });

const isObjectId = (value) => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);

// Wraps a handler: library rule violations become the project's standard error shape,
// anything unexpected goes to the shared error handler.
const handle = (fn) => async (req, res, next) => {
  try {
    const data = await fn(req);
    return res.status(data?.__status || 200).json({ success: true, data: data?.__status ? data.body : data });
  } catch (error) {
    if (error instanceof LibraryError) return sendError(res, error);
    return next(error);
  }
};

const created = (body) => ({ __status: 201, body });

function requireId(value, label) {
  if (!isObjectId(value)) {
    throw new LibraryError(400, 'INVALID_ID', `The ${label} identifier is invalid.`, 'Refresh the page and try again.');
  }
  return value;
}

const query = (req) => req.query || {};
const body = (req) => (req.body && typeof req.body === 'object' ? req.body : {});

// ---------------------------------------------------------------- students (and read-only catalogue for Administrators)
export const getFilters = handle(async () => libraryService.getFilters());

export const getBooks = handle(async (req) => {
  await libraryService.maintainIfStale();
  const { q, field, course, mine, page, limit } = query(req);
  const isStudent = req.auth.identityType === 'Student';
  return libraryService.listBooks({
    studentId: isStudent ? req.user.id : null,
    q,
    field,
    course,
    mine: isStudent && String(mine) === 'true',
    page: page ?? 1,
    limit: limit ?? 12,
  });
});

export const getMyLoans = handle(async (req) => {
  await libraryService.maintainIfStale();
  return libraryService.listMyLoans({ studentId: req.user.id, view: query(req).view || 'current' });
});

export const borrow = handle(async (req) => {
  const bookId = requireId(req.params.bookId, 'book');
  return created({ loan: await libraryService.borrowBook({ studentId: req.user.id, bookId, days: body(req).days }) });
});

export const claim = handle(async (req) => {
  const entryId = requireId(req.params.entryId, 'waiting list');
  return created({ loan: await libraryService.claimOffer({ studentId: req.user.id, entryId, days: body(req).days }) });
});

export const joinQueue = handle(async (req) => {
  const bookId = requireId(req.params.bookId, 'book');
  return created({ entry: await libraryService.joinQueue({ studentId: req.user.id, bookId }) });
});

export const leaveQueue = handle(async (req) => {
  const bookId = requireId(req.params.bookId, 'book');
  return libraryService.leaveQueue({ studentId: req.user.id, bookId });
});

export const requestReturn = handle(async (req) => {
  const loanId = requireId(req.params.loanId, 'loan');
  return { loan: await libraryService.requestReturn({ studentId: req.user.id, loanId }) };
});

export const extend = handle(async (req) => {
  const loanId = requireId(req.params.loanId, 'loan');
  return { loan: await libraryService.extendLoan({ studentId: req.user.id, loanId, extraDays: body(req).extraDays }) };
});

// ---------------------------------------------------------------- administrators
export const adminGetLoans = handle(async (req) => {
  await libraryService.maintainIfStale();
  const { view, q, page, limit } = query(req);
  return libraryService.adminListLoans({ view: view || 'active', q, page: page ?? 1, limit: limit ?? 20 });
});

export const adminLookupStudent = handle(async (req) => libraryService.adminStudentLookup({ studentId: req.params.studentId }));

export const adminConfirmReturn = handle(async (req) => {
  const loanId = requireId(req.params.loanId, 'loan');
  return { loan: await libraryService.confirmReturn({ adminId: req.user.id, loanId }) };
});

export const adminDenyReturn = handle(async (req) => {
  const loanId = requireId(req.params.loanId, 'loan');
  return { loan: await libraryService.denyReturn({ loanId }) };
});

export const adminCreateBook = handle(async (req) => created({ book: await libraryService.adminCreateBook({ input: body(req) }) }));

export const adminUpdateBook = handle(async (req) => {
  const bookId = requireId(req.params.bookId, 'book');
  return { book: await libraryService.adminUpdateBook({ bookId, input: body(req) }) };
});

export const adminRemoveBook = handle(async (req) => {
  const bookId = requireId(req.params.bookId, 'book');
  return libraryService.adminRemoveBook({ bookId });
});

export const adminSetCirculation = handle(async (req) => {
  const bookId = requireId(req.params.bookId, 'book');
  const { inCirculation, reason, copies } = body(req);
  return libraryService.adminSetCirculation({ adminId: req.user.id, bookId, inCirculation, copies, reason });
});

export const adminCancelLoan = handle(async (req) => {
  const loanId = requireId(req.params.loanId, 'loan');
  return { loan: await libraryService.adminCancelLoan({ adminId: req.user.id, loanId, reason: body(req).reason }) };
});

export const adminRestoreCopy = handle(async (req) => {
  const bookId = requireId(req.params.bookId, 'book');
  const { copyNumber } = body(req);
  return libraryService.adminRestoreCopy({ bookId, copyNumber: copyNumber === undefined ? null : copyNumber });
});
