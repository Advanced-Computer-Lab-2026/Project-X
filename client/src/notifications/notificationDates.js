const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo' });
const validDate = value => value !== null && value !== undefined && value !== '' && Number.isFinite(new Date(value).getTime());

export function notificationDateTime(value) {
  return validDate(value) ? dateFormat.format(new Date(value)) : 'Date unavailable';
}

export function notificationShortDate(value, now = new Date()) {
  if (!validDate(value)) return 'Date unavailable';
  const date = new Date(value);
  const cairoDay = item => item.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  return new Intl.DateTimeFormat('en-GB', cairoDay(date) === cairoDay(now)
    ? { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }
    : { day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }).format(date);
}

export function notificationDateTimeValue(value) {
  return validDate(value) ? new Date(value).toISOString() : undefined;
}
