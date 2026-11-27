import React, { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, Download, RefreshCw, ShieldCheck } from 'lucide-react';
import { request } from '../api.js';
import './calendar-sync.css';

const dateLabel = value => new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const aborted = () => new DOMException('Calendar action cancelled.', 'AbortError');
const authorizationOrigin = () => new URL(import.meta.env?.VITE_API_URL || 'http://localhost:4000/api', window.location.href).origin;
export default function CalendarSyncCard({ termId, scheduleStatus }) {
  const [statusData, setStatusData] = useState(null), [loading, setLoading] = useState(true), [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(''), [error, setError] = useState(null), [message, setMessage] = useState('');
  const [events, setEvents] = useState([]), [showEvents, setShowEvents] = useState(false);
  const [dialogType, setDialogType] = useState(''), [email, setEmail] = useState('');
  const generation = useRef(0), operation = useRef(null), locked = useRef(false), popup = useRef(null);
  const dialog = useRef(null), returnFocus = useRef(null), mainAction = useRef(null), heading = useRef(null);
  const eventListId = useId(), emailId = useId(), dialogTitleId = useId(), dialogDescriptionId = useId();
  const statusPath = `/calendar/status${termId ? `?termId=${encodeURIComponent(termId)}` : ''}`;
  useEffect(() => {
    const current = ++generation.current, controller = new AbortController();
    operation.current?.abort(); popup.current?.close(); popup.current = null; locked.current = false;
    setLoading(true); setBusy(''); setError(null); setMessage(''); setEvents([]); setShowEvents(false); setStatusData(null); setDialogType('');
    request(statusPath, { signal: controller.signal }).then(data => { if (current === generation.current) setStatusData(data); })
      .catch(failure => { if (failure.name !== 'AbortError' && current === generation.current) setError({ message: failure.message, hint: failure.hint, action: 'status' }); })
      .finally(() => { if (!controller.signal.aborted && current === generation.current) setLoading(false); });
    return () => { generation.current++; controller.abort(); operation.current?.abort(); popup.current?.close(); popup.current = null; };
  }, [statusPath, reload]);
  useEffect(() => {
    const element = dialog.current;
    if (dialogType && !element.open) element.showModal();
    if (!dialogType && element.open) {
      element.close();
      (returnFocus.current?.isConnected ? returnFocus.current : mainAction.current || heading.current)?.focus();
    }
  }, [dialogType]);
  async function runAction(action, work) {
    if (locked.current || loading) return;
    locked.current = true;
    const current = generation.current, controller = new AbortController(); operation.current = controller;
    setBusy(action); setError(null); setMessage('');
    try {
      const result = await work(controller.signal);
      if (controller.signal.aborted || generation.current !== current) return;
      if (result.status) setStatusData(result.status);
      if (result.events) { setEvents(result.events); setShowEvents(false); }
      if (result.message) setMessage(result.message);
      if (result.closeDialog) setDialogType('');
    } catch (failure) {
      if (failure.name !== 'AbortError' && generation.current === current) setError({ message: failure.message || 'The calendar action could not be completed.', hint: failure.hint || 'Try again. If the problem continues, contact your Advisor.', action });
    } finally {
      if (generation.current === current) { locked.current = false; setBusy(''); operation.current = null; }
    }
  }
  function waitForAuthorization(windowRef, attempt, signal) {
    return new Promise((resolve, reject) => {
      let finished = false, polling = false;
      const finish = (failure, data) => {
        if (finished) return; finished = true; clearInterval(interval); clearTimeout(timeout);
        window.removeEventListener('message', onMessage); signal.removeEventListener('abort', onAbort);
        windowRef.close(); if (popup.current === windowRef) popup.current = null;
        if (failure) reject(failure); else resolve(data);
      };
      const onAbort = () => finish(aborted());
      const verify = async () => {
        if (polling || finished) return; polling = true;
        try {
          const data = await request(statusPath, { signal });
          if (data.connected && data.authorizationId === attempt) return finish(null, data);
          if (windowRef.closed) finish(Object.assign(new Error('Google Calendar connection was not completed.'), { hint: 'Choose Connect Google Calendar to try again.' }));
        } catch (failure) { if (failure.name === 'AbortError') finish(failure); else if (windowRef.closed) finish(failure); }
        finally { polling = false; }
      };
      const onMessage = event => {
        if (event.origin !== authorizationOrigin() || event.source !== windowRef || event.data?.type !== 'projectx-calendar-auth') return;
        if (!event.data.success) finish(Object.assign(new Error(event.data.error?.message || 'Google authorization was not completed.'), { hint: event.data.error?.hint }));
        else verify();
      };
      const interval = setInterval(verify, 2000), timeout = setTimeout(() => finish(Object.assign(new Error('The Google connection window expired.'), { hint: 'Choose Connect Google Calendar to start again.' })), 600000);
      window.addEventListener('message', onMessage); signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
  }
  function connect(event) {
    if (locked.current || loading) return;
    returnFocus.current = event?.currentTarget || mainAction.current;
    if (statusData?.mode === 'simulation') { setError(null); setEmail(''); setDialogType('simulation'); return; }
    const windowRef = window.open('about:blank', 'projectx-calendar-authorization', 'width=600,height=720');
    if (!windowRef) { setError({ message: 'The Google connection window was blocked.', hint: 'Allow pop-ups for this site, then choose Connect Google Calendar again.', action: 'connect' }); return; }
    popup.current = windowRef;
    runAction('connect', async signal => {
      try {
        const info = await request('/calendar/auth-url', { signal });
        const url = new URL(info.authUrl);
        if (url.origin !== 'https://accounts.google.com' || !info.attempt) throw new Error('Google authorization is not available.');
        windowRef.location.href = url.href;
        const status = await waitForAuthorization(windowRef, info.attempt, signal);
        return { status, message: 'Google Calendar connected.' };
      } catch (failure) { windowRef.close(); if (popup.current === windowRef) popup.current = null; throw failure; }
    });
  }
  function simulate(event) {
    event.preventDefault();
    if (!email.trim()) return;
    runAction('connect', async signal => {
      await request('/calendar/connect', { method: 'POST', body: { provider: 'google', mode: 'simulation', email: email.trim() }, signal });
      const status = await request(statusPath, { signal });
      return { status, closeDialog: true, message: 'Demo calendar connected. No Google account was contacted.' };
    });
  }
  function disconnect() {
    runAction('disconnect', async signal => {
      await request('/calendar/disconnect', { method: 'POST', signal });
      const status = await request(statusPath, { signal });
      return { status, events: [], closeDialog: true, message: 'Calendar disconnected. Existing calendar events were not deleted.' };
    });
  }
  function sync() {
    if (scheduleStatus !== 'Processed' || !termId) return;
    runAction('sync', async signal => {
      const result = await request('/calendar/sync', { method: 'POST', body: { termId }, signal });
      const status = await request(statusPath, { signal });
      return { status, events: result.events || [], message: result.mode === 'simulation' ? `Simulation complete for ${result.syncedCount} ${result.syncedCount === 1 ? 'class' : 'classes'}. No Google Calendar events were created.` : result.message };
    });
  }
  function download() {
    if (scheduleStatus !== 'Processed' || !termId) return;
    runAction('export', async signal => {
      const blob = await request(`/calendar/export-ics?termId=${encodeURIComponent(termId)}`, { responseType: 'blob', signal });
      if (signal.aborted) throw aborted();
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `University-Schedule-${termId}.ics`; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { message: 'Calendar file downloaded.' };
    });
  }
  function retry(event) {
    if (error?.action === 'sync') sync();
    else if (error?.action === 'export') download();
    else if (error?.action === 'connect') connect(event);
    else if (error?.action === 'disconnect') { returnFocus.current = event.currentTarget; setDialogType('disconnect'); }
    else setReload(value => value + 1);
  }
  const inactive = loading || Boolean(busy), isProcessed = scheduleStatus === 'Processed' && Boolean(termId), demo = statusData?.mode === 'simulation';
  const errorContent = error && <div className="calendar-feedback form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span>{!dialogType && <button type="button" className="text-button" disabled={inactive} onClick={retry}>Try again</button>}</div>;
  return <section className="directory-panel schedule-block calendar-sync-card print-hide" aria-label="Calendar synchronization" aria-busy={inactive}>
    <div className="section-heading calendar-card-heading"><h3 ref={heading} tabIndex={-1}><CalendarDays size={20}/>Calendar synchronization</h3><span className={`workflow-label ${statusData?.connected ? 'green' : 'gray'}`}><ShieldCheck size={14}/>{loading ? 'Checking connection' : demo ? statusData?.connected ? 'Demo connected' : 'Demo mode' : statusData?.connected ? 'Connected' : 'Not connected'}</span></div>
    <p className="schedule-help">Add your processed classes to Google Calendar, or download a calendar file. Class times use Cairo time.</p>
    {demo && <p className="calendar-demo-note" role="status">Demo mode: connections and syncs are simulated. No Google Calendar events are created.</p>}
    {!loading && statusData && !statusData.configured && !statusData.connected && <p className="schedule-help">Google Calendar connection is not available yet. You can download a calendar file, or ask the Administrator to enable the connection.</p>}
    {!isProcessed && <p className="schedule-help">Your schedule must be processed before you can sync or download it.</p>}
    {statusData?.connectedEmail && <p className="calendar-account">{statusData.connectedEmail}</p>}
    {statusData?.lastSyncedAt && <p className="schedule-help">{demo ? 'Last simulated sync' : 'Last successful sync'}: {dateLabel(statusData.lastSyncedAt)} (Cairo time)</p>}
    {statusData?.syncStatus === 'failed' && !error && <p className="calendar-feedback" role="status">The last sync did not finish. Choose {demo ? 'Simulate sync' : 'Sync to Google Calendar'} to retry.</p>}
    {busy && <p className="calendar-feedback" role="status">{busy === 'connect' ? demo ? 'Connecting demo calendar…' : 'Waiting for Google authorization…' : busy === 'disconnect' ? 'Disconnecting calendar…' : busy === 'export' ? 'Preparing calendar file…' : demo ? 'Simulating sync…' : 'Synchronizing classes…'}</p>}
    {message && <p className="calendar-feedback calendar-success" role="status">{message}</p>}
    {!dialogType && errorContent}
    <div className="calendar-sync-actions">
      {!statusData?.connected ? <button ref={mainAction} type="button" className="btn-primary" disabled={inactive || !statusData?.configured} onClick={connect}>{demo ? 'Connect demo calendar' : 'Connect Google Calendar'}</button>
        : <><button ref={mainAction} type="button" className="btn-primary" disabled={inactive || !isProcessed} onClick={sync}><RefreshCw size={14}/>{demo ? 'Simulate sync' : 'Sync to Google Calendar'}</button><button type="button" className="subtle-button" disabled={inactive} onClick={event => { returnFocus.current = event.currentTarget; setError(null); setDialogType('disconnect'); }}>Disconnect</button></>}
      <button type="button" className="subtle-button" disabled={inactive || !isProcessed} onClick={download}><Download size={14}/>Download calendar file</button>
      {busy === 'connect' && !demo && <button type="button" className="subtle-button" onClick={() => operation.current?.abort()}>Cancel connection</button>}
      {!inactive && <button type="button" className="text-button" onClick={() => setReload(value => value + 1)}>Refresh connection</button>}
      {events.length > 0 && <button type="button" className="subtle-button" aria-expanded={showEvents} aria-controls={eventListId} onClick={() => setShowEvents(value => !value)}>{showEvents ? 'Hide classes' : `View ${events.length} ${events.length === 1 ? 'class' : 'classes'}`}<ChevronDown size={14}/></button>}
    </div>
    {showEvents && events.length > 0 && <div id={eventListId} className="student-table-wrap calendar-event-list"><table className="student-table schedule-table"><thead><tr><th>Class</th><th>Day</th><th>Time</th><th>Room</th><th>Instructor</th></tr></thead><tbody>{events.map((event, index) => <tr key={index}><td>{event.summary}</td><td>{event.day}</td><td>{event.time}</td><td>{event.location}</td><td>{event.instructor}</td></tr>)}</tbody></table></div>}
    <dialog ref={dialog} className="modal calendar-action-dialog" aria-labelledby={dialogTitleId} aria-describedby={dialogDescriptionId} onCancel={event => { event.preventDefault(); if (!busy) { setDialogType(''); setError(null); } }}>
      {dialogType && <><h2 id={dialogTitleId}>{dialogType === 'simulation' ? 'Connect demo calendar' : 'Disconnect calendar?'}</h2>
      <p id={dialogDescriptionId}>{dialogType === 'simulation' ? 'Use a test email address. No Google account will be contacted.' : 'This disconnects your account. Existing Google Calendar events will remain.'}</p>
      {dialogType === 'simulation' ? <form onSubmit={simulate}><label className="calendar-email-field" htmlFor={emailId}>Test email<input id={emailId} autoFocus required type="email" maxLength={254} disabled={Boolean(busy)} value={email} onChange={event => setEmail(event.target.value)}/></label>{errorContent}<div className="calendar-dialog-actions"><button type="button" className="subtle-button" disabled={Boolean(busy)} onClick={() => { setDialogType(''); setError(null); }}>Cancel</button><button className="btn-primary" type="submit" disabled={Boolean(busy) || !email.trim()}>Connect demo calendar</button></div></form>
        : <>{errorContent}<div className="calendar-dialog-actions"><button type="button" className="subtle-button" autoFocus disabled={Boolean(busy)} onClick={() => { setDialogType(''); setError(null); }}>Cancel</button><button type="button" className="danger-button" disabled={Boolean(busy)} onClick={disconnect}>Disconnect</button></div></>}</>}
    </dialog>
  </section>;
}
