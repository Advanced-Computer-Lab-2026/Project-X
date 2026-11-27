import { createHash } from 'node:crypto';
import CourseOffering from '../models/CourseOffering.js';
import { calendarError, googleFailure, googleRequest } from './calendarGoogle.js';

export const UNIVERSITY_TIMEZONE = 'Africa/Cairo';
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayRules = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const pad = number => String(number).padStart(2, '0');
const cairo = new Intl.DateTimeFormat('en-GB', { timeZone: UNIVERSITY_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const badData = message => calendarError(422, 'CALENDAR_DATA_INVALID', message, 'Ask your Advisor or Administrator to correct the schedule or teaching dates, then retry.');
export function formatUtcDateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw badData('A calendar date is missing or invalid.');
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}
export function formatLocalDateTime(year, month, day, time) {
  if (!/^\d{2}:\d{2}$/.test(time || '')) throw badData('A class time is missing or invalid.');
  return `${year}${pad(month)}${pad(day)}T${time.replace(':', '')}00`;
}
export function cairoOffsetMinutes(value) {
  const date = new Date(value), parts = Object.fromEntries(cairo.formatToParts(date).map(p => [p.type, p.value]));
  return (Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - Math.floor(date.getTime() / 1000) * 1000) / 60000;
}
export function cairoLocalToUtc(local) {
  const wall = Date.parse(local + 'Z');
  if (!Number.isFinite(wall)) throw badData('A class date or time is invalid.');
  let utc = wall;
  for (let i = 0; i < 4; i++) utc = wall - cairoOffsetMinutes(utc) * 60000;
  if (utc + cairoOffsetMinutes(utc) * 60000 !== wall) throw badData('A class time falls within a daylight-saving clock change.');
  return new Date(utc);
}
function dateKey(value) {
  const key = value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Number.isFinite(Date.parse(key)) || new Date(key).toISOString().slice(0, 10) !== key) throw badData('Teaching start and end dates must be valid calendar dates.');
  return key;
}
export function getFirstWeekdayDate(start, day) {
  const date = new Date(dateKey(start) + 'T00:00:00Z'), index = days.indexOf(day);
  if (index < 0) throw badData('A scheduled class has an invalid teaching day.');
  return new Date(date.getTime() + ((index - date.getUTCDay() + 7) % 7) * 86400000);
}
export function resolveSlotInstructorFromOffering(offering, slot) {
  if (slot.instructor?.trim()) return slot.instructor.trim();
  const match = offering?.scheduleSlots?.find(item => String(item._id || item.slotId) === String(slot.slotId || slot._id));
  if (match?.instructor?.trim()) return match.instructor.trim();
  return slot.type === 'Lecture' ? offering?.instructorNames?.[0] || offering?.instructors?.[0]?.fullName || offering?.coordinator?.fullName || 'Staff'
    : offering?.teachingAssistants?.[0] || offering?.instructorNames?.[0] || 'Staff';
}
export const calendarScope = (student, term) => ({ ownerKey: createHash('sha256').update(String(student._id)).digest('hex'), termKey: createHash('sha256').update(String(term._id)).digest('hex') });
export async function buildScheduleEvents(record, term, student) {
  if (record.status !== 'Processed') throw calendarError(409, 'SCHEDULE_NOT_PROCESSED', 'Only a processed schedule can be exported or synchronized.', 'Wait until your schedule is processed, then retry.');
  const start = dateKey(term.teachingStart), end = dateKey(term.teachingEnd);
  if (start > end) throw badData('Teaching end must be on or after teaching start.');
  const untilUtc = formatUtcDateTime(cairoLocalToUtc(end + 'T23:59:59'));
  const ids = [...new Set((record.courses || []).map(c => String(c.offeringId)).filter(id => /^[a-f\d]{24}$/i.test(id)))];
  const offerings = ids.length ? await CourseOffering.find({ _id: { $in: ids } }).populate('instructors coordinator').lean() : [];
  const byId = new Map(offerings.map(o => [String(o._id), o])), seen = new Set(), scope = calendarScope(student, term), events = [];
  for (const course of record.courses || []) for (const slot of course.slots || []) {
    const validTime = time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time || '');
    if (!course.courseCode || !validTime(slot.startTime) || !validTime(slot.endTime) || slot.endTime <= slot.startTime) throw badData('A class is missing its course code or valid start/end time.');
    const first = getFirstWeekdayDate(start, slot.day), key = first.toISOString().slice(0, 10);
    if (key > end) throw badData('A scheduled class has no occurrence within the teaching dates.');
    const identity = `${student._id}:${term._id}:${course.offeringId}:${slot.slotId || `${course.courseCode}:${slot.type}:${slot.meetingNumber}:${slot.day}:${slot.period}`}`;
    const id = createHash('sha256').update(identity).digest('hex');
    if (seen.has(id)) throw badData('The schedule contains a duplicate class slot.');
    seen.add(id);
    const instructor = resolveSlotInstructorFromOffering(byId.get(String(course.offeringId)), slot);
    const startDateTime = `${key}T${slot.startTime}:00`, endDateTime = `${key}T${slot.endTime}:00`;
    cairoLocalToUtc(startDateTime); cairoLocalToUtc(endDateTime);
    events.push({ id, ...scope, courseCode: course.courseCode, courseName: course.courseName, type: slot.type, day: slot.day, period: slot.period,
      startTime: slot.startTime, endTime: slot.endTime, location: slot.location || 'TBA', instructor,
      summary: `${course.courseCode}: ${course.courseName || 'Course'} (${slot.type})`,
      description: [`Course: ${course.courseCode} - ${course.courseName || 'Course'}`, `Component: ${slot.type}`, `Group: ${slot.group || 'All'}`, `Instructor: ${instructor}`, `Term: ${term.name}`].join('\n'),
      startDateTime, endDateTime, dtStartLocal: formatLocalDateTime(first.getUTCFullYear(), first.getUTCMonth() + 1, first.getUTCDate(), slot.startTime),
      dtEndLocal: formatLocalDateTime(first.getUTCFullYear(), first.getUTCMonth() + 1, first.getUTCDate(), slot.endTime), byDay: dayRules[days.indexOf(slot.day)], rrule: `RRULE:FREQ=WEEKLY;UNTIL=${untilUtc}`, untilUtc });
  }
  return events;
}
const offsetText = minutes => `${minutes < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(minutes) / 60))}${pad(Math.abs(minutes) % 60)}`;
function timezoneLines(term) {
  const firstYear = Number(dateKey(term.teachingStart).slice(0, 4)) - 1, lastYear = Number(dateKey(term.teachingEnd).slice(0, 4)) + 1;
  if (lastYear - firstYear > 6) throw badData('The teaching date range is too long for an academic term.');
  const first = Date.UTC(firstYear, 0, 1), last = Date.UTC(lastYear + 1, 0, 1), baseOffset = cairoOffsetMinutes(first);
  const lines = ['BEGIN:VTIMEZONE', `TZID:${UNIVERSITY_TIMEZONE}`, `X-LIC-LOCATION:${UNIVERSITY_TIMEZONE}`, 'BEGIN:STANDARD', `DTSTART:${firstYear}0101T000000`, `TZOFFSETFROM:${offsetText(baseOffset)}`, `TZOFFSETTO:${offsetText(baseOffset)}`, 'END:STANDARD'];
  let prior = first, offset = baseOffset;
  for (let sample = first + 7 * 86400000; sample <= last + 7 * 86400000; sample += 7 * 86400000) {
    const at = Math.min(sample, last), next = cairoOffsetMinutes(at);
    if (next !== offset) {
      let lo = prior, hi = at;
      while (hi - lo > 1000) { const mid = Math.floor((lo + hi) / 2000) * 1000; if (cairoOffsetMinutes(mid) === offset) lo = mid; else hi = mid; }
      const type = next > offset ? 'DAYLIGHT' : 'STANDARD';
      lines.push(`BEGIN:${type}`, `DTSTART:${formatUtcDateTime(hi + offset * 60000).replace(/Z$/, '')}`, `TZOFFSETFROM:${offsetText(offset)}`, `TZOFFSETTO:${offsetText(next)}`, `END:${type}`);
      offset = next;
    }
    prior = at; if (at === last) break;
  }
  return [...lines, 'END:VTIMEZONE'];
}
const escapeText = text => String(text || '').replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
function foldLine(line) {
  let result = '', bytes = 0;
  for (const character of line) { const size = Buffer.byteLength(character); if (bytes + size > 75) { result += '\r\n '; bytes = 1; } result += character; bytes += size; }
  return result;
}
export function generateICalendarString(events, term) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GUC//University Schedule//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${escapeText('University Timetable - ' + term.name)}`, `X-WR-TIMEZONE:${UNIVERSITY_TIMEZONE}`, ...timezoneLines(term)];
  for (const event of events) lines.push('BEGIN:VEVENT', `UID:${event.id}@schedule.guc.edu.eg`, `DTSTAMP:${formatUtcDateTime(new Date())}`, `DTSTART;TZID=${UNIVERSITY_TIMEZONE}:${event.dtStartLocal}`, `DTEND;TZID=${UNIVERSITY_TIMEZONE}:${event.dtEndLocal}`, event.rrule, `SUMMARY:${escapeText(event.summary)}`, `LOCATION:${escapeText(event.location)}`, `DESCRIPTION:${escapeText(event.description)}`, 'STATUS:CONFIRMED', 'TRANSP:OPAQUE', 'END:VEVENT');
  return [...lines, 'END:VCALENDAR', ''].map(foldLine).join('\r\n');
}
export async function syncEventsToGoogleCalendar(accessToken, events, { calendarId = 'primary', ownerKey, termKey, mode = 'google', assertLease = async () => {} } = {}) {
  if (mode === 'simulation') return { ok: true, mode, syncedCount: events.length, failedCount: 0, removedCount: 0, results: events.map(event => ({ id: event.id, status: 'simulated' })) };
  if (!accessToken || accessToken.startsWith('demo-') || accessToken === 'mock-token') throw calendarError(409, 'CALENDAR_RECONNECT_REQUIRED', 'Connect your account through Google before syncing.', 'Choose Connect Google Calendar to authorize your account.');
  if (!ownerKey || !termKey) throw badData('The calendar sync could not identify the student and term.');
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
  const tags = { projectxSource: 'schedule-v1', projectxOwner: ownerKey, projectxTerm: termKey };
  const owned = event => Object.entries(tags).every(([key, value]) => event.extendedProperties?.private?.[key] === value);
  const send = async (method, url, body, extra = {}) => { await assertLease(); return googleRequest(url, { method, headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) }); };
  const existing = new Map(); let pageToken;
  for (let page = 0; page < 20; page++) {
    const query = new URLSearchParams({ maxResults: '2500', singleEvents: 'false', ...(pageToken ? { pageToken } : {}) });
    Object.entries(tags).forEach(([key, value]) => query.append('privateExtendedProperty', `${key}=${value}`));
    const response = await send('GET', `${base}?${query}`); if (!response.ok) throw googleFailure(response.status);
    const data = await response.json();
    for (const item of data.items || []) if (owned(item) && !item.recurringEventId && item.status !== 'cancelled') existing.set(item.id, item);
    pageToken = data.nextPageToken; if (!pageToken) break;
  }
  if (pageToken) throw calendarError(502, 'CALENDAR_LIST_LIMIT', 'Your existing calendar events could not be fully checked.', 'Retry later or ask the Administrator to review this calendar connection.');
  const results = [], wanted = new Set(events.map(event => event.id)); let syncedCount = 0, removedCount = 0;
  for (const event of events) {
    try {
      const body = { summary: event.summary, location: event.location, description: event.description, status: 'confirmed', start: { dateTime: event.startDateTime, timeZone: UNIVERSITY_TIMEZONE }, end: { dateTime: event.endDateTime, timeZone: UNIVERSITY_TIMEZONE }, recurrence: [event.rrule], extendedProperties: { private: tags } };
      const old = existing.get(event.id);
      let response = old ? await send('PUT', `${base}/${event.id}`, body, old.etag ? { 'If-Match': old.etag } : {}) : await send('POST', base, { id: event.id, ...body });
      if (response.status === 409 && !old) {
        const read = await send('GET', `${base}/${event.id}`); if (!read.ok) throw googleFailure(read.status);
        const current = await read.json(); if (!owned(current)) throw calendarError(409, 'CALENDAR_EVENT_CONFLICT', 'A calendar event could not be safely updated.', 'Contact the Administrator to review this event; other calendar events were not changed.');
        response = await send('PUT', `${base}/${event.id}`, body, current.etag ? { 'If-Match': current.etag } : {});
      }
      if (!response.ok) throw googleFailure(response.status);
      syncedCount++; results.push({ id: event.id, status: 'confirmed' });
    } catch (error) { if (!error.calendarError) throw error; results.push({ id: event.id, status: 'failed', code: error.code }); }
  }
  if (syncedCount === events.length) for (const [id, old] of existing) if (!wanted.has(id)) {
    try { const response = await send('DELETE', `${base}/${encodeURIComponent(id)}`, null, old.etag ? { 'If-Match': old.etag } : {}); if (!response.ok && response.status !== 404 && response.status !== 410) throw googleFailure(response.status); removedCount++; }
    catch (error) { if (!error.calendarError) throw error; results.push({ id, status: 'failed', code: error.code }); }
  }
  const failedCount = results.filter(item => item.status === 'failed').length;
  return { ok: failedCount === 0, mode: 'google', syncedCount, failedCount, removedCount, results };
}
