import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../api.js';

export default function ExitExamRequest({ studentId, academicYear, planId, planUpdatedAt, planReady }) {
  const [expanded, setExpanded] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [show, setShow] = useState(false);
  const [reason, setReason] = useState('');
  const dialog = useRef(null);
  const trigger = useRef(null);
  const path = `/graduation-plans/${encodeURIComponent(studentId)}/exit-exams`;
  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    setLoading(true); setError(null); setData(null);
    request(`${path}${planId ? `?planId=${encodeURIComponent(planId)}` : ''}`, { signal: controller.signal }).then(setData)
      .catch(failure => { if (failure.name !== 'AbortError') setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [expanded, path, attempt, planId, planUpdatedAt, planReady]);
  useEffect(() => {
    if (show && !dialog.current.open) dialog.current.showModal();
    if (!show && dialog.current.open) { dialog.current.close(); trigger.current?.focus(); }
  }, [show]);
  const send = async event => {
    event.preventDefault();
    if (sending || !reason.trim() || !planReady || !data?.eligibility.eligible) return;
    setSending(true); setError(null);
    try {
      const result = await request(path, { method: 'POST', body: { courseCode: data.eligibility.course.courseCode, academicYear, reason, planId } });
      setData(current => ({ ...current, request: result.request })); setReason(''); setShow(false);
    } catch (failure) { setError(failure); }
    finally { setSending(false); }
  };
  const activeRequest = data?.request && ['Pending', 'Approved'].includes(data.request.status);
  return <details className="graduation-exit-exam" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>Exit exam</summary>
    {loading ? <p className="graduation-feedback" role="status">Checking exit-exam eligibility…</p> : <>
      {error && !show && <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span><button className="text-button" type="button" onClick={() => setAttempt(value => value + 1)}>Reload details</button></div>}
      {data?.request?.status === 'Rejected' && <div className="graduation-exit-record"><b>{data.request.courseCode} · Rejected</b><p>{data.request.responseNote}</p></div>}
      {activeRequest ? <div className="graduation-exit-record" role="status"><b>{data.request.courseCode} · {data.request.status === 'Pending' ? 'Awaiting Coordinator decision' : 'Approved'}</b><p>{data.request.reason}</p>{data.request.responseNote && <p><b>Coordinator response:</b> {data.request.responseNote}</p>}</div>
        : !planReady ? <p className="graduation-feedback">Open a saved draft and save any changes before checking exit-exam eligibility.</p>
        : data?.eligibility.eligible ? <div className="graduation-exit-row"><div><b>{data.eligibility.course.courseCode}</b><p>{data.eligibility.message}</p></div><button ref={trigger} type="button" className="subtle-button" disabled={Boolean(error)} onClick={() => { setError(null); setShow(true); }}>Request exit exam</button></div>
        : data && <p className="graduation-feedback" role="status">{data.eligibility.message}</p>}
      {planReady && data?.eligibility.termChecks && !activeRequest && <details className="graduation-exit-checks"><summary>Placement checks</summary><ul>{data.eligibility.termChecks.map(check => <li key={check.term}><b>{check.term}</b>: {check.valid ? 'Valid placement available.' : check.reasons.join(' ')}</li>)}</ul></details>}
      {planReady && data?.eligibility.suggestedAssignments && !activeRequest && <details className="graduation-exit-checks"><summary>Example valid course placements</summary><p>Review these placements and edit your draft to use them. Your saved plan has not been changed.</p><div className="student-table-wrap"><table className="student-table"><thead><tr><th>Course</th><th>Term</th></tr></thead><tbody>{data.eligibility.suggestedAssignments.map(item => <tr key={item.courseCode}><td>{item.courseCode}</td><td>{item.term}</td></tr>)}</tbody></table></div></details>}
    </>}
    {createPortal(<dialog ref={dialog} className="modal graduation-delete-dialog graduation-exit-dialog" aria-labelledby="exit-exam-title" aria-describedby="exit-exam-description" onCancel={event => { event.preventDefault(); if (!sending) { setShow(false); setError(null); } }}>
      <h2 id="exit-exam-title">Request exit exam</h2>
      <p id="exit-exam-description">Explain why this failed course cannot be scheduled in Winter, Spring or Summer of {academicYear}.</p>
      <form onSubmit={send}>
        <p><b>{data?.eligibility.course?.courseCode}</b> · {data?.eligibility.course?.courseName}</p>
        <div className="graduation-exit-reason"><label htmlFor="exit-exam-reason">Reason</label><textarea id="exit-exam-reason" autoFocus required maxLength={2000} rows={5} disabled={sending} value={reason} onChange={event => setReason(event.target.value)}/></div>
        {error && <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span></div>}
        <div className="graduation-delete-actions"><button type="button" className="subtle-button" disabled={sending} onClick={() => { setShow(false); setError(null); }}>Cancel</button><button type="submit" className="btn-primary" disabled={sending || !reason.trim() || !planReady || !data?.eligibility.eligible}>{sending ? 'Sending…' : 'Send request'}</button></div>
      </form>
    </dialog>, document.body)}
  </details>;
}
