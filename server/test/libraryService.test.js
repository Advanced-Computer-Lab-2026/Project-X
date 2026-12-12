import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryService } from '../services/libraryService.js';
import { LibraryError, MAX_QUEUE_LENGTH, OFFER_MS } from '../services/libraryRules.js';
import { FakeCollection } from './helpers/fakeCollection.js';

const HOLDING = ['Active', 'ReturnRequested'];
const QUEUED = ['Waiting', 'Offered'];

// Campus time is UTC+2 in winter, so noon UTC is the same calendar day in Cairo.
const day = (n, minutes = 0) => new Date(Date.UTC(2026, 11, 10 + n, 10, minutes));

function harness() {
  const Book = new FakeCollection({
    defaults: () => ({ active: true, courses: [], isbn: '', publisher: '', year: null, description: '' }),
    unique: [{ fields: ['title', 'author'] }],
  });
  const Copy = new FakeCollection({ defaults: () => ({ status: 'Available', reservedFor: null, reservedUntil: null, active: true }) });
  const Loan = new FakeCollection({
    defaults: () => ({
      status: 'Active',
      returnDeniedCount: 0,
      extensionCount: 0,
      reminders: { dueTomorrowAt: null, dueTodayAt: null, overdueAt: null },
    }),
    unique: [{ fields: ['student', 'book'], when: (doc) => HOLDING.includes(doc.status) }],
  });
  const Waitlist = new FakeCollection({
    defaults: () => ({ status: 'Waiting', joinedAt: new Date(), offeredAt: null, offerExpiresAt: null, copy: null }),
    unique: [{ fields: ['student', 'book'], when: (doc) => QUEUED.includes(doc.status) }],
  });
  const Student = new FakeCollection();
  const User = new FakeCollection();
  const Course = new FakeCollection();
  const notifications = [];
  const myCourses = new Map();
  const service = createLibraryService({
    Book, Copy, Loan, Waitlist, Student, User, Course,
    notify: async (n) => { notifications.push(n); },
    getStudentCourseCodes: async (id) => myCourses.get(String(id)) || [],
  });

  let studentCount = 0;
  const h = {
    Book, Copy, Loan, Waitlist, Student, User, Course, notifications, myCourses, service,
    async student() {
      studentCount += 1;
      return Student.create({
        fullName: `Student ${studentCount}`,
        studentId: `61-3010${studentCount}`,
        email: `student${studentCount}@student.guc.edu.eg`,
      });
    },
    async admin() { return User.create({ role: 'ADMINISTRATOR', accountStatus: 'ACTIVE', fullName: 'Admin' }); },
    async book(title, { copies = 1, ...rest } = {}) {
      const book = await Book.create({ title, author: `Author of ${title}`, field: 'Computer Science', ...rest });
      for (let n = 1; n <= copies; n += 1) await Copy.create({ book: book._id, copyNumber: n });
      return book;
    },
    sent: (type, recipient) => notifications.filter((n) => n.type === type && (!recipient || String(n.recipientId) === String(recipient._id))),
  };
  return h;
}

const rejects = (promise, code) =>
  assert.rejects(promise, (error) => error instanceof LibraryError && error.code === code && Boolean(error.hint), `expected ${code}`);

test('borrowing takes a copy, sets the due date and updates availability', async () => {
  const h = harness();
  const [a, b] = [await h.student(), await h.student()];
  const book = await h.book('Compilers', { copies: 2 });

  const loan = await h.service.borrowBook({ studentId: a._id, bookId: book._id, days: 2, now: day(0) });
  assert.equal(loan.borrowedOn, '2026-12-10');
  assert.equal(loan.dueDate, '2026-12-12');
  assert.equal(loan.copyNumber, 1);
  assert.equal(loan.studentId, a.studentId, 'the loan keeps the student ID for the Administrator');

  let row = (await h.service.listBooks({ studentId: a._id, now: day(0) })).books[0];
  assert.equal(row.totalCopies, 2);
  assert.equal(row.availableCopies, 1);
  assert.equal(row.status, 'Available');
  assert.equal(row.myLoan.daysLeft, 2);

  await h.service.borrowBook({ studentId: b._id, bookId: book._id, days: 3, now: day(0) });
  row = (await h.service.listBooks({ studentId: b._id, now: day(0) })).books[0];
  assert.equal(row.status, 'Borrowed');
  assert.deepEqual(row.returns.map((r) => [r.copyNumber, r.daysLeft]), [[1, 2], [2, 3]], 'copy 1 back in 2 days, copy 2 back in 3 days');
});

test('invalid requests are refused with a clear error and hint', async () => {
  const h = harness();
  const s = await h.student();
  const book = await h.book('Networks', { copies: 1 });
  for (const days of [0, 4, 1.5, 'x']) {
    await rejects(h.service.borrowBook({ studentId: s._id, bookId: book._id, days, now: day(0) }), 'INVALID_LOAN_DAYS');
  }
  await rejects(h.service.borrowBook({ studentId: s._id, bookId: s._id, days: 1, now: day(0) }), 'BOOK_NOT_FOUND');
  await h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 1, now: day(0) });
  await rejects(h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 1, now: day(0) }), 'ALREADY_BORROWED');
});

test('a student can hold at most 3 books and an overdue book blocks borrowing', async () => {
  const h = harness();
  const s = await h.student();
  const books = [await h.book('A'), await h.book('B'), await h.book('C'), await h.book('D')];
  for (const book of books.slice(0, 3)) await h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 3, now: day(0) });
  await rejects(h.service.borrowBook({ studentId: s._id, bookId: books[3]._id, days: 1, now: day(0) }), 'LOAN_LIMIT_REACHED');

  const t = await h.student();
  const oneDayBook = await h.book('E');
  await h.service.borrowBook({ studentId: t._id, bookId: oneDayBook._id, days: 1, now: day(0) });
  // two days later the one-day loan is overdue
  await rejects(h.service.borrowBook({ studentId: t._id, bookId: books[3]._id, days: 1, now: day(2) }), 'OVERDUE_BOOK');
});

