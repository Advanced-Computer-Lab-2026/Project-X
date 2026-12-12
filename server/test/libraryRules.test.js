import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LibraryError,
  MAX_QUEUE_LENGTH,
  addDays,
  dateKey,
  daysLeft,
  diffDays,
  dueDateFor,
  isOverdue,
  normalizeCourseCode,
  reminderKindFor,
  summarizeBook,
  validateExtension,
  validateLoanDays,
} from '../services/libraryRules.js';

const throwsLibrary = (fn, code) =>
  assert.throws(fn, (error) => error instanceof LibraryError && error.code === code && Boolean(error.hint), `expected ${code} with a hint`);

test('date helpers add days, count differences and use the campus calendar day', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(diffDays('2026-12-10', '2026-12-13'), 3);
  assert.equal(diffDays('2026-12-13', '2026-12-10'), -3);
  // 22:30 UTC on the 12th is already the 13th in Cairo (UTC+2 in winter).
  assert.equal(dateKey(new Date('2026-12-12T22:30:00Z')), '2026-12-13');
  assert.equal(dueDateFor('2026-12-10', 3), '2026-12-13');
});

test('a loan lasts 1 to 3 whole days', () => {
  assert.equal(validateLoanDays(1), 1);
  assert.equal(validateLoanDays('3'), 3);
  for (const bad of [0, 4, 1.5, -1, '', null, undefined, 'abc']) throwsLibrary(() => validateLoanDays(bad), 'INVALID_LOAN_DAYS');
});

test('days left is 0 on the due day and negative once overdue', () => {
  assert.equal(daysLeft('2026-12-13', '2026-12-10'), 3);
  assert.equal(daysLeft('2026-12-13', '2026-12-13'), 0);
  assert.equal(daysLeft('2026-12-13', '2026-12-14'), -1);
  const loan = { status: 'Active', dueDate: '2026-12-13' };
  assert.equal(isOverdue(loan, '2026-12-13'), false, 'still allowed to return during the due day');
  assert.equal(isOverdue(loan, '2026-12-14'), true);
  assert.equal(isOverdue({ ...loan, status: 'ReturnRequested' }, '2026-12-20'), false, 'a pending return is not overdue');
});

test('extensions can never push a loan past 3 days in total', () => {
  const loan = { status: 'Active', days: 1, dueDate: '2026-12-11', borrowedOn: '2026-12-10' };
  assert.equal(validateExtension(loan, 2, '2026-12-10'), 2);
  assert.equal(validateExtension(loan, '1', '2026-12-10'), 1);
  throwsLibrary(() => validateExtension(loan, 3, '2026-12-10'), 'INVALID_EXTENSION_DAYS');
  throwsLibrary(() => validateExtension(loan, 0, '2026-12-10'), 'INVALID_EXTENSION_DAYS');
  throwsLibrary(() => validateExtension({ ...loan, days: 3 }, 1, '2026-12-10'), 'EXTENSION_LIMIT_REACHED');
  throwsLibrary(() => validateExtension(loan, 1, '2026-12-12'), 'LOAN_OVERDUE');
  throwsLibrary(() => validateExtension({ ...loan, status: 'ReturnRequested' }, 1, '2026-12-10'), 'LOAN_NOT_EXTENDABLE');
});

test('reminders: due tomorrow (not for 1-day loans), due today, overdue', () => {
  const threeDay = { status: 'Active', days: 3, dueDate: '2026-12-13' };
  assert.equal(reminderKindFor(threeDay, '2026-12-11'), null);
  assert.equal(reminderKindFor(threeDay, '2026-12-12'), 'dueTomorrow');
  assert.equal(reminderKindFor(threeDay, '2026-12-13'), 'dueToday');
  assert.equal(reminderKindFor(threeDay, '2026-12-14'), 'overdue');
  const oneDay = { status: 'Active', days: 1, dueDate: '2026-12-11' };
  assert.equal(reminderKindFor(oneDay, '2026-12-10'), null, 'a student borrowing for one day knows it is due tomorrow');
  assert.equal(reminderKindFor(oneDay, '2026-12-11'), 'dueToday');
  assert.equal(reminderKindFor({ ...threeDay, status: 'ReturnRequested' }, '2026-12-14'), null);
});

test('course codes are normalised to "CSEN 701"', () => {
  assert.equal(normalizeCourseCode('csen701'), 'CSEN 701');
  assert.equal(normalizeCourseCode(' dmet  502 '), 'DMET 502');
  assert.equal(normalizeCourseCode('huma1001'), 'HUMA 1001', 'four-digit course codes are valid too');
  assert.equal(normalizeCourseCode('CSEN 70'), null);
  assert.equal(normalizeCourseCode('701'), null);
});

test('summarizeBook shows free copies, each borrowed copy and the waiting list', () => {
  const copies = [
    { _id: 'c1', copyNumber: 1, status: 'OnLoan', active: true },
    { _id: 'c2', copyNumber: 2, status: 'OnLoan', active: true },
    { _id: 'c3', copyNumber: 3, status: 'Available', active: true },
    { _id: 'c4', copyNumber: 4, status: 'Available', active: false },
  ];
  const loans = [
    { copy: 'c1', status: 'Active', dueDate: '2026-12-14' },
    { copy: 'c2', status: 'Active', dueDate: '2026-12-12' },
  ];
  const free = summarizeBook({ copies, loans, queue: [], today: '2026-12-11' });
  assert.equal(free.totalCopies, 3, 'withdrawn copies are not counted');
  assert.equal(free.availableCopies, 1);
  assert.equal(free.status, 'Available');
  assert.deepEqual(free.returns.map((r) => [r.copyNumber, r.daysLeft]), [[2, 1], [1, 3]], 'soonest first');

  const allOut = summarizeBook({
    copies: copies.map((copy) => (copy.copyNumber === 3 ? { ...copy, status: 'OnLoan' } : copy)),
    loans: [...loans, { copy: 'c3', status: 'ReturnRequested', dueDate: '2026-12-10' }],
    queue: [
      { _id: 'q1', student: 's1', status: 'Waiting', joinedAt: '2026-12-11T10:00:00Z' },
      { _id: 'q2', student: 's2', status: 'Waiting', joinedAt: '2026-12-11T09:00:00Z' },
      { _id: 'q3', student: 's3', status: 'Left', joinedAt: '2026-12-11T08:00:00Z' },
    ],
    today: '2026-12-11',
    studentId: 's1',
  });
  assert.equal(allOut.status, 'Borrowed');
  assert.equal(allOut.queueLength, 2, 'only students still waiting are counted');
  assert.equal(allOut.queueFull, false);
  assert.equal(allOut.myQueueEntry.position, 2);
  assert.equal(allOut.returns.find((r) => r.copyNumber === 3).pendingConfirmation, true);

  const full = summarizeBook({
    copies,
    loans,
    queue: Array.from({ length: MAX_QUEUE_LENGTH }, (_, i) => ({ _id: `q${i}`, student: `s${i}`, status: 'Waiting', joinedAt: new Date(i) })),
    today: '2026-12-11',
  });
  assert.equal(full.queueFull, true);
});
