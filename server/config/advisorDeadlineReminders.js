const DEFAULT_LEAD_DAYS = 7;
const DEFAULT_TIME_ZONE = 'Africa/Cairo';

export class AdvisorDeadlineReminderConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AdvisorDeadlineReminderConfigurationError';
  }
}

export function getAdvisorDeadlineReminderConfig(env = process.env) {
  const rawLeadDays = env.FR121_REMINDER_LEAD_DAYS ?? String(DEFAULT_LEAD_DAYS);
  const leadDays = Number(rawLeadDays);
  if (!Number.isInteger(leadDays) || leadDays < 1 || leadDays > 365) {
    throw new AdvisorDeadlineReminderConfigurationError(
      'FR121_REMINDER_LEAD_DAYS must be a whole number from 1 to 365.',
    );
  }

  const timeZone = (env.FR121_TIME_ZONE || DEFAULT_TIME_ZONE).trim();
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  } catch {
    throw new AdvisorDeadlineReminderConfigurationError(
      'FR121_TIME_ZONE must be a valid IANA timezone, such as Africa/Cairo.',
    );
  }

  return { leadDays, timeZone };
}

function dateParts(date, timeZone) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function addCalendarDays(dateString, amount) {
  if (typeof dateString !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateString) || !Number.isInteger(amount)) {
    throw new TypeError('A YYYY-MM-DD date and whole-day offset are required.');
  }
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0')].join('-');
}

export function localCalendarDate(date, timeZone) {
  return dateParts(date, timeZone);
}

export function reminderTargetDate(deadline, leadDays, timeZone) {
  const deadlineDate = dateParts(deadline instanceof Date ? deadline : new Date(deadline), timeZone);
  return deadlineDate ? addCalendarDays(deadlineDate, -leadDays) : null;
}
