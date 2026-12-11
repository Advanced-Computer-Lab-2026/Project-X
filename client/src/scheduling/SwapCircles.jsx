import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock3, RefreshCw, Users } from 'lucide-react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';

const failureText = error => `${error.message} ${error.hint || ''}`.trim();
const formatTime = value => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(value));

export default function SwapCircles({ termId, onChanged, onCreateRequest }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [message, setMessage] = useState('');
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
  // Refresh decisions from the other two sessions, and resolve expiry on the server.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => { setNow(Date.now()); setAttempt(value => value + 1); }, 15000);
    return () => clearInterval(timer);
  }, [pending?.circleId]);

  const act = async (kind, circleId) => {
    setBusy(kind); setError(''); setMessage('');
    try {
      if (kind === 'enable') {
        await request(`/scheduling/my/swap-requests/${data.openRequest.requestId}/circles`, { method: 'PATCH', body: { circleOptIn: true } });
        if (active.current) setMessage('Your request can now match with two other students. Choose Find a swap circle.');
      } else {
        const result = await request(kind === 'find' ? '/scheduling/my/swap-circles/find' : `/scheduling/my/swap-circles/${circleId}/respond`, {
          method: 'POST', body: kind === 'find' ? { termId } : { decision: kind },
        });
        if (!active.current) return;
        if (kind === 'find') setMessage(result.circle ? 'Your circle is ready. Review the destination timetable before accepting.'
          : 'No complete circle yet. Your request stays open. Try again when more students have joined.');
        else if (result.circle.status === 'Completed') {
          setMessage('All three students accepted. Your new timetable is ready in My schedule.');
          onChanged('complete');
        } else if (result.circle.status === 'Awaiting confirmations') setMessage('Your acceptance is saved. Waiting for the other students.');
        else setMessage(result.circle.closedReason || `This circle is ${result.circle.status.toLowerCase()}.`);
      }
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
      <div className="circle-steps"><span>Submit your desired groups</span><ArrowRight size={16}/><span>Review a matching circle</span><ArrowRight size={16}/><span>All three accept and move</span></div>
    </div>

    {error && <p className="api-error" role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {message && <p className="schedule-success" role="status"><CheckCircle2 size={16}/>{message}</p>}
    {!data && loading && <p role="status">Checking your swap circles…</p>}
    {data && <>
      {!pending && <div className="directory-panel circle-start">
        {!data.openRequest ? <><h3>Start with a swap request</h3><p>Choose the groups you would like to join and enable three-student circles when you submit.</p>
          <button className="btn-primary" onClick={onCreateRequest}>Choose destination groups <ArrowRight size={16}/></button></>
          : !data.openRequest.circleOptIn ? <><h3>Use your existing request</h3><p>Include your open request in three-student matching. You will review and confirm any proposed move.</p>
            <button className="btn-primary" disabled={Boolean(busy)} onClick={() => act('enable')}>{busy === 'enable' ? 'Enabling…' : 'Enable swap circles'}</button></>
            : <><h3>Ready to find your circle</h3><p>We match your desired groups with other opted-in students in this term who take the same subjects.</p>
              <button className="btn-primary" disabled={Boolean(busy)} onClick={() => act('find')}><Users size={17}/>{busy === 'find' ? 'Finding a match…' : 'Find a swap circle'}</button></>}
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
          {expanded === circle.circleId && <section className="circle-preview" aria-label="Your destination timetable">
            <p className="schedule-help">Your complete proposed timetable. On smaller screens, scroll across the calendar to see the full week.</p>
            <WeeklyCalendar slots={circle.destinationSchedule.schedule}/></section>}
        </article>;
      })}
      {!data.circles.length && <p className="schedule-help">Your proposals and completed circles will appear here.</p>}
    </>}
  </section>;
}
