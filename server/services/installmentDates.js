// Pure date helpers for the tuition installments (Req 92). No database access here, so the model, the seed script
// and the tests can all import it. Deadlines are END OF DAY in Africa/Cairo (Egypt observes daylight-saving time, so
// the UTC offset is computed for the exact date instead of being hardcoded).
export const INSTALLMENT_TIME_ZONE = 'Africa/Cairo';

export class InstallmentValidationError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'InstallmentValidationError';
    this.status = 400;
    this.code = 'INVALID_INSTALLMENT_DATES';
    this.hint = hint;
  }
}

// [semester, number, month (1-12), day, calendar year is Y (first year) or Y+1 (second year)]
export const INSTALLMENT_SCHEDULE = Object.freeze([
  Object.freeze({ semester: 'Winter', number: 1, month: 10, day: 13, yearOffset: 0 }),
  Object.freeze({ semester: 'Winter', number: 2, month: 12, day: 9, yearOffset: 0 }),
  Object.freeze({ semester: 'Spring', number: 1, month: 3, day: 8, yearOffset: 1 }),
  Object.freeze({ semester: 'Spring', number: 2, month: 6, day: 14, yearOffset: 1 }),
]);

const formatterCache = new Map();
function cairoParts(instant) {
  let formatter = formatterCache.get(INSTALLMENT_TIME_ZONE);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: INSTALLMENT_TIME_ZONE, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatterCache.set(INSTALLMENT_TIME_ZONE, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
  };
}

// Milliseconds to ADD to a UTC instant to get the Cairo wall clock at that instant.
function cairoOffsetMs(instant) {
  const p = cairoParts(instant);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

// The instant at which the Cairo wall clock reads the given date and time.
export function cairoWallClockToInstant(year, month, day, hour = 0, minute = 0, second = 0) {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let instant = new Date(wallAsUtc - cairoOffsetMs(new Date(wallAsUtc)));
  // Near a daylight-saving change the first guess can be an hour off; one correction settles it.
  const corrected = new Date(wallAsUtc - cairoOffsetMs(instant));
  if (corrected.getTime() !== instant.getTime()) instant = corrected;
  return instant;
}

export const endOfCairoDay = (year, month, day) => cairoWallClockToInstant(year, month, day, 23, 59, 59);
export const startOfCairoDay = (year, month, day) => cairoWallClockToInstant(year, month, day, 0, 0, 0);

// Start of the Cairo day AFTER the one containing `instant`.
export function startOfNextCairoDay(instant) {
  const p = cairoParts(instant);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return startOfCairoDay(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

export function parseAcademicYear(academicYear) {
  const match = /^(\d{4})\/(\d{4})$/.exec(String(academicYear || '').trim());
  const first = match ? Number(match[1]) : NaN;
  if (!match || Number(match[2]) !== first + 1) {
    throw new InstallmentValidationError(
      `"${academicYear}" is not a valid academic year.`,
      'Write the academic year as two consecutive years, for example 2026/2027.',
    );
  }
  return first;
}

// Req 92: windowOpensAt < windowClosesAt and deadline >= windowOpensAt. Throws InstallmentValidationError (400).
export function validateInstallmentDates({ windowOpensAt, windowClosesAt, deadline } = {}) {
  const opens = new Date(windowOpensAt);
  const closes = new Date(windowClosesAt);
  const due = new Date(deadline);
  if ([opens, closes, due].some((value) => Number.isNaN(value.getTime()))) {
    throw new InstallmentValidationError('The installment window and deadline must be valid dates.', 'Provide windowOpensAt, windowClosesAt and deadline as valid dates.');
  }
  if (!(opens < closes)) {
    throw new InstallmentValidationError('The installment window must open before it closes.', 'Choose a windowOpensAt that is earlier than windowClosesAt.');
  }
  if (due < opens) {
    throw new InstallmentValidationError('The installment deadline cannot be before its window opens.', 'Choose a deadline on or after windowOpensAt.');
  }
  return true;
}

// The four installments of one academic year. `winterTermStart` (optional) is the matching Winter term's start;
// without it the first window opens on 1 September of the first year. Dates are chained: each window opens the day
// after the previous deadline.
export function buildInstallmentsForYear(academicYear, { winterTermStart = null } = {}) {
  const first = parseAcademicYear(academicYear);
  const result = [];
  let previousDeadline = null;
  for (const entry of INSTALLMENT_SCHEDULE) {
    const calendarYear = first + entry.yearOffset;
    const deadline = endOfCairoDay(calendarYear, entry.month, entry.day);
    let windowOpensAt;
    if (previousDeadline) {
      windowOpensAt = startOfNextCairoDay(previousDeadline);
    } else {
      const termStart = winterTermStart ? new Date(winterTermStart) : null;
      windowOpensAt = termStart && !Number.isNaN(termStart.getTime()) && termStart < deadline
        ? termStart
        : startOfCairoDay(first, 9, 1);
    }
    const item = {
      academicYear: `${first}/${first + 1}`,
      semester: entry.semester,
      number: entry.number,
      windowOpensAt,
      windowClosesAt: deadline,
      deadline,
      label: `${entry.semester} ${calendarYear} – Installment ${entry.number}`,
    };
    validateInstallmentDates(item);
    result.push(item);
    previousDeadline = deadline;
  }
  return result;
}

// Academic years start in September: Sep-Dec belongs to Y/Y+1, Jan-Aug to Y-1/Y.
export function academicYearOf(instant = new Date()) {
  const p = cairoParts(instant);
  const first = p.month >= 9 ? p.year : p.year - 1;
  return `${first}/${first + 1}`;
}

// The current and the next academic year, for the seed default.
export function defaultAcademicYears(now = new Date()) {
  const first = parseAcademicYear(academicYearOf(now));
  return [`${first}/${first + 1}`, `${first + 1}/${first + 2}`];
}