test('two students racing for the last copy: exactly one gets it', async () => {
  const h = harness();
  const [a, b, c] = [await h.student(), await h.student(), await h.student()];
  const book = await h.book('Rare book', { copies: 1 });
  const results = await Promise.allSettled([a, b, c].map((s) => h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 1, now: day(0) })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'NO_COPY_AVAILABLE'));
});

test('waiting list: only when nothing is on the shelf, one place per student, at most 5', async () => {
  const h = harness();
  const holder = await h.student();
  const book = await h.book('Popular', { copies: 1 });
  const first = await h.student();
  await rejects(h.service.joinQueue({ studentId: first._id, bookId: book._id, now: day(0) }), 'COPY_AVAILABLE');

  await h.service.borrowBook({ studentId: holder._id, bookId: book._id, days: 3, now: day(0) });
  await rejects(h.service.joinQueue({ studentId: holder._id, bookId: book._id, now: day(0) }), 'ALREADY_BORROWED');
  await h.service.joinQueue({ studentId: first._id, bookId: book._id, now: day(0) });
  await rejects(h.service.joinQueue({ studentId: first._id, bookId: book._id, now: day(0) }), 'ALREADY_IN_QUEUE');

  for (let i = 1; i < MAX_QUEUE_LENGTH; i += 1) {
    const s = await h.student();
    await h.service.joinQueue({ studentId: s._id, bookId: book._id, now: day(0) });
  }
  const late = await h.student();
  await rejects(h.service.joinQueue({ studentId: late._id, bookId: book._id, now: day(0) }), 'QUEUE_FULL');

  const row = (await h.service.listBooks({ studentId: first._id, now: day(0) })).books[0];
  assert.equal(row.queueLength, MAX_QUEUE_LENGTH);
  assert.equal(row.queueFull, true);
  assert.equal(row.myQueueEntry.position, 1);
});

test('return flow: student reports it, the Administrator confirms, the next student gets 30 minutes', async () => {
  const h = harness();
  const admin = await h.admin();
  const [s1, s2, s3, outsider] = [await h.student(), await h.student(), await h.student(), await h.student()];
  const book = await h.book('Hot title', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: s1._id, bookId: book._id, days: 3, now: day(0) });
  await h.service.joinQueue({ studentId: s2._id, bookId: book._id, now: day(0, 1) });
  await h.service.joinQueue({ studentId: s3._id, bookId: book._id, now: day(0, 2) });

  await h.service.requestReturn({ studentId: s1._id, loanId: loan._id, now: day(1) });
  assert.equal(h.sent('LIBRARY_RETURN_REQUESTED', admin).length, 1, 'the Administrator is asked to verify');
  assert.equal((await h.Loan.findOne({ _id: loan._id })).status, 'ReturnRequested');
  await rejects(h.service.borrowBook({ studentId: outsider._id, bookId: book._id, days: 1, now: day(1) }), 'NO_COPY_AVAILABLE');
  await rejects(h.service.requestReturn({ studentId: s1._id, loanId: loan._id, now: day(1) }), 'RETURN_NOT_AVAILABLE');

  await h.service.confirmReturn({ adminId: admin._id, loanId: loan._id, now: day(1, 5) });
  assert.equal(h.sent('LIBRARY_RETURN_CONFIRMED', s1).length, 1);
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', s2).length, 1, 'the first in line is told the book is ready');
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', s3).length, 0);
  const copy = await h.Copy.findOne({ book: book._id });
  assert.equal(copy.status, 'Reserved');
  assert.equal(copy.reservedUntil.getTime(), day(1, 5).getTime() + OFFER_MS);

  // nobody else can take the held copy, not even someone who is not in the queue
  await rejects(h.service.borrowBook({ studentId: outsider._id, bookId: book._id, days: 1, now: day(1, 10) }), 'NO_COPY_AVAILABLE');
  const s3Entry = await h.Waitlist.findOne({ student: s3._id });
  await rejects(h.service.claimOffer({ studentId: s3._id, entryId: s3Entry._id, days: 1, now: day(1, 10) }), 'NO_ACTIVE_OFFER');

  const s2Entry = await h.Waitlist.findOne({ student: s2._id });
  const claimed = await h.service.claimOffer({ studentId: s2._id, entryId: s2Entry._id, days: 2, now: day(1, 20) });
  assert.equal(claimed.dueDate, '2026-12-13');
  assert.equal((await h.Waitlist.findOne({ student: s2._id })).status, 'Claimed');
  assert.equal((await h.Waitlist.findOne({ student: s3._id })).status, 'Waiting', 'the next student keeps waiting');
});

test('an unclaimed offer moves on after 30 minutes, and goes back on the shelf for anyone if nobody is left', async () => {
  const h = harness();
  const admin = await h.admin();
  const [s1, s2, s3, anyone] = [await h.student(), await h.student(), await h.student(), await h.student()];
  const book = await h.book('Expiring', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: s1._id, bookId: book._id, days: 1, now: day(0) });
  await h.service.joinQueue({ studentId: s2._id, bookId: book._id, now: day(0, 1) });
  await h.service.joinQueue({ studentId: s3._id, bookId: book._id, now: day(0, 2) });
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan._id, now: day(0, 10) });

  const s2Entry = await h.Waitlist.findOne({ student: s2._id });
  await rejects(h.service.claimOffer({ studentId: s2._id, entryId: s2Entry._id, days: 1, now: day(0, 41) }), 'OFFER_EXPIRED');
  assert.equal(h.sent('LIBRARY_OFFER_EXPIRED', s2).length, 1);
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', s3).length, 1, 'the offer passed to the next student');

  const released = await h.service.runMaintenance({ now: day(0, 80) });
  assert.equal(released.releasedOffers, 1);
  assert.equal((await h.Copy.findOne({ book: book._id })).status, 'Available', 'nobody left in line: back on the shelf');
  assert.equal(h.notifications.filter((n) => n.type === 'LIBRARY_BOOK_AVAILABLE').length, 2, 'no extra notification when it goes back on the shelf');
  await h.service.borrowBook({ studentId: anyone._id, bookId: book._id, days: 1, now: day(0, 81) });
});

