import React from 'react';
import { slotsConflict, TEACHING_DAYS } from './timetable.js';

const slotIsComplete = (slot) => Boolean(slot.day && slot.startTime && slot.endTime && slot.location?.trim());
const isMeeting = (slot, meetingNumber) => Number(slot.meetingNumber ?? 1) === Number(meetingNumber);
const slotLabel = (slot) => {
  const time = slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : `Period ${slot.period ?? '—'}`;
  const places = [slot.day || 'Day missing', time, slot.location?.trim() || 'Room missing'];
  if (slot.group && slot.group !== 'All') places.push(`Group ${slot.group}`);
  const remaining = slot.capacity == null ? null : Math.max(0, Number(slot.capacity) - Number(slot.enrolledCount || 0));
  if (remaining !== null && Number.isFinite(remaining)) places.push(`${remaining} seat${remaining === 1 ? '' : 's'} left`);
  return places.join(' · ');
};

export default function CourseTimePicker({ offering, type, meetingNumber = 1, groupNumber = '', slotIds = [], occupiedSlots = [], onSelect }) {
  const meetingSlots = offering.scheduleSlots.filter((slot) => slot.type === type && isMeeting(slot, meetingNumber));
  const matchingGroup = meetingSlots.filter((slot) => String(slot.group || 'All') === String(groupNumber));
  const options = (matchingGroup.length ? matchingGroup : meetingSlots.filter((slot) => !slot.group || slot.group === 'All'))
    .slice()
    .sort((a, b) => (TEACHING_DAYS.indexOf(a.day) - TEACHING_DAYS.indexOf(b.day))
      || String(a.startTime || a.period).localeCompare(String(b.startTime || b.period))
      || String(a.location).localeCompare(String(b.location)));
  const selected = options.filter((slot) => slotIds.some((id) => String(id) === String(slot._id)));
  const current = selected.length === 1 ? selected[0] : null;
  const currentConflict = current && occupiedSlots.find((slot) => slotsConflict(current, slot));
  const label = `${offering.course?.code || ''} ${type} meeting ${meetingNumber} slot and room`.trim();

  return <div className="schedule-time-picker">
    <label>{type} meeting {meetingNumber} slot and room<select aria-label={label} value={current?._id || ''} onChange={(event) => onSelect(event.target.value)}>
      <option value="">Choose an available option</option>
      {options.map((slot) => {
        const conflict = occupiedSlots.find((other) => slotsConflict(slot, other));
        const complete = slotIsComplete(slot);
        const isCurrent = String(current?._id) === String(slot._id);
        const remaining = slot.capacity == null ? null : Number(slot.capacity) - Number(slot.enrolledCount || 0);
        const full = remaining !== null && Number.isFinite(remaining) && remaining <= 0;
        const unavailable = !complete || Boolean(conflict) || full;
        const suffix = !complete ? ' · Complete slot details in Offerings' : conflict ? ` · Clashes with ${conflict.courseCode}` : full ? ' · Full' : '';
        return <option key={slot._id} value={slot._id} disabled={unavailable && !isCurrent}>
          {slotLabel(slot)}{suffix}
        </option>;
      })}
    </select></label>
    {!options.length && <p className="schedule-slot-guidance">No {type.toLowerCase()} options are listed for meeting {meetingNumber} in this student group. Add matching group sections in Offerings.</p>}
    {options.length > 0 && options.every((slot) => !slotIsComplete(slot)) && <p className="schedule-slot-guidance">These options need a day, start and end time, and room before they can be scheduled. Complete them in Offerings.</p>}
    {selected.length > 1 && <p className="schedule-alert" role="alert">Choose one time slot and one room for this {type.toLowerCase()} meeting.</p>}
    {currentConflict && <p className="schedule-alert" role="alert">This option overlaps {currentConflict.courseCode} {currentConflict.type.toLowerCase()} on {currentConflict.day}. Choose another option.</p>}
  </div>;
}
