const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const id = '64b000000000000000000001';
const resolve = async (type, role, relatedEntityId = id) => {
  const { notificationDestination } = await import(pathToFileURL(path.resolve(__dirname, '../client/src/notifications/notificationDestinations.js')));
  return notificationDestination({ type, relatedEntityId }, role);
};
const loadActions = () => import(pathToFileURL(path.resolve(__dirname, '../client/src/notifications/notificationDestinations.js')));

test('notification timestamps format valid values and safely label absent or malformed values', async () => {
  const { notificationDateTime, notificationShortDate, notificationDateTimeValue } = await import(pathToFileURL(path.resolve(__dirname, '../client/src/notifications/notificationDates.js')));
  assert.notEqual(notificationDateTime('2026-11-27T10:00:00Z'), 'Date unavailable');
  assert.notEqual(notificationShortDate('2026-11-27T10:00:00Z'), 'Date unavailable');
  for (const invalid of [null, undefined, '', 'not-a-date', '2026-99-99T88:77:66Z']) {
    assert.equal(notificationDateTime(invalid), 'Date unavailable');
    assert.equal(notificationShortDate(invalid), 'Date unavailable');
    assert.equal(notificationDateTimeValue(invalid), undefined);
  }
});

test('student notifications stay in student workspaces and preserve record references', async () => {
  assert.deepEqual(await resolve('WHOLE_SCHEDULE_SWAP_OPENED', 'NORMAL_STUDENT'), { section: 'Scheduling', view: 'eligible', recordId: id });
  assert.deepEqual(await resolve('WHOLE_SCHEDULE_SWAP_COMPLETED', 'NORMAL_STUDENT'), { section: 'Scheduling', view: 'mine', recordId: id });
  for (const type of ['ADVISING_SCHEDULE_READY_FOR_REVIEW', 'ADVISING_SCHEDULE_PROCESSED', 'ADVISING_SCHEDULE_REOPENED', 'ADVISING_SLOT_CHANGE_APPROVED', 'ADVISING_SLOT_CHANGE_REJECTED', 'EXTRA_HOURS_APPROVED', 'EXTRA_HOURS_REJECTED', 'EXTRA_HOURS_DEFERRED', 'EXTRA_HOURS_PAYMENT_CONFIRMED', 'EXTRA_HOURS_PAYMENT_REQUIRES_REVIEW'])
    assert.deepEqual(await resolve(type, 'ADVISING_STUDENT'), { section: 'Scheduling', recordId: id }, type);
  assert.deepEqual(await resolve('EXTRA_HOURS_REFUNDED', 'ADVISING_STUDENT'), { section: 'financial-history', recordId: id });
  assert.deepEqual(await resolve('GRADUATION_PLAN_ACCEPTED', 'ADVISING_STUDENT'), { section: 'accepted-plans', recordId: id });
  assert.deepEqual(await resolve('GRADUATION_PLAN_REJECTED', 'ADVISING_STUDENT'), { section: 'My advisor' });
  assert.deepEqual(await resolve('EXIT_EXAM_REJECTED', 'ADVISING_STUDENT'), { section: 'my-exit-exams', recordId: id });
});

test('staff notices resolve to authorized request workspaces', async () => {
  assert.deepEqual(await resolve('ADVISOR_STUDENT_ASSIGNED', 'ADVISOR'), { section: 'Advising', tab: 'students', studentId: id });
  assert.deepEqual(await resolve('ADVISOR_ASSIGNED', 'ADVISOR'), { section: 'Advising', tab: 'students' });
  for (const type of ['ADVISING_SLOT_CHANGE_SUBMITTED', 'ADVISING_SLOT_CHANGE_WITHDRAWN'])
    assert.deepEqual(await resolve(type, 'ADVISOR'), { section: 'Advising', tab: 'slots', studentId: id });
  const tabs = { GRADUATION_PLAN_SUBMITTED: 'graduation-plans', MANDATORY_COURSE_REMOVAL_SUBMITTED: 'requests', EXTRA_HOURS_REQUEST_SUBMITTED: 'extra-hours', FINANCIAL_REVERSAL_REQUEST_SUBMITTED: 'financial-records' };
  for (const [type, tab] of Object.entries(tabs))
    assert.deepEqual(await resolve(type, 'COORDINATOR'), { section: 'Advising', tab, recordId: id });
  assert.deepEqual(await resolve('EXIT_EXAM_REQUEST_SUBMITTED', 'COORDINATOR'), { section: 'exit-exam-record', recordId: id });
  assert.deepEqual(await resolve('COURSE_OFFERING_REQUEST', 'ADMINISTRATOR'), { section: 'course-offering', recordId: id });
});

