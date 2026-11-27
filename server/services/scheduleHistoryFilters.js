const ACTIONS = new Set(['Processed', 'Reopened']);
const SEARCH_LIMIT = 100;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const CAIRO_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
});
const CAIRO_EXPORT_DATE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function parseCalendarDate(value) {
  if (typeof value !== 'string') return null;
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(0);
  check.setUTCHours(0, 0, 0, 0);
  check.setUTCFullYear(year, month - 1, day);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return { year, month, day };
}

function nextDate({ year, month, day }) {
  const next = new Date(0);
  next.setUTCHours(0, 0, 0, 0);
  next.setUTCFullYear(year, month - 1, day + 1);
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

function cairoDateKey(instant) {
  const parts = Object.fromEntries(CAIRO_DATE_FORMATTER.formatToParts(instant).map(({ type, value }) => [type, value]));
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

// Return the first instant whose Cairo calendar date is the requested date.
// Resolving a nonexistent midnight directly can land at 01:00 after DST jumps.
function startOfCairoDate({ year, month, day }) {
  const utcMidnight = new Date(0);
  utcMidnight.setUTCHours(0, 0, 0, 0);
  utcMidnight.setUTCFullYear(year, month - 1, day);
  const target = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  let low = utcMidnight.getTime() - 36 * 60 * 60 * 1000;
  let high = utcMidnight.getTime() + 36 * 60 * 60 * 1000;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (cairoDateKey(new Date(middle)) < target) low = middle + 1;
    else high = middle;
  }
  return new Date(low);
}

export function escapeHistorySearch(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseScheduleHistoryFilters(query = {}) {
  const actionValue = query.action;
  if (actionValue !== undefined && typeof actionValue !== 'string') return { error: 'Action type must be a single value.' };
  const action = actionValue?.trim() || 'All';
  if (action !== 'All' && !ACTIONS.has(action)) return { error: 'Choose Processed, Reopened, or All.' };

  for (const key of ['startDate', 'endDate', 'search']) {
    if (query[key] !== undefined && typeof query[key] !== 'string') return { error: `${key} must be a single value.` };
  }
  const startText = query.startDate?.trim() || '';
  const endText = query.endDate?.trim() || '';
  const startDate = startText ? parseCalendarDate(startText) : null;
  const endDate = endText ? parseCalendarDate(endText) : null;
  if (startText && !startDate) return { error: 'From date is invalid. Use YYYY-MM-DD.' };
  if (endText && !endDate) return { error: 'To date is invalid. Use YYYY-MM-DD.' };
  if (startText && endText && startText > endText) return { error: 'From date must be on or before the to date.' };

  const search = (query.search || '').trim();
  if (search.length > SEARCH_LIMIT) return { error: `Search must be ${SEARCH_LIMIT} characters or fewer.` };
  const startAt = startDate ? startOfCairoDate(startDate) : null;
  const afterEndDate = endDate ? nextDate(endDate) : null;
  const endAtExclusive = afterEndDate
    ? startOfCairoDate(afterEndDate)
    : null;
  return { filters: { action: action === 'All' ? null : action, startAt, endAtExclusive, search } };
}

export function scheduleHistoryMatch(filters) {
  const match = { 'workflowHistory.action': filters.action || { $in: [...ACTIONS] } };
  const at = {};
  if (filters.startAt) at.$gte = filters.startAt;
  if (filters.endAtExclusive) at.$lt = filters.endAtExclusive;
  if (Object.keys(at).length) match['workflowHistory.at'] = at;
  if (filters.search) {
    const safePattern = escapeHistorySearch(filters.search);
    match.$or = [
      { 'studentRecord.studentId': { $regex: safePattern, $options: 'i' } },
      { 'workflowHistory.byName': { $regex: safePattern, $options: 'i' } },
      { 'workflowHistory.byEmail': { $regex: safePattern, $options: 'i' } },
    ];
  }
  return match;
}

export function matchesScheduleHistoryEntry(entry, studentId, filters) {
  if (filters.action && entry.action !== filters.action) return false;
  const at = entry.at ? new Date(entry.at) : null;
  if ((filters.startAt || filters.endAtExclusive) && (!at || !Number.isFinite(at.getTime()))) return false;
  if (filters.startAt && at < filters.startAt) return false;
  if (filters.endAtExclusive && at >= filters.endAtExclusive) return false;
  if (!filters.search) return true;
  const safePattern = new RegExp(escapeHistorySearch(filters.search), 'i');
  return safePattern.test(studentId || '')
    || safePattern.test(entry.byName || entry.staffFullName || '')
    || safePattern.test(entry.byEmail || entry.staffEmail || '');
}

const EXPORT_COLUMNS = Object.freeze([
  'Student ID', 'Action', 'Schedule Version', 'Staff Full Name',
  'Staff GUC Email', 'Staff Role', 'Date and Time', 'Reopening Reason',
]);

function protectSpreadsheetFormula(value) {
  const text = value == null ? '' : String(value);
  return /^[\s\u0000-\u001f]*[=+\-@]/.test(text) ? `'${text}` : text;
}

function csvCell(value) {
  return `"${protectSpreadsheetFormula(value).replace(/"/g, '""')}"`;
}

export function scheduleHistoryCsvRow(entry) {
  const date = entry.at && Number.isFinite(new Date(entry.at).getTime())
    ? CAIRO_EXPORT_DATE_FORMATTER.format(new Date(entry.at))
    : '';
  return [
    entry.studentId,
    entry.action,
    entry.scheduleVersionLabel ?? (entry.scheduleVersion == null ? 'Not recorded' : entry.scheduleVersion),
    entry.staffFullName,
    entry.staffEmailStatus === 'NOT_APPLICABLE' ? 'Not applicable' : entry.staffEmail,
    entry.staffRole,
    date,
    entry.action === 'Reopened' ? entry.reason : '',
  ].map(csvCell).join(',');
}

export function scheduleHistoryCsvHeader() {
  return EXPORT_COLUMNS.map(csvCell).join(',');
}
