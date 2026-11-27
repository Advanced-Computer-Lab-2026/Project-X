import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Clock3, History, LoaderCircle, X } from 'lucide-react';
import { getExtraHoursHistoryStaff, getMyExtraHoursHistory } from './api.js';
import './extraHoursRequests.css';
import './extra-hours-student-pages.css';

// Shared helpers for the Req 90-95 screens.
export const fullDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(date) : '—';
};
export const fullDateTime = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? `${fullDate(value)}, ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(date)}`
    : '—';
};
export const money = (amount, currency = 'EGP') => (typeof amount === 'number' ? `${currency} ${amount.toLocaleString()}` : '—');

const statusTone = (status) => (status === 'Paid' ? 'green' : ['Refunded', 'Cancelled', 'Failed', 'Withdrawn'].includes(status) ? 'gray' : 'gold');

// Status pill; the status is always written out so it is not conveyed by colour alone.
export function DisplayStatusPill({ status }) {
  if (!status) return null;
  return <span className={`workflow-label ${statusTone(status)}`}><i />{status}</span>;
}

export function ApiErrorPanel({ error, onRetry, title }) {
  if (!error) return null;
  return (
    <div className="api-error" role="alert">
      <b>{title || error.message}</b>
      <span>{title ? `${error.message} ` : ''}{error.hint}</span>
      {onRetry && <button type="button" className="text-button" onClick={onRetry}>Retry</button>}
    </div>
  );
}

// Req 95: current status, Coordinator decision, status events and payment attempts for one request.
// `staff` switches to the staff endpoint; `collapsible` loads the history only after the user opens it.
export function ExtraHoursHistory({ requestId, staff = false, collapsible = false }) {
  const [open, setOpen] = useState(!collapsible);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const load = useCallback((signal) => {
    setLoading(true);
    setError(null);
    return (staff ? getExtraHoursHistoryStaff : getMyExtraHoursHistory)(requestId, signal)
      .then((res) => setData(res))
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); })
      .finally(() => setLoading(false));
  }, [requestId, staff]);

  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    setData(null);
    load(controller.signal);
    return () => controller.abort();
  }, [open, load, attempt]);

  const decision = data?.decision;
  const body = (
    <div className="eh-history">
      {loading && !data && <div className="empty-state" role="status"><LoaderCircle size={20} /><b>Loading history…</b></div>}
      {error && <ApiErrorPanel error={error} title={error.status === 403 ? 'You cannot view this history' : 'Could not load the history'} onRetry={() => setAttempt((n) => n + 1)} />}
      {data && (
        <>
          <div className="eh-history-summary">
            <div><small>CURRENT STATUS</small><DisplayStatusPill status={data.displayStatus} />{!data.displayStatus && <span className="table-muted">Not yet open for settlement</span>}</div>
            <div>
              <small>COORDINATOR DECISION</small>
              <span className={`extra-hours-badge badge-${String(decision?.value || 'pending').toLowerCase()}`}>{data.displayStatus === 'Withdrawn' ? 'Not reviewed — request withdrawn' : decision?.value || 'Pending'}</span>
              {decision?.decidedAt && <span className="table-muted"> {fullDateTime(decision.decidedAt)}{decision.coordinator?.fullName ? ` · ${decision.coordinator.fullName}` : ''}</span>}
              {decision?.note && <p className="eh-note">“{decision.note}”</p>}
            </div>
          </div>

          <div className="drawer-section-title" style={{ marginTop: 14 }}>STATUS EVENTS</div>
          {data.events?.length ? (
            <div className="timeline">
              {data.events.map((event, index) => (
                <div className="timeline-item" key={`${event.at}-${index}`}>
                  <span className={`timeline-dot ${index === data.events.length - 1 ? 'current' : ''}`} />
                  <span>
                    <b>{event.status}</b> · {fullDateTime(event.at)}
                    {event.actor?.name && <span className="table-muted"> · {event.actor.name}{event.actor.role ? ` (${event.actor.role.replaceAll('_', ' ').toLowerCase()})` : ''}</span>}
                    {event.note && <span className="eh-note"> — {event.note}</span>}
                  </span>
                </div>
              ))}
            </div>
          ) : <p className="table-muted">No status events recorded yet.</p>}

          <div className="drawer-section-title" style={{ marginTop: 14 }}>PAYMENT ATTEMPTS</div>
          {data.settlements?.length ? (
            <div className="student-table-wrap">
              <DataTable className="student-table">
                <thead><tr><th>ATTEMPT</th><th>METHOD</th><th>STATUS</th><th>REFERENCE</th><th>AMOUNT</th><th>DATE</th><th>DETAILS</th></tr></thead>
                <tbody>
                  {data.settlements.map((item) => (
                    <tr key={`${item.attempt}-${item.createdAt}`} style={{ cursor: 'default' }}>
                      <td>#{item.attempt}</td>
                      <td>{item.method}</td>
                      <td><DisplayStatusPill status={item.status} /></td>
                      <td><span className="date-label">{item.reference || '—'}</span></td>
                      <td>{money(item.amount)}</td>
                      <td>{fullDateTime(item.paidAt || item.confirmedAt || item.createdAt)}</td>
                      <td>
                        {item.failureReason ? <span className="eh-fail">{String(item.failureReason).slice(0, 300)}</span> : null}
                        {item.installmentLabel ? <span>{item.installmentLabel} · due {fullDate(item.installmentDeadline)}</span> : null}
                        {!item.failureReason && !item.installmentLabel && <span className="table-muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          ) : <p className="table-muted">No payment attempts yet.</p>}
        </>
      )}
    </div>
  );

  if (!collapsible) return body;
  return (
    <div className="eh-history-collapsible">
      <button type="button" className="subtle-button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <History size={14} /> {open ? 'Hide settlement history' : 'Show settlement history'} <ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : undefined }} />
      </button>
      {open && body}
    </div>
  );
}

// Dialog wrapper used from the student's request card.
export function ExtraHoursHistoryModal({ requestId, onClose }) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <WorkspacePage title="Request history" pageClassName="extra-hours-student-page extra-hours-history-page" onBack={onClose}>
      <div className="extra-hours-modal" role="region"  aria-labelledby="eh-history-title" onClick={(e) => e.stopPropagation()}>
        <div className="extra-hours-modal-head">
          <div>
            <div className="eyebrow">EXTRA CREDIT HOURS · REQ 95</div>
            <h3 id="eh-history-title"><Clock3 size={16} /> Request history</h3>
          </div>
          <button type="button" className="extra-hours-modal-close" onClick={onClose} aria-label="Close history"><X size={17} /></button>
        </div>
        <div className="extra-hours-modal-body"><ExtraHoursHistory requestId={requestId} /></div>
        <div className="extra-hours-modal-footer"><button type="button" className="subtle-button" onClick={onClose}>Close</button></div>
      </div>
    </WorkspacePage>
  );
}


export default ExtraHoursHistory;