test('unknown, unauthorized and malformed legacy notices never become arbitrary links', async () => {
  for (const role of ['NORMAL_STUDENT', 'ADVISING_STUDENT', 'ADVISOR', 'COORDINATOR', 'ADMINISTRATOR'])
    assert.equal(await resolve('UNKNOWN_TYPE', role), null);
  assert.equal(await resolve('EXIT_EXAM_REQUEST_SUBMITTED', 'ADVISOR'), null);
  assert.equal(await resolve('GRADUATION_PLAN_ACCEPTED', 'COORDINATOR'), null);
  assert.equal(await resolve('COURSE_OFFERING_REQUEST', 'NORMAL_STUDENT'), null);
  assert.equal(await resolve('ADVISOR_STUDENT_ASSIGNED', 'ADVISOR', 'https://example.com'), null);
  assert.equal(await resolve('ADVISOR_ASSIGNED', 'NORMAL_STUDENT'), null);
  assert.deepEqual(await resolve('GRADUATION_PLAN_SUBMITTED', 'COORDINATOR', null), { section: 'Advising', tab: 'graduation-plans', recordId: null });
});

test('the shared bell and inbox action marks unread notices, still opens read notices, and leaves controls independent', async () => {
  const { activateNotificationTarget } = await loadActions();
  const calls = [];
  const unread = { type: 'EXIT_EXAM_APPROVED', relatedEntityId: id, readAt: null };
  const actions = {
    markRead: async item => { calls.push('read'); return { ...item, readAt: '2026-11-27T10:00:00Z' }; },
    navigate: async destination => { calls.push(destination.section); },
    readMessage: () => calls.push('message'),
  };
  assert.equal(await activateNotificationTarget(unread, 'ADVISING_STUDENT', actions), true);
  assert.deepEqual(calls, ['read', 'my-exit-exams']);
  calls.length = 0;
  assert.equal(await activateNotificationTarget({ ...unread, readAt: '2026-11-27T10:00:00Z' }, 'ADVISING_STUDENT', actions), true);
  assert.deepEqual(calls, ['my-exit-exams']);
  calls.length = 0;
  assert.equal(await activateNotificationTarget({ ...unread, type: 'GENERAL' }, 'ADVISING_STUDENT', actions), false);
  assert.deepEqual(calls, ['read', 'message']);
  calls.length = 0;
  assert.equal(await activateNotificationTarget(unread, 'ADVISING_STUDENT', { ...actions, markRead: async () => false }), false);
  assert.deepEqual(calls, []);
  const component = fs.readFileSync(path.resolve(__dirname, '../client/src/notifications/NotificationsButton.jsx'), 'utf8');
  assert.match(component, /notification-preview-copy notification-open[^>]*onClick=\{\(\) => activate\(item\)\}/);
  assert.match(component, /className="notification-mail-row"[^>]*onClick=\{\(\) => activate\(item\)\}/);
  assert.match(component, /notification-read-action[^>]*onClick=\{\(\) => updateNotification/);
  assert.match(component, /notification-star-action/);
});

test('exit-exam table overrides inherited width and no-wrap rules without changing shared tables', () => {
  const base = path.resolve(__dirname, '../client/src/advising');
  const component = fs.readFileSync(path.join(base, 'ExitExamReview.jsx'), 'utf8');
  const css = fs.readFileSync(path.join(base, 'graduation-drafts.css'), 'utf8');
  assert.match(component, /exit-exam-review-table-wrap/);
  assert.match(component, /<colgroup>/);
  assert.match(css, /\.exit-exam-review-table \{[^}]*min-width:0;[^}]*table-layout:fixed/);
  assert.match(css, /\.exit-exam-review-table th,\.graduation-drafts \.exit-exam-review-table td \{[^}]*white-space:normal;[^}]*overflow-wrap:anywhere/);
  assert.match(css, /\.exit-exam-review-table td:last-child \.subtle-button \{[^}]*max-width:100%;[^}]*white-space:normal/);
  assert.match(css, /@media \(max-width:720px\)/);
});
