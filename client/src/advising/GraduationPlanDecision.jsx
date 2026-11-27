import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../api.js';

export default function GraduationPlanDecision({ plan, decision, onClose, onSaved, onReload }) {
  const dialog = useRef(null);
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const accept = decision === 'Accepted';
  useEffect(() => { const element = dialog.current; element.showModal(); return () => element.close(); }, []);
  const save = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await request(`/graduation-plans/submitted/${encodeURIComponent(plan._id)}/decision`, { method: 'POST', body: { decision, note: note.trim(), submissionVersion: plan.submissionVersion } });
      onSaved(decision);
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  return createPortal(<dialog ref={dialog} className="modal graduation-delete-dialog" aria-labelledby="graduation-decision-title" aria-describedby="graduation-decision-description" aria-busy={busy} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={save}>
      <h2 id="graduation-decision-title">{accept ? 'Accept' : 'Reject'} graduation plan?</h2>
      <p id="graduation-decision-description">{accept ? 'Acceptance confirms completion of the remaining graduation requirements within one year. The server will check the current academic data before saving.' : 'Rejection returns this plan to its creating Advisor as a private draft. Explain what needs to be corrected before resubmission.'}</p>
      <p>{plan.student?.fullName || 'Student'} · {plan.student?.studentId || 'ID unavailable'} · {plan.academicYear}</p>
      <label className="graduation-exit-reason">Response note ({accept ? 'optional' : 'required'})<textarea autoFocus required={!accept} maxLength={2000} rows={5} disabled={busy} value={note} onChange={event => setNote(event.target.value)} placeholder={accept ? 'Add an acceptance note if needed.' : 'Explain the changes the Advisor needs to make.'}/></label>
      <p className="graduation-feedback">{note.length}/2,000 characters</p>
      {error && <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span>{['PLAN_CHANGED', 'PLAN_NOT_FOUND'].includes(error.code) && <button type="button" className="text-button" disabled={busy} onClick={onReload}>Reload submitted plans</button>}</div>}
      <div className="graduation-delete-actions"><button type="button" className="subtle-button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={accept ? 'btn-primary' : 'danger-button'} disabled={busy || (!accept && !note.trim())}>{busy ? 'Saving decision...' : accept ? 'Accept plan' : 'Reject plan'}</button></div>
    </form>
  </dialog>, document.body);
}
