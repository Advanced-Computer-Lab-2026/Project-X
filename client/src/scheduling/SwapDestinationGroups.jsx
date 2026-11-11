import React, { useEffect, useState } from 'react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';

export default function SwapDestinationGroups({ termId }) {
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0), [selectedId, setSelectedId] = useState('');
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setLoading(true); setError(''); setData(null); setSelectedId('');
    request(`/scheduling/my/swap-destinations?termId=${encodeURIComponent(termId)}`, { signal: controller.signal })
      .then(value => { if (current) setData(value); })
      .catch(failure => { if (current && failure.name !== 'AbortError') setError(`${failure.message} ${failure.hint || ''}`.trim()); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, attempt]);

  const groups = data?.eligibleDestinationGroups || [];
  const selected = groups.find(group => String(group.templateId) === selectedId);
  return <section className="schedule-page schedule-destinations print-hide" aria-labelledby="swap-groups-title">
    <div className="section-heading"><h3 id="swap-groups-title">Eligible destination groups</h3>
      {data && <span className="member-count">{groups.length} GROUP{groups.length === 1 ? '' : 'S'}</span>}
    </div>
    {loading && <p role="status">Loading eligible destination groups...</p>}
    {error && <p className="api-error" role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {data && <>
      <p className="schedule-help">{data.academicTerm?.name} · Current group: {data.currentGroupNumber || 'Not set'}</p>
      <p className="schedule-help">Registered subjects: {(data.registeredCourseCodes || []).join(', ')}</p>
      {!groups.length ? <p role="status">No other published group in this term has exactly your registered subjects and a complete timetable.</p> : <>
        <div className="directory-panel schedule-block">
          <div className="student-table-wrap"><table className="student-table schedule-table schedule-destination-table">
            <thead><tr><th>GROUP NUMBER</th><th>SCHEDULE</th><th>SUBJECTS</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{groups.map(group => <tr key={group.templateId}>
              <td data-label="Group number"><b>{group.groupNumber}</b></td>
              <td data-label="Schedule">{group.name}{group.sameTimetable && <small className="blocker-label">Same timetable as your current group</small>}</td>
              <td data-label="Subjects">{group.registeredCourses.map(course => course.courseCode).join(', ')}</td>
              <td className="schedule-destination-action"><button type="button" className="text-button" aria-label={`View weekly schedule for group ${group.groupNumber}, ${group.name}`}
                aria-pressed={selectedId === String(group.templateId)} onClick={() => setSelectedId(String(group.templateId))}>View weekly schedule</button></td>
            </tr>)}</tbody>
          </table></div>
        </div>
        {selected && <section aria-label={`Group ${selected.groupNumber} complete weekly schedule`}>
          <div className="section-heading"><h3>Group {selected.groupNumber} · {selected.name}</h3>
            <button className="subtle-button" onClick={() => setSelectedId('')}>Close schedule</button>
          </div>
          <WeeklyCalendar slots={selected.schedule}/>
          <div className="student-table-wrap"><table className="student-table schedule-table schedule-component-table">
            <thead><tr><th>COURSE</th><th>COMPONENT</th><th>DAY</th><th>TIME</th><th>ROOM</th></tr></thead>
            <tbody>{selected.schedule.map((slot, index) => <tr key={`${slot.slotId}-${index}`}>
              <td>{slot.courseCode}</td><td>{slot.type}</td><td>{slot.day}</td><td>{slot.startTime}-{slot.endTime}</td><td>{slot.location}</td>
            </tr>)}</tbody>
          </table></div>
        </section>}
      </>}
    </>}
  </section>;
}