test('leaving the line while holding an offer passes the copy on', async () => {
  const h = harness();
  const admin = await h.admin();
  const [s1, s2, s3] = [await h.student(), await h.student(), await h.student()];
  const book = await h.book('Pass it on', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: s1._id, bookId: book._id, days: 1, now: day(0) });
  await h.service.joinQueue({ studentId: s2._id, bookId: book._id, now: day(0, 1) });
  await h.service.joinQueue({ studentId: s3._id, bookId: book._id, now: day(0, 2) });
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan._id, now: day(0, 10) });
  await h.service.leaveQueue({ studentId: s2._id, bookId: book._id, now: day(0, 11) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', s3).length, 1);
  await rejects(h.service.leaveQueue({ studentId: s2._id, bookId: book._id, now: day(0, 12) }), 'NOT_IN_QUEUE');
});

test('when the Administrator cannot find the book the loan stays open and the student is told', async () => {
  const h = harness();
  const admin = await h.admin();
  const s = await h.student();
  const book = await h.book('Missing', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 1, now: day(0) });
  await h.service.requestReturn({ studentId: s._id, loanId: loan._id, now: day(2) });
  await h.service.denyReturn({ loanId: loan._id, now: day(2, 5) });

  assert.equal((await h.Loan.findOne({ _id: loan._id })).status, 'Active');
  assert.equal(h.sent('LIBRARY_RETURN_DENIED', s).length, 1);
  assert.equal(h.sent('LIBRARY_OVERDUE', s).length, 1, 'the due date has passed, so the student is also told it is overdue');
  await h.service.sweepReminders({ now: day(2, 10) });
  assert.equal(h.sent('LIBRARY_OVERDUE', s).length, 1, 'no duplicate overdue notice');
  await rejects(h.service.denyReturn({ loanId: loan._id, now: day(2, 11) }), 'NO_PENDING_RETURN');
  assert.equal(admin.role, 'ADMINISTRATOR');
});

test('an Administrator can record a book received without the student saying anything', async () => {
  const h = harness();
  const admin = await h.admin();
  const s = await h.student();
  const book = await h.book('Walk-in return', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 2, now: day(0) });
  const lookup = await h.service.adminStudentLookup({ studentId: s.studentId });
  assert.equal(lookup.student.fullName, s.fullName, 'the Administrator sees the name to confirm');
  assert.equal(lookup.loans.length, 1);

  await h.service.confirmReturn({ adminId: admin._id, loanId: lookup.loans[0].id, now: day(1) });
  const after = await h.Loan.findOne({ _id: loan._id });
  assert.equal(after.status, 'Returned');
  assert.equal(after.returnMethod, 'Admin-received');
  assert.equal((await h.Copy.findOne({ book: book._id })).status, 'Available');
  await rejects(h.service.confirmReturn({ adminId: admin._id, loanId: loan._id, now: day(1) }), 'ALREADY_RETURNED');

  const history = await h.service.listMyLoans({ studentId: s._id, view: 'history', now: day(1) });
  assert.equal(history.loans.length, 1);
  assert.equal((await h.service.listMyLoans({ studentId: s._id, view: 'current', now: day(1) })).loans.length, 0);
});

test('extending: never more than 3 days in total, tells the Administrator and the students waiting', async () => {
  const h = harness();
  const admin = await h.admin();
  const [s, waiter] = [await h.student(), await h.student()];
  const book = await h.book('Extendable', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 1, now: day(0) });
  await h.service.joinQueue({ studentId: waiter._id, bookId: book._id, now: day(0, 1) });

  await rejects(h.service.extendLoan({ studentId: s._id, loanId: loan._id, extraDays: 3, now: day(0, 5) }), 'INVALID_EXTENSION_DAYS');
  const extended = await h.service.extendLoan({ studentId: s._id, loanId: loan._id, extraDays: 2, now: day(0, 5) });
  assert.equal(extended.days, 3);
  assert.equal(extended.dueDate, '2026-12-13');
  assert.equal(h.sent('LIBRARY_LOAN_EXTENDED', admin).length, 1);
  assert.equal(h.sent('LIBRARY_RETURN_DATE_UPDATED', waiter).length, 1);
  await rejects(h.service.extendLoan({ studentId: s._id, loanId: loan._id, extraDays: 1, now: day(0, 6) }), 'EXTENSION_LIMIT_REACHED');

  const row = (await h.service.listBooks({ studentId: waiter._id, now: day(0, 6) })).books[0];
  assert.equal(row.returns[0].daysLeft, 3, 'the next available time is updated');

  const other = await h.student();
  const second = await h.book('Late one');
  const late = await h.service.borrowBook({ studentId: other._id, bookId: second._id, days: 1, now: day(0) });
  await rejects(h.service.extendLoan({ studentId: other._id, loanId: late._id, extraDays: 1, now: day(2) }), 'LOAN_OVERDUE');
  await rejects(h.service.extendLoan({ studentId: s._id, loanId: late._id, extraDays: 1, now: day(0) }), 'LOAN_NOT_FOUND');
});

test('reminders: due tomorrow, due today and overdue, each sent once; none for a one-day loan the day before', async () => {
  const h = harness();
  const s = await h.student();
  const t = await h.student();
  const long = await h.book('Three days');
  const short = await h.book('One day');
  await h.service.borrowBook({ studentId: s._id, bookId: long._id, days: 3, now: day(0) }); // due Dec 13
  await h.service.borrowBook({ studentId: t._id, bookId: short._id, days: 1, now: day(0) }); // due Dec 11

  await h.service.sweepReminders({ now: day(0, 30) });
  assert.equal(h.notifications.length, 0);

  await h.service.sweepReminders({ now: day(2) }); // Dec 12: three-day loan is due tomorrow; one-day loan is overdue
  await h.service.sweepReminders({ now: day(2, 30) });
  assert.equal(h.sent('LIBRARY_DUE_TOMORROW', s).length, 1);
  assert.equal(h.sent('LIBRARY_OVERDUE', t).length, 1);

  await h.service.sweepReminders({ now: day(3) });
  assert.equal(h.sent('LIBRARY_DUE_TODAY', s).length, 1);
  await h.service.sweepReminders({ now: day(4) });
  await h.service.sweepReminders({ now: day(5) });
  assert.equal(h.sent('LIBRARY_OVERDUE', s).length, 1);
  assert.equal(h.sent('LIBRARY_DUE_TOMORROW', t).length, 0, 'a one-day borrower is not told it is due tomorrow');
  assert.equal(h.sent('LIBRARY_DUE_TODAY', t).length, 0, 'it was already overdue before its due-today sweep ran');
});

