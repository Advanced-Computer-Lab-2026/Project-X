import React from 'react';
import { slotIsComplete, slotsConflict, TEACHING_DAYS } from './timetable.js';

const slotLabel = (slot) => {
  const time = slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : `Period ${slot.period ?? '—'}`;
  const details = [slot.day || 'Day missing', time, slot.location?.trim() || 'Room missing'];
  if (slot.group && slot.group !== 'All') details.push(`Group ${slot.group}`);
  if (slot.meetingNumber != null) details.push(`Meeting ${slot.meetingNumber}`);
  if (slot.optionNumber != null) details.push(`Option ${slot.optionNumber}`);
  const remaining = slot.capacity == null ? null : Math.max(0, Number(slot.capacity) - Number(slot.enrolledCount || 0));
  if (remaining !== null && Number.isFinite(remaining)) details.push(`${remaining} seat${remaining === 1 ? '' : 's'} left`);
  return details.join(' · ');
};

export default function CourseTimePicker({ offering, type, meetingNumber = 1, groupNumber = '', slotIds = [], occupiedSlots = [], onSelect }) {
  const meetingSlots = offering.scheduleSlots.filter((slot) => slot.type === type
    && (Number(slot.meetingNumber) === Number(meetingNumber) || (slot.meetingNumber == null && Number(meetingNumber) === 1)));
  const matchingGroup = meetingSlots.filter((slot) => String(slot.group || 'All') === String(groupNumber));
  const options = (matchingGroup.length ? matchingGroup : meetingSlots.filter((slot) => !slot.group || slot.group === 'All'))
    .slice()
    .sort((a, b) => (TEACHING_DAYS.indexOf(a.day) - TEACHING_DAYS.indexOf(b.day))
      || String(a.startTime || a.period).localeCompare(String(b.startTime || b.period))
      || Number(a.optionNumber || 0) - Number(b.optionNumber || 0)
      || String(a.location).localeCompare(String(b.location)));
  const selected = meetingSlots.filter((slot) => slotIds.some((id) => String(id) === String(slot._id)));
  const current = selected.length === 1 ? selected[0] : null;
  const currentAvailable = current && options.some((slot) => String(slot._id) === String(current._id));
  const currentConflict = currentAvailable && occupiedSlots.find((slot) => slotsConflict(current, slot));

  return <div className="schedule-time-picker">
    <label>{type} meeting {meetingNumber} slot and room<select
      aria-label={`${offering.course?.code || ''} ${type} meeting ${meetingNumber} slot and room`.trim()}
      value={currentAvailable ? current._id : ''}
      onChange={(event) => onSelect(event.target.value)}
    >
      <option value="">Choose an available option</option>
      {options.map((slot) => {
        const conflict = occupiedSlots.find((other) => slotsConflict(slot, other));
        const complete = slotIsComplete(slot);
        const isCurrent = String(current?._id) === String(slot._id);
        const remaining = slot.capacity == null ? null : Number(slot.capacity) - Number(slot.enrolledCount || 0);
        const full = remaining !== null && Number.isFinite(remaining) && remaining <= 0;
        const unavailable = !complete || Boolean(conflict) || full;
        const suffix = !complete ? ' · Complete slot details in Offerings'
          : conflict ? ` · Clashes with ${conflict.courseCode}`
            : full ? ' · Full' : '';
        return <option key={slot._id} value={slot._id} disabled={unavailable && !isCurrent}>
          {slotLabel(slot)}{suffix}
        </option>;
      })}
    </select></label>
    {!options.length && <p className="schedule-slot-guidance">No options are listed for this meeting. Add real days, times, and rooms in Offerings.</p>}
    {current && !currentAvailable && <p className="schedule-slot-guidance">The saved choice is not available for this group. Choose one of the listed options.</p>}
    {options.length > 0 && options.every((slot) => !slotIsComplete(slot)) && <p className="schedule-slot-guidance">These options need a day, start and end time, and room before they can be scheduled. Complete them in Offerings.</p>}
    {selected.length > 1 && <p className="schedule-alert" role="alert">Choose one time option for this meeting.</p>}
    {currentConflict && <p className="schedule-alert" role="alert">This option overlaps {currentConflict.courseCode} {currentConflict.type.toLowerCase()} on {currentConflict.day}. Choose another option.</p>}
  </div>;
}
