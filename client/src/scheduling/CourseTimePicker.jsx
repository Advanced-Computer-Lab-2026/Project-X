import React, { useState } from 'react';
import { DAILY_PERIODS, TEACHING_DAYS, periodOf, sectionOf, slotsForSection } from './timetable.js';

export default function CourseTimePicker({ offering, type, slotIds = [], onSelect }) {
  const selected = offering.scheduleSlots.filter((slot) => slot.type === type && slotIds.includes(slot._id));
  const [day, setDay] = useState(selected[0]?.day || '');
  const current = selected.find((slot) => slot.day === day);
  const value = current ? `${periodOf(current)}:${sectionOf(current)}` : '';
  const choices = DAILY_PERIODS.flatMap(({ period, start, end }) => {
    const sections = [...new Set(offering.scheduleSlots
      .filter((slot) => slot.type === type && slot.day === day && periodOf(slot) === period)
      .map(sectionOf))];
    return sections.length ? sections.map((section) => ({
      value: `${period}:${section}`, section,
      label: `Slot ${period} ${start}-${end} | ${slotsForSection(offering, type, section)
        .filter((slot) => slot.day === day && periodOf(slot) === period).map((slot) => slot.location).join(', ')}`
        + (sections.length > 1 ? ` | Section ${section}` : ''),
    })) : [{ value: String(period), label: `Slot ${period} ${start}-${end} | Not offered`, disabled: true }];
  });

  return <div className="schedule-time-picker">
    <label>{type} day<select aria-label={`${offering.course?.code || ''} ${type} day`.trim()} value={day} onChange={(event) => { setDay(event.target.value); onSelect(''); }}>
      <option value="">Select day</option>
      {TEACHING_DAYS.map((name) => <option key={name} value={name}>{name}</option>)}
    </select></label>
    <label>{type} time<select aria-label={`${offering.course?.code || ''} ${type} time`.trim()} value={value} disabled={!day} onChange={(event) => onSelect(choices.find((choice) => choice.value === event.target.value)?.section || '')}>
      <option value="">Select time slot</option>
      {choices.map((choice) => <option key={choice.value} value={choice.value} disabled={choice.disabled}>{choice.label}</option>)}
    </select></label>
    <p className="schedule-help">{selected.map((slot) => `${slot.day} ${slot.startTime || '?'}-${slot.endTime || '?'} | ${slot.location}`).join('; ') || 'No time selected'}</p>
  </div>;
}
