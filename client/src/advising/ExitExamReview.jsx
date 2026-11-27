import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../api.js';
import './graduation-drafts.css';

export default function ExitExamReview({ student, initialRecordId = null }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(null);
  const [decision, setDecision] = useState('');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const dialog = useRef(null);
  const returnFocus = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    request(`/exit-exams?studentId=${encodeURIComponent(student._id)}`, { signal: controller.signal }).then(data => setRows(data.requests))
      .catch(failure => { if (failure.name !== 'AbortError') setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [student._id, attempt]);
  useEffect(() => {
    if (selected && !dialog.current.open) dialog.current.showModal();
    if (!selected && dialog.current.open) { dialog.current.close(); returnFocus.current?.focus(); }
  }, [selected]);
  const open = async (id, button) => {
    returnFocus.current = button; setBusy(true); setError(null); setMessage('');
    try { const data = await request(`/exit-exams/${encodeURIComponent(id)}`); setSelected(data); setDecision(''); setNote(''); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    if (initialRecordId) void open(initialRecordId, null);
  }, [initialRecordId]);
  const send = async event => {
    event.preventDefault();
    if (busy || !decision || !note.trim()) return;
    setBusy(true); setError(null);
    try {
      const data = await request(`/exit-exams/${encodeURIComponent(selected.request._id)}/decision`, { method: 'POST', body: { decision, responseNote: note } });
      setRows(current => current.map(item => item._id === data.request._id ? { ...item, ...data.request } : item));
      setMessage(`Exit-exam request ${data.request.status.toLowerCase()}.`); setSelected(null); setAttempt(value => value + 1);
    } catch (failure) {
      setError(failure);
      if (['PLAN_CHANGED', 'REQUEST_CHANGED', 'REQUEST_ALREADY_DECIDED', 'EXIT_EXAM_NOT_ELIGIBLE'].includes(failure.code)) {
        try {
          const refreshed = await request(`/exit-exams/${encodeURIComponent(selected.request._id)}`);
          setRows(current => current.map(item => item._id === refreshed.request._id ? { ...item, ...refreshed.request } : item));
          setSelected(refreshed); setDecision('');
        } catch { /* Keep the original decision error and retry guidance. */ }
      }
    }
    finally { setBusy(false); }
  };
  const close = () => { if (!busy) { setSelected(null); setError(null); } };
  return <section className="advisor-panel graduation-drafts" aria-busy={loading || busy}>
    <div className="advisor-panel-head"><h3>Exit-exam requests</h3></div>
    <div className="graduation-body">
      {message && <p className="graduation-success" role="status">{message}</p>}
      {busy && !selected && <p className="graduation-feedback" role="status">Opening request…</p>}
      {error && !selected && <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span><button className="text-button" type="button" onClick={() => setAttempt(value => value + 1)}>Reload requests</button></div>}
      {loading ? <p role="status">Loading exit-exam requests…</p> : !rows.length ? <p className="graduation-feedback">No exit-exam requests for this student.</p> : <div className="student-table-wrap exit-exam-review-table-wrap"><table className="student-table exit-exam-review-table"><colgroup><col className="exit-exam-course"/><col className="exit-exam-advisor"/><col className="exit-exam-status"/><col className="exit-exam-requested"/><col className="exit-exam-action"/></colgroup><thead><tr><th>Course</th><th>Advisor</th><th>Status</th><th>Requested</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{rows.map(item => <tr key={item._id}>
        <td><b>{item.courseCode}</b><small className="graduation-course-name">{item.courseName}</small></td><td>{item.requestedBy?.fullName || 'Advisor'}</td><td>{item.status === 'Pending' ? 'Pending review' : item.status}</td><td>{new Date(item.createdAt).toLocaleDateString()}</td><td><button type="button" className="subtle-button" disabled={busy} onClick={event => open(item._id, event.currentTarget)}>{item.status === 'Pending' ? 'Review request' : 'View decision'}</button></td>
      </tr>)}</tbody></table></div>}
    </div>
    {createPortal(<dialog ref={dialog} className="modal graduation-delete-dialog graduation-exit-review-dialog" aria-labelledby="exit-review-title" onCancel={event => { event.preventDefault(); close(); }}>
      <h2 id="exit-review-title">{selected?.request.status === 'Pending' ? 'Review exit-exam request' : 'Exit-exam decision'}</h2>
      {selected && <>
        <p>{student.fullName} · {student.studentId}</p><p><b>{selected.request.courseCode}</b> · {selected.request.courseName}<br/>{selected.request.academicYear}</p>
        <div className="graduation-exit-record"><b>Advisor’s reason</b><p>{selected.request.reason}</p></div>
        {error && <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span></div>}
        {selected.request.status === 'Pending' ? <form onSubmit={send}>
          <p className="graduation-feedback" role="status">{selected.eligibility?.message}</p>
          <div className="graduation-field"><label htmlFor="exit-review-decision">Decision</label><select id="exit-review-decision" autoFocus required disabled={busy} value={decision} onChange={event => setDecision(event.target.value)}><option value="">Choose a decision</option><option value="Approved" disabled={!selected.eligibility?.eligible}>Approve exit exam</option><option value="Rejected">Reject request</option></select></div>
          <div className="graduation-exit-reason"><label htmlFor="exit-review-note">Response note</label><textarea id="exit-review-note" required maxLength={2000} rows={4} disabled={busy} value={note} onChange={event => setNote(event.target.value)}/></div>
          <div className="graduation-delete-actions"><button type="button" className="subtle-button" disabled={busy} onClick={close}>Cancel</button><button type="submit" className="btn-primary" disabled={busy || !decision || !note.trim() || (decision === 'Approved' && !selected.eligibility?.eligible)}>{busy ? 'Saving…' : 'Save decision'}</button></div>
        </form> : <>
          <div className="graduation-exit-record"><b>{selected.request.status}</b><p>{selected.request.responseNote || 'No response note was recorded.'}</p>{selected.request.decidedAt && <p>{new Date(selected.request.decidedAt).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>}</div>
          <div className="graduation-delete-actions"><button type="button" className="subtle-button" autoFocus onClick={close}>Close</button></div>
        </>}
      </>}
    </dialog>, document.body)}
  </section>;
}
