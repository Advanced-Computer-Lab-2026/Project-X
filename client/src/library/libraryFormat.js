// Small display helpers shared by the student and Administrator library pages.

export const formatDate = (key) =>
  key ? new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';

export const formatDateTime = (value) =>
  value ? new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

// "today", "tomorrow", "in 3 days", "1 day overdue"
export function dueText(daysLeft) {
  if (daysLeft === null || daysLeft === undefined) return '';
  if (daysLeft < 0) return `${-daysLeft} day${daysLeft === -1 ? '' : 's'} overdue`;
  if (daysLeft === 0) return 'today';
  if (daysLeft === 1) return 'tomorrow';
  return `in ${daysLeft} days`;
}

// Minutes left on a 30-minute offer, never below 0.
export const minutesLeft = (expiresAt, now = Date.now()) =>
  Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 60000));

export const errorText = (error) => [error?.message, error?.hint].filter(Boolean).join(' ');

export const dayWord = (n) => `${n} day${n === 1 ? '' : 's'}`;

// The return date a student would get when borrowing for `days` days starting today (campus calendar day).
export function dueDateFromToday(days) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const due = new Date(`${today}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + days);
  return due.toISOString().slice(0, 10);
}

// A campus calendar day ('YYYY-MM-DD') plus a number of days.
export function addDaysKey(key, days) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
