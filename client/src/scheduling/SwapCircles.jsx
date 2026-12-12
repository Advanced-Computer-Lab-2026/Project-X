import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock3, RefreshCw, Users } from 'lucide-react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';

const failureText = error => `${error.message} ${error.hint || ''}`.trim();
const formatTime = value => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(value));

export default function SwapCircles({ termId, onChanged, onCreateRequest }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [message, setMessage] = useState(''), [messageCircleId, setMessageCircleId] = useState('');
  const [attempt, setAttempt] = useState(0), [loading, setLoading] = useState(true), [busy, setBusy] = useState('');
  const [expanded, setExpanded] = useState(''), [now, setNow] = useState(Date.now());
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    request(`/scheduling/my/swap-circles?termId=${encodeURIComponent(termId)}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(failure => { if (!controller.signal.aborted) setError(failureText(failure)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [termId, attempt]);

  const pending = data?.circles?.find(circle => circle.status === 'Awaiting confirmations');
  // Open whole-schedule requests are always eligible. While this view is open,
  // periodically check whether compatible requests have formed a complete circle.
  useEffect(() => {
    const requestId = data?.openRequest?.requestId;
    if (!requestId || pending || loading) return undefined;
    let stopped = false, checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const result = await request('/scheduling/my/swap-circles/find', { method: 'POST', body: { termId } });
        if (!stopped && result.circle) setData(current => current ? {
          ...current,
          circles: [result.circle, ...(current.circles || []).filter(item => item.circleId !== result.circle.circleId)],
          openRequest: { ...current.openRequest, reserved: true },
        } : current);
      } catch { /* Keep the request eligible; the manual refresh shows actionable errors. */ }
      finally { checking = false; }
    };
    check();
    const timer = setInterval(check, 20000);
    return () => { stopped = true; clearInterval(timer); };
  }, [data?.openRequest?.requestId, pending?.circleId, termId, loading]);
  // Refresh decisions from the other two sessions, and resolve expiry on the server.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => { setNow(Date.now()); setAttempt(value => value + 1); }, 15000);
    return () => clearInterval(timer);
  }, [pending?.circleId]);

  const act = async (kind, circleId) => {
    setBusy(kind); setError(''); setMessage(''); setMessageCircleId('');
    try {
      const result = await request(kind === 'find' ? '/scheduling/my/swap-circles/find' : `/scheduling/my/swap-circles/${circleId}/respond`, {
        method: 'POST', body: kind === 'find' ? { termId } : { decision: kind },
      });
      if (!active.current) return;
      const affectedCircleId = result.circle?.circleId || (kind === 'find' ? '' : circleId);
      setMessageCircleId(affectedCircleId);
      if (result.circle) setData(current => current ? {
        ...current,
        circles: [result.circle, ...(current.circles || []).filter(item => item.circleId !== result.circle.circleId)],
        openRequest: { ...current.openRequest, reserved: result.circle.status === 'Awaiting confirmations' },
      } : current);
      if (kind === 'find') setMessage(result.circle ? 'A compatible circle is ready. Review your timetable and accept when you are ready.'
        : 'No complete circle yet. Your request remains in automatic matching while this page is open.');
      else if (result.circle.status === 'Completed') {
          setMessage('All three students accepted. Your new timetable is ready in My schedule.');
          onChanged('complete');
      } else if (result.circle.status === 'Awaiting confirmations') setMessage('Your acceptance is saved. Waiting for the other students.');
      else setMessage(result.circle.closedReason || `This circle is ${result.circle.status.toLowerCase()}.`);
      if (active.current) setAttempt(value => value + 1);
    } catch (failure) { if (active.current) setError(failureText(failure)); }
    finally { if (active.current) setBusy(''); }
  };

  return <section className="swap-circles" aria-labelledby="swap-circles-title">
    <div className="directory-panel circle-intro">
      <div className="circle-heading"><span className="circle-symbol"><Users size={24}/></span><div>
        <h3 id="swap-circles-title">Three students. Three moves. One circle.</h3>
        <p>Find a route to your desired group with two other students. Review your new timetable and accept. Everyone moves together once all three confirm.</p>
      </div></div>
      <div className="circle-steps"><span>Submit a swap request</span><ArrowRight size={16}/><span>Matching checks for compatibility</span><ArrowRight size={16}/><span>All three accept and move</span></div>
    </div>

    {error && <p className="api-error" role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {!data && loading && <p role="status">Checking your swap circles…</p>}
    {data && <>
      {!pending && <div className="directory-panel circle-start">
        {!data.openRequest ? <><h3>Start with a swap request</h3><p>Choose the groups you would like to join. Every open request is automatically included in three-student matching.</p>
          <button className="btn-primary" onClick={onCreateRequest}>Choose destination groups <ArrowRight size={16}/></button></>
          : <><h3>Automatic circle matching is active</h3><p>Your request is automatically eligible. While this page is open, compatibility checks continue for students taking the same courses. Proposed moves require your approval before any schedule changes.</p>
            <button className="btn-primary" disabled={Boolean(busy)} onClick={() => act('find')}><Users size={17}/>{busy === 'find' ? 'Checking compatibility…' : 'Check for a circle now'}</button></>}
        {message && !messageCircleId && <p className="schedule-success circle-start-feedback" role="status"><CheckCircle2 size={16}/>{message}</p>}
      </div>}
      <div className="section-heading"><h3>{pending ? 'Your proposed circle' : 'Circle history'}</h3>
        <button className="subtle-button" disabled={Boolean(busy) || loading} onClick={() => setAttempt(value => value + 1)}><RefreshCw size={15}/>{loading ? 'Refreshing…' : 'Refresh circles'}</button></div>
      {data.circles.map(circle => {
        const awaiting = circle.status === 'Awaiting confirmations';
        const expired = new Date(circle.expiresAt).getTime() <= now;
        return <article className={`directory-panel circle-card${awaiting ? ' is-pending' : ''}`} key={circle.circleId} aria-label={`${circle.status} swap circle`}>
          <div className="section-heading"><div><span className={`workflow-label ${circle.status === 'Completed' ? 'green' : awaiting ? 'gold' : 'gray'}`}><i/>{circle.status}</span>
            <h3>Your move <span>Group {circle.sourceGroup.groupNumber} <ArrowRight size={19}/> Group {circle.destinationGroup.groupNumber}</span></h3>
            <p>{circle.destinationGroup.name}</p></div>
            {awaiting && <span className="circle-expiry"><Clock3 size={16}/>{expired ? 'Confirmation window ended' : `Confirm by ${formatTime(circle.expiresAt)} Cairo time`}</span>}
          </div>
          <ol className="circle-movements" aria-label="Anonymous group movements">{circle.movements.map((move, index) => <li className={move.isYou ? 'is-you' : ''} key={index}>
            <span>{move.isYou ? 'You' : 'Another student'}</span><b>Group {move.fromGroup} <ArrowRight size={17}/> Group {move.toGroup}</b>
            <small>{move.accepted ? <><CheckCircle2 size={14}/>Accepted</> : circle.status === 'Awaiting confirmations' ? 'Awaiting acceptance' : 'Closed'}</small>
          </li>)}</ol>
          {awaiting && <div className="circle-confirmation"><label htmlFor={`circle-progress-${circle.circleId}`}>{circle.acceptedCount} of 3 accepted{circle.acceptedByYou ? ' · Your acceptance is saved' : ''}</label>
            <progress id={`circle-progress-${circle.circleId}`} max={3} value={circle.acceptedCount}/>
            <p>Each student receives the complete timetable shown in their proposal. Confirmation closes after ten minutes or at the term deadline, whichever comes first.</p></div>}
          {circle.closedReason && <p className="schedule-help">{circle.closedReason}</p>}
          <div className="circle-actions">
            <button className="subtle-button" aria-expanded={expanded === circle.circleId} onClick={() => setExpanded(value => value === circle.circleId ? '' : circle.circleId)}>
              {expanded === circle.circleId ? 'Hide destination timetable' : 'Review destination timetable'}</button>
            {awaiting && <><button className="btn-primary" disabled={Boolean(busy) || circle.acceptedByYou || expired} onClick={() => act('accept', circle.circleId)}>
              {busy === 'accept' ? 'Saving acceptance…' : circle.acceptedByYou ? 'Accepted by you' : 'Accept this circle'}</button>
              <button className="text-button" disabled={Boolean(busy)} onClick={() => act('decline', circle.circleId)}>{busy === 'decline' ? 'Leaving…' : circle.acceptedByYou ? 'Leave circle' : 'Decline circle'}</button></>}
          </div>
          {message && messageCircleId === circle.circleId && <p className="schedule-success circle-action-feedback" role="status"><CheckCircle2 size={17}/><span>{message}</span></p>}
          {expanded === circle.circleId && <section className="circle-preview" aria-label="Your destination timetable">
            <p className="schedule-help">Your complete proposed timetable. On smaller screens, scroll across the calendar to see the full week.</p>
            <WeeklyCalendar slots={circle.destinationSchedule.schedule}/></section>}
        </article>;
      })}
      {!data.circles.length && <p className="schedule-help">Your proposals and completed circles will appear here.</p>}
    </>}
  </section>;
}