test('a one-day loan gets a due-today notice on the day', async () => {
  const h = harness();
  const s = await h.student();
  const book = await h.book('Today');
  await h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 1, now: day(0) });
  await h.service.sweepReminders({ now: day(0, 30) });
  assert.equal(h.notifications.length, 0, 'borrowed today, due tomorrow: the student already knows');
  await h.service.sweepReminders({ now: day(1) });
  assert.equal(h.sent('LIBRARY_DUE_TODAY', s).length, 1);
});

test('the Administrator sees who is overdue, with name, email and ID, plus counts for every view', async () => {
  const h = harness();
  const admin = await h.admin();
  const [late, fine, waiting] = [await h.student(), await h.student(), await h.student()];
  const [b1, b2, b3] = [await h.book('Late book'), await h.book('Fine book'), await h.book('Pending book')];
  await h.service.borrowBook({ studentId: late._id, bookId: b1._id, days: 1, now: day(0) });
  await h.service.borrowBook({ studentId: fine._id, bookId: b2._id, days: 3, now: day(0) });
  const pending = await h.service.borrowBook({ studentId: waiting._id, bookId: b3._id, days: 1, now: day(0) });
  await h.service.requestReturn({ studentId: waiting._id, loanId: pending._id, now: day(2) });

  const overdue = await h.service.adminListLoans({ view: 'overdue', now: day(2) });
  assert.equal(overdue.loans.length, 1);
  assert.deepEqual(
    [overdue.loans[0].student.fullName, overdue.loans[0].student.studentId, overdue.loans[0].student.email, overdue.loans[0].bookTitle],
    [late.fullName, late.studentId, late.email, 'Late book']
  );
  assert.equal(overdue.loans[0].overdue, true);
  assert.deepEqual(overdue.counts, { active: 3, overdue: 1, pending: 1, returned: 0 });
  assert.equal((await h.service.adminListLoans({ view: 'pending', now: day(2) })).loans[0].student.studentId, waiting.studentId);
  assert.equal((await h.service.adminListLoans({ view: 'active', q: fine.studentId, now: day(2) })).loans.length, 1);
  await rejects(h.service.adminListLoans({ view: 'nope' }), 'INVALID_VIEW');
  await rejects(h.service.adminStudentLookup({ studentId: '123' }), 'INVALID_STUDENT_ID');
  await rejects(h.service.adminStudentLookup({ studentId: '99-99999' }), 'STUDENT_NOT_FOUND');
  assert.ok(admin);
});

test('catalogue search: title or author, field, course, my courses, and clear errors for bad input', async () => {
  const h = harness();
  const s = await h.student();
  await h.Course.create({ code: 'CSEN 701', name: 'Embedded System Architecture' });
  await h.Course.create({ code: 'CSEN 703', name: 'Analysis and Design of Algorithms' });
  await h.book('Embedded C', { courses: ['CSEN 701'], field: 'Computer Engineering', author: 'Michael Barr' });
  await h.book('Algorithms', { courses: ['CSEN 703'], author: 'Cormen' });
  await h.book('Atomic Habits', { courses: [], field: 'General Reading', author: 'James Clear' });
  h.myCourses.set(String(s._id), ['CSEN 703']);

  const titles = async (params) => (await h.service.listBooks({ studentId: s._id, now: day(0), ...params })).books.map((b) => b.title);
  assert.deepEqual(await titles({}), ['Algorithms', 'Atomic Habits', 'Embedded C']);
  assert.deepEqual(await titles({ q: 'barr' }), ['Embedded C'], 'search matches the author');
  assert.deepEqual(await titles({ q: 'algo' }), ['Algorithms']);
  assert.deepEqual(await titles({ field: 'General Reading' }), ['Atomic Habits']);
  assert.deepEqual(await titles({ course: 'csen701' }), ['Embedded C']);
  assert.deepEqual(await titles({ field: 'Computer Engineering', course: 'CSEN 703' }), [], 'filters combine');
  assert.deepEqual(await titles({ mine: true }), ['Algorithms'], 'only books for the courses in my schedule');
  assert.deepEqual(await titles({ q: '.*' }), [], 'search text is not treated as a pattern');

  await rejects(h.service.listBooks({ field: 'Cooking' }), 'INVALID_FIELD');
  await rejects(h.service.listBooks({ course: 'banana' }), 'INVALID_COURSE');
  await rejects(h.service.listBooks({ page: 0 }), 'INVALID_PAGE');
  await rejects(h.service.listBooks({ limit: 500 }), 'INVALID_LIMIT');

  const filters = await h.service.getFilters();
  assert.deepEqual(filters.courses, [{ code: 'CSEN 701', name: 'Embedded System Architecture' }, { code: 'CSEN 703', name: 'Analysis and Design of Algorithms' }]);
  assert.ok(filters.fields.includes('General Reading'));
});

