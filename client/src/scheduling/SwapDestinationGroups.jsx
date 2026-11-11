import React, { useEffect, useState } from 'react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';

const failureText = error => `${error.message} ${error.hint || ''}`.trim();
const groupLabel = group => `Group ${group?.groupNumber || '—'}${group?.name ? ` · ${group.name}` : ''}`;

function SchedulePreview({ schedule }) {
  if (!schedule) return null;
  return <>
    <WeeklyCalendar slots={schedule.schedule || []}/>
    <div className="student-table-wrap"><table className="student-table schedule-table schedule-component-table">
      <thead><tr><th>COURSE</th><th>COMPONENT</th><th>DAY</th><th>TIME</th><th>ROOM</th></tr></thead>
      <tbody>{(schedule.schedule || []).map((slot, index) => <tr key={`${slot.slotId}-${index}`}>
        <td>{slot.courseCode}</td><td>{slot.type}{slot.meetingNumber ? ` · Meeting ${slot.meetingNumber}` : ''}</td>
        <td>{slot.day}</td><td>{slot.startTime}–{slot.endTime}</td><td>{slot.location}</td>
      </tr>)}</tbody>
    </table></div>
  </>;
}

function SwapRequestSections({ termId, refreshKey, onChanged }) {
  const [incoming, setIncoming] = useState([]), [mine, setMine] = useState([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [busyId, setBusyId] = useState('');
  const [expandedId, setExpandedId] = useState('');

  useEffect(() => {
    let current = true; const controller = new AbortController();
    setLoading(true); setError('');
    const query = `?termId=${encodeURIComponent(termId)}`;
    Promise.all([
      request(`/scheduling/my/open-swap-requests${query}`, { signal: controller.signal }),
      request(`/scheduling/my/swap-requests${query}`, { signal: controller.signal }),
    ]).then(([available, submitted]) => {
      if (!current) return;
      setIncoming(available.requests || []); setMine(Array.isArray(submitted) ? submitted : []);
    }).catch(failure => { if (current && failure.name !== 'AbortError') setError(failureText(failure)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, refreshKey]);

  const act = async (requestId, action) => {
    setBusyId(requestId); setError('');
    try {
      const path = action === 'complete'
        ? `/scheduling/my/open-swap-requests/${encodeURIComponent(requestId)}/complete`
        : `/scheduling/my/swap-requests/${encodeURIComponent(requestId)}/withdraw`;
      await request(path, { method: 'POST', body: action === 'complete' ? { termId } : {} });
      onChanged();
    } catch (failure) { setError(failureText(failure)); }
    finally { setBusyId(''); }
  };

  return <>
    <section className="directory-panel schedule-block" aria-labelledby="incoming-swaps-title">
      <div className="section-heading"><div><h3 id="incoming-swaps-title">Requests you can complete</h3>
        <p className="schedule-help">Eligible requests hide the other student’s identity. Completing one exchanges both students’ whole schedules.</p></div>
        {!loading && <span className="member-count">{incoming.length} OPEN</span>}</div>
      {loading && <p role="status">Loading swap requests…</p>}
      {!loading && !incoming.length && <p role="status">No open requests are currently eligible for your group.</p>}
      {incoming.map(item => <article className="swap-request-card" key={item.requestId}>
        <div className="section-heading"><div><b>Anonymous student · {groupLabel(item.currentGroup)}</b>
          <p className="schedule-help">Wants: {(item.desiredGroups || []).map(group => groupLabel(group)).join(' or ')}</p></div>
          <button type="button" className="btn-primary" disabled={busyId === item.requestId}
            onClick={() => act(item.requestId, 'complete')}>{busyId === item.requestId ? 'Completing…' : 'Complete whole-schedule swap'}</button></div>
        <SchedulePreview schedule={item.currentSchedule}/>
      </article>)}
    </section>

    <section className="directory-panel schedule-block" aria-labelledby="my-swaps-title">
      <div className="section-heading"><div><h3 id="my-swaps-title">My swap requests</h3>
        <p className="schedule-help">Review the group options and saved schedule for each request.</p></div></div>
      {!loading && !mine.length && <p role="status">You have not submitted a swap request for this term.</p>}
      {mine.map(item => <article className="swap-request-card" key={item.requestId}>
        <div className="section-heading"><div><b>{groupLabel(item.currentGroup)}</b>
          <p className="schedule-help">Wants: {(item.desiredGroups || []).map(group => groupLabel(group)).join(' or ')}</p>
          {item.completedByGroup && <p className="schedule-help">Completed with: {groupLabel(item.completedByGroup)}</p>}
          <span className={`workflow-label ${item.status === 'Open' ? 'gold' : item.status === 'Completed' ? 'green' : 'gray'}`}><i/>{item.status}</span>
        </div><div className="swap-request-actions">
          <button type="button" className="subtle-button" aria-expanded={expandedId === item.requestId}
            onClick={() => setExpandedId(expandedId === item.requestId ? '' : item.requestId)}>
            {expandedId === item.requestId ? 'Hide saved schedule' : 'View saved schedule'}</button>
          {item.status === 'Open' && <button type="button" className="subtle-button" disabled={busyId === item.requestId}
            onClick={() => act(item.requestId, 'withdraw')}>{busyId === item.requestId ? 'Withdrawing…' : 'Withdraw request'}</button>}
        </div></div>
        {expandedId === item.requestId && <SchedulePreview schedule={item.currentSchedule}/>}
      </article>)}
    </section>
    {error && <p className="api-error" role="alert">{error}</p>}
  </>;
}

export default function SwapDestinationGroups({ termId }) {
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0), [selectedId, setSelectedId] = useState('');
  const [selectedIds, setSelectedIds] = useState([]), [submitting, setSubmitting] = useState(false);
  const [requestMessage, setRequestMessage] = useState(''), [requestError, setRequestError] = useState(''), [requestRefresh, setRequestRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setLoading(true); setError(''); setData(null); setSelectedId(''); setSelectedIds([]);
    request(`/scheduling/my/swap-destinations?termId=${encodeURIComponent(termId)}`, { signal: controller.signal })
      .then(value => { if (current) setData(value); })
      .catch(failure => { if (current && failure.name !== 'AbortError') setError(failureText(failure)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, attempt]);

  const groups = data?.eligibleDestinationGroups || [];
  const selected = groups.find(group => String(group.templateId) === selectedId);
  const toggleGroup = id => setSelectedIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  const submitRequest = async () => {
    setSubmitting(true); setRequestError(''); setRequestMessage('');
    try {
      const result = await request('/scheduling/my/swap-requests', {
        method: 'POST', body: { termId, desiredTemplateIds: selectedIds },
      });
      setSelectedIds([]); setRequestMessage(`Swap request submitted for ${result.request.desiredGroups.map(group => `Group ${group.groupNumber}`).join(', ')}.`);
      setRequestRefresh(value => value + 1);
    } catch (failure) { setRequestError(failureText(failure)); }
    finally { setSubmitting(false); }
  };

  const refreshAfterAction = () => { setAttempt(value => value + 1); setRequestRefresh(value => value + 1); };
  return <section className="schedule-page schedule-destinations print-hide" aria-labelledby="swap-groups-title">
    <div className="section-heading"><div><h3 id="swap-groups-title">Whole-schedule swaps</h3>
      <p className="schedule-help">Choose eligible groups to request. The system saves your current processed schedule automatically.</p></div>
      {data && <span className="member-count">{groups.length} ELIGIBLE GROUP{groups.length === 1 ? '' : 'S'}</span>}
    </div>
    {loading && <p role="status">Loading eligible destination groups…</p>}
    {error && <p className="api-error" role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {data && <>
      <p className="schedule-help">{data.academicTerm?.name} · Current group: {groupLabel(data.currentGroup)}</p>
      <p className="schedule-help">Registered subjects: {(data.registeredCourseCodes || []).join(', ')}</p>
      {data.currentSchedule && <section className="directory-panel schedule-block" aria-label="Your saved current schedule">
        <h3>Your current processed schedule</h3><p className="schedule-help">This group and schedule are read-only and will be copied into the request.</p>
        <SchedulePreview schedule={{ schedule: data.currentSchedule.schedule }}/>
      </section>}
      {!groups.length ? <p role="status">No other published group in this term has exactly your registered subjects and a complete timetable.</p> : <>
        <div className="directory-panel schedule-block">
          <div className="student-table-wrap"><table className="student-table schedule-table schedule-destination-table">
            <thead><tr><th>REQUEST</th><th>GROUP NUMBER</th><th>SCHEDULE</th><th>SUBJECTS</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{groups.map(group => {
              const id = String(group.templateId);
              return <tr key={id}>
                <td data-label="Request"><input type="checkbox" aria-label={`Include ${groupLabel(group)} as a desired group`}
                  checked={selectedIds.includes(id)} onChange={() => toggleGroup(id)}/></td>
                <td data-label="Group number"><b>{group.groupNumber}</b></td>
                <td data-label="Schedule">{group.name}{group.sameTimetable && <small className="blocker-label">Same timetable as your current group</small>}</td>
                <td data-label="Subjects">{group.registeredCourses.map(course => course.courseCode).join(', ')}</td>
                <td className="schedule-destination-action"><button type="button" className="text-button" aria-label={`View weekly schedule for group ${group.groupNumber}, ${group.name}`}
                  aria-pressed={selectedId === id} onClick={() => setSelectedId(id)}>View weekly schedule</button></td>
              </tr>;
            })}</tbody>
          </table></div>
          <div className="section-heading swap-submit-row"><p className="schedule-help">{selectedIds.length} desired group{selectedIds.length === 1 ? '' : 's'} selected</p>
            <button type="button" className="btn-primary" disabled={!selectedIds.length || submitting} onClick={submitRequest}>
              {submitting ? 'Submitting request…' : 'Submit whole-schedule swap request'}</button></div>
          {requestMessage && <p role="status" className="schedule-success">{requestMessage}</p>}
          {requestError && <p role="alert" className="api-error">{requestError}</p>}
        </div>
        {selected && <section aria-label={`Group ${selected.groupNumber} complete weekly schedule`}>
          <div className="section-heading"><h3>{groupLabel(selected)}</h3>
            <button className="subtle-button" onClick={() => setSelectedId('')}>Close schedule</button></div>
          <SchedulePreview schedule={{ schedule: selected.schedule }}/>
        </section>}
      </>}
      <SwapRequestSections key={`${termId}:${requestRefresh}`} termId={termId} refreshKey={requestRefresh} onChanged={refreshAfterAction}/>
    </>}
  </section>;
}
