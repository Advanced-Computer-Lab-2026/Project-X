import React, { useState } from 'react';
import { DAILY_PERIODS, TEACHING_DAYS, periodOf } from './timetable.js';

export default function CourseTimePicker({ offering, type, slotIds = [], onSelect }) {
  const selected = offering.scheduleSlots.filter((slot) => slot.type === type && slotIds.includes(slot._id));
  const [day, setDay] = useState(selected[0]?.day || '');
  const [period, setPeriod] = useState(selected[0] ? String(periodOf(selected[0])) : '');
  const current = selected.length === 1 ? selected[0] : null;
  const slotsAt = (value) => offering.scheduleSlots.filter((slot) => slot.type === type && slot.day === day
    && periodOf(slot) === Number(value) && typeof slot.location === 'string' && slot.location.trim());
  const roomSlots = [...new Map(slotsAt(period).map((slot) => [slot.location.trim().toLowerCase(), slot])).values()];
  // Retain a saved slot's identity when legacy entries share the same room and time.
  const rooms = roomSlots.map((slot) => current && current.day === day && periodOf(current) === Number(period)
    && current.location.trim().toLowerCase() === slot.location.trim().toLowerCase() ? current : slot);

  return <div className="schedule-time-picker">
    <label>{type} day<select aria-label={`${offering.course?.code || ''} ${type} day`.trim()} value={day} onChange={(event) => { setDay(event.target.value); setPeriod(''); onSelect(''); }}>
      <option value="">Select day</option>
      {TEACHING_DAYS.map((name) => <option key={name} value={name}>{name}</option>)}
    </select></label>
    <label>{type} time<select aria-label={`${offering.course?.code || ''} ${type} time`.trim()} value={period} disabled={!day} onChange={(event) => {
      const value = event.target.value;
      setPeriod(value);
      const candidates = slotsAt(value);
      onSelect(candidates.length === 1 ? candidates[0]._id : '');
    }}>
      <option value="">Select time slot</option>
      {DAILY_PERIODS.map(({ period: value, start, end }) => <option key={value} value={value} disabled={!slotsAt(value).length}>
        Slot {value} {start}-{end}{slotsAt(value).length ? '' : ' | Not offered'}
      </option>)}
    </select></label>
    <label>{type} room<select aria-label={`${offering.course?.code || ''} ${type} room`.trim()} value={current?._id || ''} disabled={!rooms.length} onChange={(event) => onSelect(event.target.value)}>
      <option value="">Select room</option>
      {rooms.map((slot) => <option key={slot._id} value={slot._id}>{slot.location}</option>)}
    </select></label>
    {selected.length > 1 && <p className="schedule-alert" role="alert">Choose one time slot and one room for this {type.toLowerCase()}.</p>}
  </div>;
}