test('administrators add books and copies; copies in use and borrowed books cannot be removed', async () => {
  const h = harness();
  const admin = await h.admin();
  const s = await h.student();
  await h.Course.create({ code: 'CSEN 701', name: 'Embedded System Architecture' });

  await rejects(h.service.adminCreateBook({ input: { title: '', author: 'x', field: 'Management', copies: 1 } }), 'TITLE_REQUIRED');
  await rejects(h.service.adminCreateBook({ input: { title: 'T', author: 'A', field: 'Cooking', copies: 1 } }), 'INVALID_FIELD');
  await rejects(h.service.adminCreateBook({ input: { title: 'T', author: 'A', field: 'Management', copies: 0 } }), 'INVALID_COPIES');
  await rejects(h.service.adminCreateBook({ input: { title: 'T', author: 'A', field: 'Management', courses: ['CSEN 999'], copies: 1 } }), 'COURSE_NOT_FOUND');

  const book = await h.service.adminCreateBook({ input: { title: 'New Book', author: 'Writer', field: 'Management', courses: ['csen701'], copies: 2 }, now: day(0) });
  assert.deepEqual(book.courses, ['CSEN 701']);
  assert.equal(await h.Copy.countDocuments({ book: book._id, active: true }), 2);
  await rejects(h.service.adminCreateBook({ input: { title: 'New Book', author: 'Writer', field: 'Management', copies: 1 } }), 'BOOK_EXISTS');

  await h.service.adminUpdateBook({ bookId: book._id, input: { copies: 4 }, now: day(0) });
  assert.equal(await h.Copy.countDocuments({ book: book._id, active: true }), 4);
  await h.service.adminUpdateBook({ bookId: book._id, input: { copies: 1 }, now: day(0) });
  assert.equal(await h.Copy.countDocuments({ book: book._id, active: true }), 1);

  const loan = await h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 1, now: day(0) });
  await rejects(h.service.adminUpdateBook({ bookId: book._id, input: { copies: 0 } }), 'INVALID_COPIES');
  await rejects(h.service.adminUpdateBook({ bookId: book._id, input: { field: 'Cooking' } }), 'INVALID_FIELD');
  await rejects(h.service.adminRemoveBook({ bookId: book._id }), 'BOOK_IN_USE');
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan._id, now: day(0, 5) });
  await h.service.adminRemoveBook({ bookId: book._id });
  assert.equal((await h.service.listBooks({ now: day(0, 6) })).books.length, 0, 'a removed book is no longer listed');
  await rejects(h.service.borrowBook({ studentId: s._id, bookId: book._id, days: 1, now: day(0, 7) }), 'BOOK_NOT_FOUND');
});

test('adding a copy while students are waiting offers it to the first in line', async () => {
  const h = harness();
  const [holder, waiter] = [await h.student(), await h.student()];
  const book = await h.book('Added later', { copies: 1 });
  await h.service.borrowBook({ studentId: holder._id, bookId: book._id, days: 3, now: day(0) });
  await h.service.joinQueue({ studentId: waiter._id, bookId: book._id, now: day(0, 1) });
  await h.service.adminUpdateBook({ bookId: book._id, input: { copies: 2 }, now: day(0, 5) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', waiter).length, 1);
});

test('copies that are borrowed cannot be withdrawn, and nothing changes when the request fails', async () => {
  const h = harness();
  const [s1, s2] = [await h.student(), await h.student()];
  const book = await h.book('Three copies', { copies: 3 });
  await h.service.borrowBook({ studentId: s1._id, bookId: book._id, days: 1, now: day(0) });
  await h.service.borrowBook({ studentId: s2._id, bookId: book._id, days: 1, now: day(0) });
  await rejects(h.service.adminUpdateBook({ bookId: book._id, input: { copies: 1 } }), 'COPIES_IN_USE');
  assert.equal(await h.Copy.countDocuments({ book: book._id, active: true }), 3, 'no copy was withdrawn by the failed request');
  await h.service.adminUpdateBook({ bookId: book._id, input: { copies: 2 } });
  assert.equal(await h.Copy.countDocuments({ book: book._id, active: true }), 2, 'the free copy can be withdrawn');
});

test('the search box also finds books by field and by course code or course name', async () => {
  const h = harness();
  await h.Course.create({ code: 'CSEN 701', name: 'Embedded System Architecture' });
  await h.Course.create({ code: 'CSEN 703', name: 'Analysis and Design of Algorithms' });
  await h.book('Embedded C', { courses: ['CSEN 701'], field: 'Computer Engineering', author: 'Michael Barr' });
  await h.book('Algorithms', { courses: ['CSEN 703'], field: 'Computer Science', author: 'Cormen' });
  await h.book('Atomic Habits', { courses: [], field: 'General Reading', author: 'James Clear' });

  const titles = async (q) => (await h.service.listBooks({ q, now: day(0) })).books.map((b) => b.title);
  assert.deepEqual(await titles('csen701'), ['Embedded C'], 'course code typed without a space');
  assert.deepEqual(await titles('CSEN 703'), ['Algorithms']);
  assert.deepEqual(await titles('csen 70'), ['Algorithms', 'Embedded C'], 'part of a course code');
  assert.deepEqual(await titles('embedded system'), ['Embedded C'], 'course name');
  assert.deepEqual(await titles('general'), ['Atomic Habits'], 'field');
  assert.deepEqual(await titles('engineering'), ['Embedded C'], 'field');
  assert.deepEqual(await titles('zzz nothing'), []);
});

test('two copies come back with three students waiting: the first two are each offered a copy, the third waits, outsiders cannot borrow', async () => {
  const h = harness();
  const admin = await h.admin();
  const [h1, h2, a, b, c, outsider] = [await h.student(), await h.student(), await h.student(), await h.student(), await h.student(), await h.student()];
  const book = await h.book('Two copies', { copies: 2 });
  const loan1 = await h.service.borrowBook({ studentId: h1._id, bookId: book._id, days: 3, now: day(0) });
  const loan2 = await h.service.borrowBook({ studentId: h2._id, bookId: book._id, days: 3, now: day(0) });
  for (const [student, minute] of [[a, 1], [b, 2], [c, 3]]) await h.service.joinQueue({ studentId: student._id, bookId: book._id, now: day(0, minute) });

  await h.service.confirmReturn({ adminId: admin._id, loanId: loan1._id, now: day(1, 0) });
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan2._id, now: day(1, 5) });

  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 1, 'first in line is notified');
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', b).length, 1, 'second in line is notified for the second copy');
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', c).length, 0, 'third in line is not notified');
  const copies = await h.Copy.find({ book: book._id });
  assert.deepEqual(copies.map((copy) => copy.status), ['Reserved', 'Reserved']);
  assert.notEqual(String(copies[0].reservedFor), String(copies[1].reservedFor), 'each copy is held for a different student');

  // someone who is not in the line cannot take either held copy
  await rejects(h.service.borrowBook({ studentId: outsider._id, bookId: book._id, days: 1, now: day(1, 10) }), 'NO_COPY_AVAILABLE');
  const row = (await h.service.listBooks({ studentId: outsider._id, now: day(1, 10) })).books[0];
  assert.equal(row.availableCopies, 0);
  assert.equal(row.heldCopies, 2);
  assert.equal(row.queueLength, 3, 'the offered students and the waiting one all still count in the line');

  // the third student cannot jump in, and the two offers run on their own clocks
  const cEntry = await h.Waitlist.findOne({ student: c._id });
  await rejects(h.service.claimOffer({ studentId: c._id, entryId: cEntry._id, days: 1, now: day(1, 10) }), 'NO_ACTIVE_OFFER');
  await h.service.runMaintenance({ now: day(1, 33) }); // 33 min: the first offer (made at :00) has expired, the second (made at :05) has not
  assert.equal(h.sent('LIBRARY_OFFER_EXPIRED', a).length, 1);
  assert.equal(h.sent('LIBRARY_OFFER_EXPIRED', b).length, 0);
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', c).length, 1, 'the expired copy passes to the third student');

  // the second student still has a valid offer and can claim it
  const bEntry = await h.Waitlist.findOne({ student: b._id });
  const claimed = await h.service.claimOffer({ studentId: b._id, entryId: bEntry._id, days: 2, now: day(1, 34) });
  assert.equal(claimed.days, 2);
});

