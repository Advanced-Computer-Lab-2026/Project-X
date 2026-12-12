const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = (file) => import(pathToFileURL(path.resolve(__dirname, '../client/src', file)));
const id = '64b000000000000000000001';

test('library notifications open the Library page for students and Administrators only', async () => {
  const { notificationDestination, notificationActionLabel } = await load('notifications/notificationDestinations.js');
  const types = ['LIBRARY_DUE_TOMORROW', 'LIBRARY_DUE_TODAY', 'LIBRARY_OVERDUE', 'LIBRARY_BOOK_AVAILABLE', 'LIBRARY_RETURN_CONFIRMED', 'LIBRARY_RETURN_DENIED', 'LIBRARY_BOOKING_CANCELLED', 'LIBRARY_OFFER_PAUSED'];
  for (const type of types) {
    for (const role of ['NORMAL_STUDENT', 'ADVISING_STUDENT']) {
      assert.deepEqual(notificationDestination({ type, relatedEntityId: id }, role), { section: 'library' }, `${type} for ${role}`);
      assert.equal(notificationActionLabel({ type, relatedEntityId: id }, role), 'View library');
    }
    assert.equal(notificationDestination({ type, relatedEntityId: id }, 'ADVISOR'), null);
    assert.equal(notificationDestination({ type, relatedEntityId: id }, 'COORDINATOR'), null);
  }
  for (const type of ['LIBRARY_RETURN_REQUESTED', 'LIBRARY_LOAN_EXTENDED']) {
    assert.deepEqual(notificationDestination({ type, relatedEntityId: id }, 'ADMINISTRATOR'), { section: 'Library' });
    assert.equal(notificationActionLabel({ type, relatedEntityId: id }, 'ADMINISTRATOR'), 'View library');
  }
});

test('library display helpers describe due dates the way students read them', async () => {
  const { dueText, dayWord, addDaysKey, minutesLeft, formatDate } = await load('library/libraryFormat.js');
  assert.equal(dueText(3), 'in 3 days');
  assert.equal(dueText(1), 'tomorrow');
  assert.equal(dueText(0), 'today');
  assert.equal(dueText(-1), '1 day overdue');
  assert.equal(dueText(-4), '4 days overdue');
  assert.equal(dayWord(1), '1 day');
  assert.equal(dayWord(3), '3 days');
  assert.equal(addDaysKey('2026-12-30', 3), '2027-01-02');
  assert.match(formatDate('2026-12-13'), /^Sun,? 13 Dec$/);
  const now = Date.parse('2026-12-12T10:00:00Z');
  assert.equal(minutesLeft('2026-12-12T10:30:00Z', now), 30);
  assert.equal(minutesLeft('2026-12-12T10:00:10Z', now), 1);
  assert.equal(minutesLeft('2026-12-12T09:00:00Z', now), 0, 'an expired offer never shows negative minutes');
});
