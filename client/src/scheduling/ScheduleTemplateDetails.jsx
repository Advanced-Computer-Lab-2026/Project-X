import React, { useEffect, useRef, useState } from 'react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';

export default function ScheduleTemplateDetails({ templateId, onBack, onEdit }) {
  const [schedule, setSchedule] = useState(null), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setLoading(true); setError(''); setSchedule(null);
    request(`/scheduling/templates/${encodeURIComponent(templateId)}`, { signal: controller.signal })
      .then(value => { if (current) setSchedule(value); })
      .catch(failure => { if (current && failure.name !== 'AbortError') setError(`${failure.message} ${failure.hint || ''}`.trim()); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [templateId, attempt]);

  const entries = (schedule?.offerings || []).map(entry => {
    const selectedIds = new Set((entry.slotIds || []).map(String));
    const slots = (entry.offering?.scheduleSlots || []).filter(slot => selectedIds.has(String(slot._id)));
    return { ...entry, slots, needsReview: !entry.offering?.course || !slots.length || slots.length !== selectedIds.size };
  });
  const calendar = entries.flatMap(entry => entry.slots.map(slot => ({ ...slot, slotId: slot._id,
    courseCode: entry.offering?.course?.code || 'Unavailable course', courseName: entry.offering?.course?.name || '',
  })));
  const creditsKnown = entries.length > 0 && entries.every(entry => Number(entry.offering?.course?.creditHours) > 0);
  const totalCredits = creditsKnown ? entries.reduce((sum, entry) => sum + Number(entry.offering.course.creditHours), 0) : null;

  return <section className="schedule-manager schedule-template-details print-hide" aria-labelledby="schedule-details-title">
    <div className="directory-panel schedule-panel">
      <div className="schedule-panel-head">
        <div><h3 id="schedule-details-title" ref={heading} tabIndex={-1}>{schedule?.name || 'Schedule details'}</h3><p className="schedule-help">View the schedule’s courses and selected weekly sections.</p></div>
        <div className="schedule-actions">
          {schedule && <button className="btn-primary" onClick={() => onEdit(schedule)}>Edit schedule</button>}
          <button className="subtle-button" onClick={onBack}>Back to schedules</button>
        </div>
      </div>
      {loading && <p className="schedule-help" role="status">Loading schedule…</p>}
      {error && <p className="schedule-alert" role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
      {schedule && <>
        <div className="detail-grid">
          <div><small>MAJOR</small><b>{schedule.major || '—'}</b></div>
          <div><small>SEMESTER</small><b>{schedule.semester ?? '—'}</b></div>
          <div><small>STUDENT GROUP</small><b>{schedule.groupNumber || 'Not set'}</b></div>
          <div><small>STATUS</small><span className={`workflow-label ${schedule.published ? 'green' : 'gray'}`}><i/>{schedule.published ? 'Published' : 'Draft'}</span></div>
          <div><small>ASSIGNED STUDENTS</small><b>{schedule.assignedCount}</b></div>
          <div><small>TOTAL CREDIT HOURS</small><b>{totalCredits ?? 'Unavailable'}</b></div>
        </div>
        {schedule.description && <p className="schedule-help schedule-description">{schedule.description}</p>}
        {schedule.assignedCount > 0 && <p className="schedule-help">This standard schedule has assigned students. Editing it updates future assignments; already processed student schedules keep their saved snapshot until reassigned.</p>}
        <div className="schedule-step">
          <div className="schedule-step-title"><h4>Courses and assigned sections</h4><span className="member-count">{entries.length} COURSES</span></div>
          {!entries.length && <p className="schedule-help">No courses have been added to this schedule.</p>}
          {entries.map(entry => <div className="schedule-offering" key={entry._id || String(entry.courseOffering)}>
            <div className="schedule-offering-head"><div><b>{entry.offering?.course?.code || 'Unavailable course'}</b> · {entry.offering?.course?.name || 'Course details are no longer available'}<small> · {Number(entry.offering?.course?.creditHours) > 0 ? `${entry.offering.course.creditHours} credit hours` : 'Credit hours unavailable'}</small></div></div>
            {entry.needsReview && <p className="schedule-alert" role="status">Some saved course or section details are missing. Complete this schedule before assigning it.</p>}
            {entry.slots.length > 0 && <div className="student-table-wrap"><table className="student-table schedule-details-table">
              <thead><tr><th>COMPONENT</th><th>SECTION</th><th>DAY</th><th>TIME</th><th>LOCATION</th></tr></thead>
              <tbody>{entry.slots.map(slot => <tr key={slot._id}><td>{slot.type}</td><td>{slot.group || 'All'}</td><td>{slot.day}</td><td>{slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : 'Time missing'}</td><td>{slot.location || '—'}</td></tr>)}</tbody>
            </table></div>}
          </div>)}
        </div>
        <div className="schedule-step"><div className="schedule-step-title"><h4>Weekly calendar</h4></div>
          {calendar.length > 0 ? <WeeklyCalendar slots={calendar}/> : <p className="schedule-help">No selected weekly sections are available to display.</p>}
        </div>
      </>}
    </div>
  </section>;
}
