import React from 'react';
const days = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
export default function WeeklyCalendar({ slots = [] }) {
  return <div className="schedule-calendar" aria-label="Weekly calendar">{days.map(day => <section className="schedule-day" key={day} aria-label={day}>
    <h4>{day}</h4>{slots.filter(slot => slot.day === day).sort((a,b) => (a.startTime || '').localeCompare(b.startTime || '')).map((slot, index) =>
      <article className="schedule-slot" key={`${slot.slotId}-${index}`}><b>{slot.courseCode}</b><span>{slot.courseName}</span>
        <strong>{slot.startTime}–{slot.endTime}</strong><span>{slot.type} · {slot.group || 'All'}</span><span>{slot.location}</span></article>)}
    {!slots.some(slot => slot.day === day) && <p className="table-muted">Day off</p>}
  </section>)}</div>;
}