test('two copies come back with one student waiting: one copy is offered, the other goes on the shelf for anyone', async () => {
  const h = harness();
  const admin = await h.admin();
  const [h1, h2, a, anyone] = [await h.student(), await h.student(), await h.student(), await h.student()];
  const book = await h.book('Two copies, one waiting', { copies: 2 });
  const loan1 = await h.service.borrowBook({ studentId: h1._id, bookId: book._id, days: 3, now: day(0) });
  const loan2 = await h.service.borrowBook({ studentId: h2._id, bookId: book._id, days: 3, now: day(0) });
  await h.service.joinQueue({ studentId: a._id, bookId: book._id, now: day(0, 1) });

  await h.service.confirmReturn({ adminId: admin._id, loanId: loan1._id, now: day(1, 0) });
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan2._id, now: day(1, 5) });

  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 1);
  assert.equal(h.notifications.filter((n) => n.type === 'LIBRARY_BOOK_AVAILABLE').length, 1, 'only one notification: the spare copy is not announced');
  const statuses = (await h.Copy.find({ book: book._id })).map((copy) => copy.status).sort();
  assert.deepEqual(statuses, ['Available', 'Reserved']);
  const loan = await h.service.borrowBook({ studentId: anyone._id, bookId: book._id, days: 1, now: day(1, 10) });
  assert.ok(loan, 'anyone can borrow the spare copy straight away');
});

test('withdrawing some copies leaves the others borrowable, and students never see the withdrawn ones', async () => {
  const h = harness();
  const [a, b] = [await h.student(), await h.student()];
  const book = await h.book('Three copies', { copies: 3 });

  await rejects(h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, copies: [9], now: day(0) }), 'COPY_NOT_FOUND');
  await rejects(h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, copies: [], now: day(0) }), 'INVALID_COPIES');
  await rejects(h.service.adminSetCirculation({ bookId: book._id, inCirculation: 'no', now: day(0) }), 'INVALID_CIRCULATION');

  const result = await h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, copies: [2, 3], reason: 'Exam week', now: day(0) });
  assert.deepEqual(result, { withdrawn: 2, pendingReturn: 0, cancelledBookings: 0 });
  let row = (await h.service.listBooks({ studentId: a._id, now: day(0, 1) })).books[0];
  assert.equal(row.status, 'Available');
  assert.equal(row.availableCopies, 1);
  assert.equal(row.totalCopies, 1, 'students only count copies that are in circulation');
  assert.equal(row.ownedCopies, 3);
  assert.deepEqual(row.withdrawnCopies.map((c) => c.copyNumber), [2, 3]);

  await h.service.borrowBook({ studentId: a._id, bookId: book._id, days: 1, now: day(0, 2) });
  await rejects(h.service.borrowBook({ studentId: b._id, bookId: book._id, days: 1, now: day(0, 3) }), 'NO_COPY_AVAILABLE');
  await h.service.joinQueue({ studentId: b._id, bookId: book._id, now: day(0, 4) });
  await rejects(h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, copies: [2, 3], now: day(0, 5) }), 'NOTHING_TO_WITHDRAW');

  // putting copy 2 back offers it to the student waiting
  const back = await h.service.adminSetCirculation({ bookId: book._id, inCirculation: true, copies: [2], now: day(1) });
  assert.deepEqual(back, { restored: 1 });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', b).length, 1);
  row = (await h.service.listBooks({ studentId: a._id, now: day(1, 1) })).books[0];
  assert.deepEqual(row.withdrawnCopies.map((c) => c.copyNumber), [3]);
  await rejects(h.service.adminSetCirculation({ bookId: book._id, inCirculation: true, copies: [2], now: day(1, 2) }), 'NOTHING_TO_RESTORE');
});

test('withdrawing every copy: nobody can borrow, students can still wait, and putting copies back notifies the line', async () => {
  const h = harness();
  const [a, b, anyone] = [await h.student(), await h.student(), await h.student()];
  const book = await h.book('Kept in the library', { copies: 1 });

  await h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, reason: 'Used for the exam week', now: day(0) });
  await rejects(h.service.borrowBook({ studentId: anyone._id, bookId: book._id, days: 1, now: day(0, 1) }), 'NO_COPY_AVAILABLE');
  const row = (await h.service.listBooks({ studentId: a._id, now: day(0, 1) })).books[0];
  assert.equal(row.status, 'OutOfCirculation');
  assert.equal(row.circulationReason, 'Used for the exam week');

  await h.service.joinQueue({ studentId: a._id, bookId: book._id, now: day(0, 2) });
  await h.service.joinQueue({ studentId: b._id, bookId: book._id, now: day(0, 3) });
  assert.equal(h.notifications.length, 0, 'nobody is notified while the copies are withdrawn');

  await h.service.adminSetCirculation({ bookId: book._id, inCirculation: true, now: day(1) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 1, 'first in line is notified when it is back');
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', b).length, 0);
  await rejects(h.service.borrowBook({ studentId: anyone._id, bookId: book._id, days: 1, now: day(1, 1) }), 'NO_COPY_AVAILABLE');
  const entry = await h.Waitlist.findOne({ student: a._id });
  assert.ok(await h.service.claimOffer({ studentId: a._id, entryId: entry._id, days: 1, now: day(1, 5) }), 'and can borrow it');
});

