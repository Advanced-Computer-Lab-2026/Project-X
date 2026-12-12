import DataTable from '../components/ui/DataTable.jsx';
import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Users } from 'lucide-react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';
import SwapCircles from './SwapCircles.jsx';

const failureText = error => `${error.message} ${error.hint || ''}`.trim();
const groupLabel = group => `Group ${group?.groupNumber || '—'}${group?.name ? ` · ${group.name}` : ''}`;

function SwapRequestSections({ termId, refreshKey, onChanged, view }) {
  const [incoming, setIncoming] = useState({ loading: true }), [mine, setMine] = useState({ loading: true });
  const [attempt, setAttempt] = useState(0);
  const [actionError, setActionError] = useState(''), [actionMessage, setActionMessage] = useState('');
  const [busyId, setBusyId] = useState('');
  const [expandedId, setExpandedId] = useState('');
  const [incomingExpanded, setIncomingExpanded] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const query = `?termId=${encodeURIComponent(termId)}`;
    const load = (path, setState, itemsFromResponse) => {
      setState({ loading: true });
      request(`/scheduling/my/${path}${query}`, { signal: controller.signal })
        .then(result => { if (!controller.signal.aborted) setState({ items: itemsFromResponse(result) }); })
        .catch(failure => { if (!controller.signal.aborted) setState({ error: failureText(failure) }); });
    };
    load('open-swap-requests', setIncoming, result => result.requests);
    load('swap-requests', setMine, result => result);
    return () => controller.abort();
  }, [termId, refreshKey, attempt]);

  const act = async (requestId, action) => {
    setBusyId(requestId); setActionError(''); setActionMessage('');
    try {
      const path = action === 'complete'
        ? `/scheduling/my/open-swap-requests/${encodeURIComponent(requestId)}/complete`
        : `/scheduling/my/swap-requests/${encodeURIComponent(requestId)}/withdraw`;
      await request(path, { method: 'POST', body: action === 'complete' ? { termId } : {} });
      setActionMessage(action === 'complete' ? 'Whole-schedule swap completed.' : 'Swap request withdrawn.');
      onChanged(action);
    } catch (failure) {
      setActionError(failureText(failure));
      if (failure.status === 409 || failure.status === 404) setAttempt(value => value + 1);
    }
    finally { setBusyId(''); }
  };

  return <>
    {actionMessage && <p className="schedule-success" role="status"><CheckCircle2 size={16} aria-hidden="true"/><span>{actionMessage}</span></p>}
    {actionError && <p className="api-error" role="alert">{actionError}</p>}
    {view === 'eligible' && <section className="directory-panel schedule-block" aria-labelledby="incoming-swaps-title">
      <div className="section-heading"><div><h3 id="incoming-swaps-title">Direct swaps available to you</h3>
        <p className="schedule-help">These are one-to-one requests from students with the same registered courses and offerings. Completing one exchanges both whole schedules directly. Use Swap circles when three students can form a group rotation.</p></div>
        {incoming.items && <span className="member-count">{incoming.items.length} OPEN</span>}</div>
      {incoming.loading && <p role="status">Loading eligible requests…</p>}
      {incoming.error && <p className="api-error" role="alert">{incoming.error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
      {incoming.items?.length === 0 && <p role="status">No open requests are currently eligible for your group.</p>}
      <div className="student-table-wrap"><DataTable className="student-table" aria-label="Eligible swap requests" pageSize={5}><tbody>{incoming.items?.map(item => <tr key={item.requestId}><td><article className="swap-request-card" key={item.requestId}>
        <div className="section-heading"><div><b>Anonymous student · {groupLabel(item.currentGroup)}</b>
          <p className="schedule-help">Wants: {(item.desiredGroups || []).map(group => groupLabel(group)).join(' or ')}</p></div>
          <button type="button" className="btn-primary" disabled={Boolean(busyId)}
            onClick={() => act(item.requestId, 'complete')}>{busyId === item.requestId ? 'Completing…' : 'Complete whole-schedule swap'}</button></div>
        <button type="button" className="text-button" aria-expanded={incomingExpanded === item.requestId} onClick={() => setIncomingExpanded(value => value === item.requestId ? '' : item.requestId)}>{incomingExpanded === item.requestId ? 'Hide timetable' : 'View complete timetable'}</button>
        {incomingExpanded === item.requestId && <WeeklyCalendar slots={item.currentSchedule?.schedule}/>}
      </article></td></tr>)}</tbody></DataTable></div>
    </section>}

    {view === 'mine' && <section className="directory-panel schedule-block" aria-labelledby="my-swaps-title">
      <div className="section-heading"><div><h3 id="my-swaps-title">My swap requests</h3>
        <p className="schedule-help">Review the group options and saved schedule for each request.</p></div></div>
      {mine.loading && <p role="status">Loading your swap history…</p>}
      {mine.error && <p className="api-error" role="alert">{mine.error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
      {mine.items?.length === 0 && <p role="status">You have no swap requests for this term.</p>}
      <div className="student-table-wrap"><DataTable className="student-table" aria-label="My swap requests" pageSize={5}><tbody>{mine.items?.map(item => <tr key={item.requestId}><td><article className="swap-request-card" key={item.requestId}>
        <div className="section-heading"><div><b>{item.submittedByViewer ? 'Submitted by you' : 'Completed by you'} · {groupLabel(item.currentGroup)}</b>
          <p className="schedule-help">Wants: {(item.desiredGroups || []).map(group => groupLabel(group)).join(' or ')}</p>
          {item.completedByGroup && <p className="schedule-help">Swapped into {groupLabel(item.submittedByViewer ? item.completedByGroup : item.currentGroup)}</p>}
          {item.completedCircle && <p className="schedule-help">Completed through a three-student swap circle</p>}
          {item.reservedCircle && <p className="schedule-help">Reserved for your proposed circle. Withdrawing this request closes that circle.</p>}
          <span className={`workflow-label ${item.status === 'Open' ? 'gold' : item.status === 'Completed' ? 'green' : 'gray'}`}><i/>{item.status}</span>
        </div><div className="swap-request-actions">
          <button type="button" className="subtle-button" aria-expanded={expandedId === item.requestId}
            onClick={() => setExpandedId(expandedId === item.requestId ? '' : item.requestId)}>
            {expandedId === item.requestId ? 'Hide saved schedule' : 'View saved schedule'}</button>
          {item.submittedByViewer && item.status === 'Open' && <button type="button" className="subtle-button" disabled={Boolean(busyId)}
            onClick={() => act(item.requestId, 'withdraw')}>{busyId === item.requestId ? 'Withdrawing…' : 'Withdraw request'}</button>}
        </div></div>
        {expandedId === item.requestId && <WeeklyCalendar slots={item.currentSchedule?.schedule}/>}
      </article></td></tr>)}</tbody></DataTable></div>
    </section>}
  </>;
}

export default function SwapDestinationGroups({ termId, initialView = 'destinations' }) {
  const [view, setView] = useState(['destinations', 'eligible', 'mine', 'circles'].includes(initialView) ? initialView : 'destinations');
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0), [compareId, setCompareId] = useState('');
  const [selectedIds, setSelectedIds] = useState([]), [submitting, setSubmitting] = useState(false);
  const [requestMessage, setRequestMessage] = useState(''), [requestError, setRequestError] = useState(''), [requestRefresh, setRequestRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setLoading(true); setError(''); setData(null); setCompareId(''); setSelectedIds([]);
    request(`/scheduling/my/swap-destinations?termId=${encodeURIComponent(termId)}`, { signal: controller.signal })
      .then(value => { if (current) setData(value); })
      .catch(failure => { if (current && failure.name !== 'AbortError') setError(failureText(failure)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, attempt]);

  const groups = data?.eligibleDestinationGroups || [];
  const compareGroup = groups.find(group => String(group.templateId) === compareId);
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

  const refreshAfterAction = action => {
    if (action === 'complete') setAttempt(value => value + 1);
    setRequestMessage(''); setRequestError('');
    setRequestRefresh(value => value + 1);
  };
  return <section className="schedule-page schedule-destinations print-hide" aria-labelledby="swap-groups-title">
    <div className="section-heading"><div><h3 id="swap-groups-title">Whole-schedule swaps</h3>
      <p className="schedule-help">Choose eligible groups to request. The system saves your current processed schedule automatically.</p></div>
      {data && <span className="member-count">{groups.length} ELIGIBLE GROUP{groups.length === 1 ? '' : 'S'}</span>}
    </div>
    <nav className="content-tabs" aria-label="Whole-schedule swap views">{[['destinations','Destination groups'],['eligible','Direct swap requests'],['circles','Swap circles'],['mine','My requests']].map(([id,label]) => <button type="button" key={id} aria-pressed={view === id} onClick={() => { setView(id); setCompareId(''); }}>{id === 'circles' && <Users size={16}/>} {label}</button>)}</nav>
    {view !== 'circles' && <div className="directory-panel circle-discovery"><Users size={25}/><div><b>More ways to reach your desired group</b><p>A three-student circle can connect requests when a direct exchange is unavailable.</p></div>
      <button className="subtle-button" onClick={() => setView('circles')}>Explore swap circles <ArrowRight size={16}/></button></div>}
    {view === 'circles' && <SwapCircles termId={termId} onChanged={refreshAfterAction} onCreateRequest={() => setView('destinations')}/>}
    {view === 'destinations' && loading && <p role="status">Loading eligible destination groups…</p>}
    {error && <p className="api-error" role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {view === 'destinations' && compareGroup && data?.currentSchedule && <main className="directory-panel swap-compare-page" aria-labelledby="swap-compare-title">
      <div className="section-heading"><div><span className="eyebrow">SCHEDULE COMPARISON</span><h2 id="swap-compare-title">Compare group timetables</h2>
        <p className="schedule-help">Review your current timetable beside the destination before submitting a request. No schedule changes until a circle is accepted by all three students.</p></div>
        <button type="button" className="subtle-button" onClick={() => setCompareId('')}><ArrowLeft size={16}/>Back to groups</button></div>
      <div className="swap-comparison-grid">
        <section className="swap-comparison-column" aria-label="Your current schedule"><header><span className="eyebrow">CURRENT SCHEDULE</span><h3>{groupLabel(data.currentGroup)}</h3><p>{(data.registeredCourseCodes || []).length} registered courses</p></header>
          <WeeklyCalendar slots={data.currentSchedule.schedule}/></section>
        <section className="swap-comparison-column is-destination" aria-label="Destination schedule"><header><span className="eyebrow">DESTINATION SCHEDULE</span><h3>{groupLabel(compareGroup)}</h3><p>{(compareGroup.registeredCourses || []).length} matching courses</p></header>
          <WeeklyCalendar slots={compareGroup.schedule}/></section>
      </div>
      <div className="swap-compare-footer"><p><b>Before you continue:</b> compare days, periods, and locations. Your current schedule remains unchanged until a complete circle is accepted.</p>
        <button type="button" className="btn-primary" onClick={() => { toggleGroup(String(compareGroup.templateId)); setCompareId(''); }}>Select {groupLabel(compareGroup)}</button></div>
    </main>}
    {data && view === 'destinations' && <>
      {!compareGroup && <>
      <p className="schedule-help">{data.academicTerm?.name} · Current group: {groupLabel(data.currentGroup)}</p>
      <p className="schedule-help">Registered subjects: {(data.registeredCourseCodes || []).join(', ')}</p>
      {data.currentSchedule && <section className="directory-panel schedule-block" aria-label="Your saved current schedule">
        <h3>Your current processed schedule</h3><p className="schedule-help">This group and schedule are read-only and will be copied into the request.</p>
        <WeeklyCalendar slots={data.currentSchedule.schedule}/>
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
                <td className="schedule-destination-action"><button type="button" className="text-button" aria-label={`Compare your schedule with group ${group.groupNumber}, ${group.name}`}
                  onClick={() => setCompareId(id)}>Compare schedules</button></td>
              </tr>;
            })}</tbody>
          </table></div>
          <div className="circle-auto-note"><Users size={18}/><p><b>Circle matching is always on.</b> Every open request is eligible automatically. Open Swap circles to check compatibility and review a proposed exchange before any schedule changes.</p></div>
          <div className="section-heading swap-submit-row"><p className="schedule-help">{selectedIds.length} desired group{selectedIds.length === 1 ? '' : 's'} selected</p>
            <button type="button" className="btn-primary" disabled={!selectedIds.length || submitting} onClick={submitRequest}>
              {submitting ? 'Submitting request…' : 'Submit whole-schedule swap request'}</button></div>
          {requestMessage && <p role="status" className="schedule-success"><CheckCircle2 size={16} aria-hidden="true"/><span>{requestMessage}</span></p>}
          {requestError && <p role="alert" className="api-error">{requestError}</p>}
        </div>
      </>}
      </>}
    </>}
    {view !== 'circles' && !compareGroup && <SwapRequestSections view={view} termId={termId} refreshKey={requestRefresh} onChanged={refreshAfterAction}/>}
  </section>;
}
