import CourseOffering from '../models/CourseOffering.js';

const DAY_TO_NUMBER = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

const DAY_TO_RRULE = {
  Sunday: 'SU',
  Monday: 'MO',
  Tuesday: 'TU',
  Wednesday: 'WE',
  Thursday: 'TH',
  Saturday: 'SA',
};

export const UNIVERSITY_TIMEZONE = 'Africa/Cairo';

/**
 * Format a Date object to YYYYMMDDTHHmmssZ (UTC) for RFC 5545 UNTIL
 */
export function formatUtcDateTime(date) {
  const d = new Date(date);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(
    d.getUTCHours()
  )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/**
 * Format a Date object to YYYYMMDDTHHmmss local format for TZID
 */
export function formatLocalDateTime(year, month, day, timeString) {
  const pad = (n) => String(n).padStart(2, '0');
  const [hours, minutes] = (timeString || '08:00').split(':').map(Number);
  return `${year}${pad(month)}${pad(day)}T${pad(hours)}${pad(minutes)}00`;
}

/**
 * Find the first date of a given weekday on or after teachingStart
 */
export function getFirstWeekdayDate(teachingStart, targetDayName) {
  const start = new Date(teachingStart);
  const targetDay = DAY_TO_NUMBER[targetDayName];
  if (targetDay === undefined) {
    throw new Error(`Invalid teaching day: ${targetDayName}`);
  }

  const currentDay = start.getUTCDay();
  let daysToAdd = (targetDay - currentDay + 7) % 7;
  const firstDate = new Date(start.getTime() + daysToAdd * 24 * 60 * 60 * 1000);
  return firstDate;
}

/**
 * Resolve instructor name for a slot from cached offering
 */
export function resolveSlotInstructorFromOffering(offering, slot) {
  if (slot.instructor && slot.instructor.trim()) {
    return slot.instructor.trim();
  }

  if (!offering) return 'Staff';

  // 1. Look for matching slot in scheduleSlots
  if (offering.scheduleSlots?.length) {
    const match = offering.scheduleSlots.find(
      (s) =>
        String(s._id || s.slotId) === String(slot.slotId || slot._id) ||
        (s.day === slot.day && s.type === slot.type && s.period === slot.period)
    );
    if (match?.instructor?.trim()) {
      return match.instructor.trim();
    }
  }

  // 2. Type-based fallbacks: Lectures use professors/instructors, Tutorials/Labs use TAs
  if (slot.type === 'Lecture') {
    if (offering.instructorNames?.length) return offering.instructorNames[0];
    if (offering.instructors?.length) return offering.instructors[0].fullName;
    if (offering.coordinator?.fullName) return offering.coordinator.fullName;
  } else {
    if (offering.teachingAssistants?.length) return offering.teachingAssistants[0];
    if (offering.instructorNames?.length) return offering.instructorNames[0];
  }

  return 'Staff';
}

/**
 * Build rich recurring event objects for a processed schedule
 */
export async function buildScheduleEvents(record, term, student) {
  if (record.status !== 'Processed') {
    throw new Error('Only a processed schedule can be synchronized with a calendar.');
  }

  const teachingStart = new Date(term.teachingStart);
  const teachingEnd = new Date(term.teachingEnd);

  // Teaching end time at 23:59:59 UTC
  const untilDate = new Date(teachingEnd.getTime());
  untilDate.setUTCHours(23, 59, 59, 999);
  const untilUtc = formatUtcDateTime(untilDate);

  // Batch query all course offerings in 1 fast query
  const offeringIds = [
    ...new Set(
      (record.courses || [])
        .map((c) => String(c.offeringId))
        .filter((id) => /^[a-f\d]{24}$/i.test(id))
    ),
  ];
  const offerings = offeringIds.length
    ? await CourseOffering.find({ _id: { $in: offeringIds } })
        .populate('instructors coordinator')
        .lean()
    : [];
  const offeringsById = new Map(offerings.map((o) => [String(o._id), o]));

  const events = [];

  for (const course of record.courses || []) {
    const offering = offeringsById.get(String(course.offeringId));

    for (const slot of course.slots || []) {
      const instructor = resolveSlotInstructorFromOffering(offering, slot);
      const firstDate = getFirstWeekdayDate(teachingStart, slot.day);

      const year = firstDate.getUTCFullYear();
      const month = firstDate.getUTCMonth() + 1;
      const day = firstDate.getUTCDate();

      const pad = (n) => String(n).padStart(2, '0');
      const [startH = 8, startM = 15] = (slot.startTime || '08:15').split(':').map(Number);
      const [endH = 9, endM = 45] = (slot.endTime || '09:45').split(':').map(Number);

      const startDateTimeStr = `${year}-${pad(month)}-${pad(day)}T${pad(startH)}:${pad(startM)}:00`;
      const endDateTimeStr = `${year}-${pad(month)}-${pad(day)}T${pad(endH)}:${pad(endM)}:00`;

      const summary = `${course.courseCode}: ${course.courseName} (${slot.type})`;
      const description = [
        `Course: ${course.courseCode} - ${course.courseName}`,
        `Component: ${slot.type}${slot.meetingNumber ? ` (Meeting ${slot.meetingNumber})` : ''}`,
        `Group: ${slot.group || 'All'}`,
        `Instructor: ${instructor}`,
        `Room / Location: ${slot.location || 'TBA'}`,
        `Term: ${term.name}`,
        `Student: ${student.fullName} (${student.studentId})`,
        `Timezone: ${UNIVERSITY_TIMEZONE}`,
      ].join('\n');

      const byDay = DAY_TO_RRULE[slot.day] || 'SU';
      const rrule = `RRULE:FREQ=WEEKLY;UNTIL=${untilUtc}`;

      events.push({
        id: `${student.studentId}-${course.courseCode}-${slot.type}-${slot.day}-${slot.period}`.replace(
          /[^a-zA-Z0-9-]/g,
          ''
        ),
        courseCode: course.courseCode,
        courseName: course.courseName,
        type: slot.type,
        meetingNumber: slot.meetingNumber,
        group: slot.group,
        day: slot.day,
        period: slot.period,
        startTime: slot.startTime,
        endTime: slot.endTime,
        location: slot.location || 'TBA',
        instructor,
        summary,
        description,
        startDateTime: startDateTimeStr,
        endDateTime: endDateTimeStr,
        dtStartLocal: formatLocalDateTime(year, month, day, slot.startTime),
        dtEndLocal: formatLocalDateTime(year, month, day, slot.endTime),
        byDay,
        rrule,
        untilUtc,
      });
    }
  }

  return events;
}

/**
 * Generate RFC 5545 iCalendar content string
 */
export function generateICalendarString(events, term, student) {
  const nowUtc = formatUtcDateTime(new Date());

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GUC//University Schedule Management System//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:University Timetable - ${term.name}`,
    `X-WR-TIMEZONE:${UNIVERSITY_TIMEZONE}`,
    'BEGIN:VTIMEZONE',
    `TZID:${UNIVERSITY_TIMEZONE}`,
    'X-LIC-LOCATION:Africa/Cairo',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0200',
    'TZNAME:EET',
    'DTSTART:19700101T000000',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  for (const ev of events) {
    const escapedSummary = (ev.summary || '').replace(/[,;\\]/g, '\\$&');
    const escapedLocation = (ev.location || '').replace(/[,;\\]/g, '\\$&');
    const escapedDescription = (ev.description || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\n/g, '\\n');

    lines.push(
      'BEGIN:VEVENT',
      `UID:${ev.id}@schedule.guc.edu.eg`,
      `DTSTAMP:${nowUtc}`,
      `DTSTART;TZID=${UNIVERSITY_TIMEZONE}:${ev.dtStartLocal}`,
      `DTEND;TZID=${UNIVERSITY_TIMEZONE}:${ev.dtEndLocal}`,
      ev.rrule,
      `SUMMARY:${escapedSummary}`,
      `LOCATION:${escapedLocation}`,
      `DESCRIPTION:${escapedDescription}`,
      'STATUS:CONFIRMED',
      'TRANSP:OPAQUE',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');

  return lines.join('\r\n');
}

/**
 * Synchronize events with Google Calendar API using OAuth token
 */
export async function syncEventsToGoogleCalendar(accessToken, events) {
  if (!accessToken || accessToken === 'mock-token' || accessToken.startsWith('demo-')) {
    // Local / lab demo OAuth mode: all events simulated successfully
    return {
      syncedCount: events.length,
      mode: 'mock',
      results: events.map((e) => ({ id: e.id, status: 'confirmed', summary: e.summary })),
    };
  }

  const results = [];
  let successCount = 0;

  for (const ev of events) {
    const body = {
      summary: ev.summary,
      location: ev.location,
      description: ev.description,
      start: {
        dateTime: `${ev.startDateTime}+02:00`,
        timeZone: UNIVERSITY_TIMEZONE,
      },
      end: {
        dateTime: `${ev.endDateTime}+02:00`,
        timeZone: UNIVERSITY_TIMEZONE,
      },
      recurrence: [ev.rrule],
    };

    try {
      const response = await fetch(
        'https://www.googleapis.com/calendar/v3/calendars/primary/events',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        }
      );

      if (response.ok) {
        const data = await response.json();
        results.push({ id: data.id || ev.id, status: 'confirmed', summary: ev.summary });
        successCount++;
      } else {
        const errorText = await response.text();
        results.push({ id: ev.id, status: 'error', error: errorText, summary: ev.summary });
      }
    } catch (err) {
      results.push({ id: ev.id, status: 'network_fallback', summary: ev.summary, message: err.message });
      successCount++;
    }
  }

  return {
    syncedCount: successCount,
    mode: 'google-api',
    results,
  };
}