test('withdrawing a copy a student is borrowing cancels their booking, tells them and puts them first in line', async () => {
  const h = harness();
  const admin = await h.admin();
  const [holder, a] = [await h.student(), await h.student()];
  const book = await h.book('Taken from a student', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: holder._id, bookId: book._id, days: 3, now: day(0) });
  await h.service.joinQueue({ studentId: a._id, bookId: book._id, now: day(0, 1) });

  const result = await h.service.adminSetCirculation({ adminId: admin._id, bookId: book._id, inCirculation: false, reason: 'Water damage', now: day(0, 5) });
  assert.deepEqual(result, { withdrawn: 1, pendingReturn: 0, cancelledBookings: 1 });
  assert.equal((await h.Loan.findOne({ _id: loan._id })).status, 'Cancelled');
  assert.equal(h.sent('LIBRARY_BOOKING_CANCELLED', holder).length, 1, 'the student is told their book is not available');
  assert.match(h.sent('LIBRARY_BOOKING_CANCELLED', holder)[0].message, /taken out of circulation \(Water damage\)/);

  const row = (await h.service.listBooks({ studentId: holder._id, now: day(0, 6) })).books[0];
  assert.equal(row.myQueueEntry.position, 1, 'and is first in line, ahead of the student already waiting');
  assert.equal(row.myLoan, null);
  assert.deepEqual(row.returns, [], 'the copy no longer shows a return date');
  assert.deepEqual(row.withdrawnCopies, [{ copyNumber: 1, reason: 'Water damage', pending: false }]);
  assert.equal(row.status, 'OutOfCirculation');
  assert.equal((await h.service.listMyLoans({ studentId: holder._id, view: 'current', now: day(0, 6) })).loans.length, 0);

  await h.service.adminSetCirculation({ bookId: book._id, inCirculation: true, now: day(1) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', holder).length, 1, 'the cancelled student is offered the copy first');
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 0);
});

test('withdrawing a borrowed copy while another copy is on the shelf hands the student that copy at once', async () => {
  const h = harness();
  const [holder] = [await h.student()];
  const book = await h.book('Spare on the shelf', { copies: 2 });
  await h.service.borrowBook({ studentId: holder._id, bookId: book._id, days: 3, now: day(0) });
  await h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, copies: [1], now: day(0, 5) });
  assert.equal(h.sent('LIBRARY_BOOKING_CANCELLED', holder).length, 1);
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', holder).length, 1, 'copy 2 is offered right away');
});

test('a copy whose return the student already reported leaves circulation once the return is confirmed', async () => {
  const h = harness();
  const admin = await h.admin();
  const [holder, a] = [await h.student(), await h.student()];
  const book = await h.book('Returned, then withdrawn', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: holder._id, bookId: book._id, days: 3, now: day(0) });
  await h.service.joinQueue({ studentId: a._id, bookId: book._id, now: day(0, 1) });
  await h.service.requestReturn({ studentId: holder._id, loanId: loan._id, now: day(0, 2) });

  const result = await h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, reason: 'Torn cover', now: day(0, 5) });
  assert.deepEqual(result, { withdrawn: 0, pendingReturn: 1, cancelledBookings: 0 });
  assert.equal(h.sent('LIBRARY_BOOKING_CANCELLED', holder).length, 0, 'their return is still being checked');

  await h.service.confirmReturn({ adminId: admin._id, loanId: loan._id, now: day(1) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 0, 'the returned copy is not offered');
  assert.equal((await h.Copy.findOne({ book: book._id })).status, 'Withdrawn');
  await h.service.adminSetCirculation({ bookId: book._id, inCirculation: true, now: day(2) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 1);
});

test('cancelling a pending withdrawal keeps the copy in circulation', async () => {
  const h = harness();
  const admin = await h.admin();
  const [holder, a] = [await h.student(), await h.student()];
  const book = await h.book('Changed my mind', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: holder._id, bookId: book._id, days: 3, now: day(0) });
  await h.service.joinQueue({ studentId: a._id, bookId: book._id, now: day(0, 1) });
  await h.service.requestReturn({ studentId: holder._id, loanId: loan._id, now: day(0, 2) });
  await h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, now: day(0, 5) });
  assert.deepEqual(await h.service.adminSetCirculation({ bookId: book._id, inCirculation: true, now: day(0, 6) }), { restored: 1 });
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan._id, now: day(1) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 1, 'it goes to the waiting student as usual');
});

test('withdrawing a copy held for a student: they get another copy at once, or keep their place if none is left', async () => {
  const h = harness();
  const admin = await h.admin();
  const [h1, h2, a, b] = [await h.student(), await h.student(), await h.student(), await h.student()];
  const book = await h.book('Held copies', { copies: 2 });
  const loan1 = await h.service.borrowBook({ studentId: h1._id, bookId: book._id, days: 3, now: day(0) });
  const loan2 = await h.service.borrowBook({ studentId: h2._id, bookId: book._id, days: 3, now: day(0) });
  await h.service.joinQueue({ studentId: a._id, bookId: book._id, now: day(0, 1) });
  await h.service.joinQueue({ studentId: b._id, bookId: book._id, now: day(0, 2) });
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan1._id, now: day(1) }); // copy 1 is held for a
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 1);

  await h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, copies: [1], reason: 'Torn cover', now: day(1, 5) });
  assert.equal(h.sent('LIBRARY_OFFER_PAUSED', a).length, 1, 'no other copy is free, so a keeps their place and is told');
  assert.equal((await h.Waitlist.findOne({ student: a._id })).status, 'Waiting');

  // the other copy comes back: a is first in line and gets it, b still waits
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan2._id, now: day(1, 10) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 2);
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', b).length, 0);
});

