import React from 'react';
import { DAILY_PERIODS, TEACHING_DAYS } from './timetable.js';

const days = [...TEACHING_DAYS, 'Friday'];
const inPeriod = (slot, period) => slot.startTime && slot.endTime
  ? slot.startTime < period.end && slot.endTime > period.start
  : Number(slot.period) === period.period;

export default function WeeklyCalendar({ slots = [] }) {
  const unplaced = slots.filter((slot) => !days.includes(slot.day) || !DAILY_PERIODS.some((period) => inPeriod(slot, period)));
  return <>
    <div className="student-table-wrap schedule-timetable-wrap">
      <table className="student-table schedule-timetable" aria-label="Weekly calendar">
        <thead><tr><th scope="col">TIME SLOT</th>{days.map((day) => <th scope="col" key={day}>{day}
          {!slots.some((slot) => slot.day === day) && <small className="table-muted">Day off</small>}
        </th>)}</tr></thead>
        <tbody>{DAILY_PERIODS.map((period) => <tr key={period.period}>
          <th scope="row">Slot {period.period}<small>{period.start}-{period.end}</small></th>
          {days.map((day) => <td key={day} aria-label={`${day}, Slot ${period.period}`}>
            {slots.filter((slot) => slot.day === day && inPeriod(slot, period)).map((slot, index) =>
              <article className="schedule-slot" key={`${slot.slotId || slot._id}-${index}`} title={slot.courseName}>
                <b>{slot.courseCode}</b>
                <strong>{slot.startTime}-{slot.endTime}</strong>
                <span>{slot.type}{slot.group && slot.group !== 'All' ? ` | Section ${slot.group}` : ''}</span>
                <span>{slot.location}</span>
              </article>)}
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {unplaced.length > 0 && <p className="schedule-alert" role="alert">Outside the daily timetable: {unplaced.map((slot) => `${slot.courseCode || slot.type} ${slot.day} ${slot.startTime || '?'}-${slot.endTime || '?'}`).join('; ')}.</p>}
  </>;
}