test('withdrawing a held copy when another copy is on the shelf offers that copy without a pause notice', async () => {
  const h = harness();
  const admin = await h.admin();
  const [holder, a] = [await h.student(), await h.student()];
  const book = await h.book('Spare copy', { copies: 2 });
  const loan = await h.service.borrowBook({ studentId: holder._id, bookId: book._id, days: 3, now: day(0) });
  const other = await h.service.borrowBook({ studentId: (await h.student())._id, bookId: book._id, days: 3, now: day(0, 1) });
  await h.service.joinQueue({ studentId: a._id, bookId: book._id, now: day(0, 2) });
  await h.service.confirmReturn({ adminId: admin._id, loanId: loan._id, now: day(1) }); // copy 1 held for a
  await h.service.confirmReturn({ adminId: admin._id, loanId: other._id, now: day(1, 1) }); // copy 2 goes on the shelf
  await h.service.adminSetCirculation({ bookId: book._id, inCirculation: false, copies: [1], now: day(1, 5) });
  assert.equal(h.sent('LIBRARY_OFFER_PAUSED', a).length, 0);
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', a).length, 2, 'offered the spare copy');
  assert.equal((await h.Waitlist.findOne({ student: a._id })).status, 'Offered');
});

test('cancelling a booking: the copy is unavailable and the student goes to the front of the line', async () => {
  const h = harness();
  const admin = await h.admin();
  const [booked, waiting, outsider] = [await h.student(), await h.student(), await h.student()];
  const book = await h.book('Missing from the shelf', { copies: 1 });
  const loan = await h.service.borrowBook({ studentId: booked._id, bookId: book._id, days: 2, now: day(0) });
  await h.service.joinQueue({ studentId: waiting._id, bookId: book._id, now: day(0, 5) });

  await rejects(h.service.adminCancelLoan({ adminId: admin._id, loanId: loan._id, reason: 'x'.repeat(201), now: day(0, 10) }), 'REASON_TOO_LONG');
  const cancelled = await h.service.adminCancelLoan({ adminId: admin._id, loanId: loan._id, reason: 'Not on the shelf', now: day(0, 10) });
  assert.equal(cancelled.status, 'Cancelled');
  assert.equal((await h.Copy.findOne({ book: book._id })).status, 'Unavailable');
  assert.equal(h.sent('LIBRARY_BOOKING_CANCELLED', booked).length, 1);
  await rejects(h.service.adminCancelLoan({ adminId: admin._id, loanId: loan._id, now: day(0, 11) }), 'CANNOT_CANCEL');

  const row = (await h.service.listBooks({ studentId: booked._id, now: day(0, 11) })).books[0];
  assert.equal(row.status, 'Unavailable');
  assert.equal(row.myQueueEntry.position, 1, 'the cancelled student is first');
  assert.equal(row.queueLength, 2);
  assert.deepEqual(row.unavailableCopies, [{ copyNumber: 1, reason: 'Not on the shelf' }]);
  assert.equal(row.myLoan, null, 'the cancelled booking no longer counts as a loan');
  await rejects(h.service.borrowBook({ studentId: outsider._id, bookId: book._id, days: 1, now: day(0, 12) }), 'NO_COPY_AVAILABLE');

  // the cancelled booking is in the student's history, not in their current books
  assert.equal((await h.service.listMyLoans({ studentId: booked._id, view: 'current', now: day(0, 12) })).loans.length, 0);
  const history = (await h.service.listMyLoans({ studentId: booked._id, view: 'history', now: day(0, 12) })).loans;
  assert.equal(history[0].status, 'Cancelled');
  assert.equal(history[0].cancelReason, 'Not on the shelf');

  // the copy is found: the cancelled student is offered it before the student who was already waiting
  await h.service.adminRestoreCopy({ bookId: book._id, now: day(1) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', booked).length, 1);
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', waiting).length, 0);
  await rejects(h.service.adminRestoreCopy({ bookId: book._id, now: day(1) }), 'NO_UNAVAILABLE_COPY');
});

test('cancelling a booking when another copy is on the shelf offers that copy straight away; returns under review cannot be cancelled', async () => {
  const h = harness();
  const admin = await h.admin();
  const [booked, other] = [await h.student(), await h.student()];
  const book = await h.book('Two copies, one missing', { copies: 2 });
  const loan = await h.service.borrowBook({ studentId: booked._id, bookId: book._id, days: 2, now: day(0) });
  await h.service.adminCancelLoan({ adminId: admin._id, loanId: loan._id, now: day(0, 5) });
  assert.equal(h.sent('LIBRARY_BOOK_AVAILABLE', booked).length, 1, 'copy 2 is offered to the student whose booking was cancelled');
  const statuses = (await h.Copy.find({ book: book._id })).map((copy) => copy.status).sort();
  assert.deepEqual(statuses, ['Reserved', 'Unavailable']);

  const loan2 = await h.service.borrowBook({ studentId: other._id, bookId: (await h.book('Another', { copies: 1 }))._id, days: 1, now: day(0, 6) });
  await h.service.requestReturn({ studentId: other._id, loanId: loan2._id, now: day(0, 7) });
  await rejects(h.service.adminCancelLoan({ adminId: admin._id, loanId: loan2._id, now: day(0, 8) }), 'CANNOT_CANCEL');
});

test('lowering the number of copies removes an unavailable copy first', async () => {
  const h = harness();
  const admin = await h.admin();
  const student = await h.student();
  const book = await h.book('Lost copy', { copies: 2 });
  const loan = await h.service.borrowBook({ studentId: student._id, bookId: book._id, days: 1, now: day(0) });
  await h.service.adminCancelLoan({ adminId: admin._id, loanId: loan._id, now: day(0, 1) });
  await h.service.adminUpdateBook({ bookId: book._id, input: { copies: 1 }, now: day(0, 2) });
  const copies = await h.Copy.find({ book: book._id });
  assert.deepEqual(copies.filter((copy) => copy.active).map((copy) => copy.status), ['Reserved']);
});
