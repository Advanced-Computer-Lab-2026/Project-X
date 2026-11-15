import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Eye, History, LoaderCircle, RotateCcw, Send, TriangleAlert, X } from 'lucide-react';
import { getAdvisingSchedule, markScheduleReady, processAdvisingSchedule, reopenAdvisingSchedule } from './api.js';
import { dateLabel, timeLabel, workflowTone } from './format.js';

// FR80-82: mark the advising schedule Ready for Student Review, process it, or reopen it with a reason.
// Rendered at the end of the Draft schedule tab; `validation` is the FR79 result the tab already loaded.

const REASON_MAX = 500;
const stamp = (value) => `${dateLabel(value)} ${timeLabel(value)}`;

const ACTIONS = {
  ready: {
    title: 'Mark ready for student review?',
    text: 'The student will see this schedule read-only and may request slot changes. It can no longer be edited here unless it is processed and then reopened.',
    confirm: 'Mark ready', busy: 'Marking...', icon: <Eye size={17}/>,
    call: (studentId, termId) => markScheduleReady(studentId, termId),
    done: 'Schedule marked Ready for Student Review. The student can now see it.',
  },
  process: {
    title: 'Process this schedule?',
    text: 'Processing finalizes the schedule. The student can view and download it, but can no longer request slot changes.',
    confirm: 'Process schedule', busy: 'Processing...', icon: <Send size={17}/>,
    call: (studentId, termId) => processAdvisingSchedule(studentId, termId),
    done: 'Schedule processed. It is now final.',
  },
  reopen: {
    title: 'Reopen this schedule?',
    text: 'It goes back to Draft and is hidden from the student until it is completed, validated and marked ready again. Courses, slots and seats are kept.',
    confirm: 'Reopen schedule', busy: 'Reopening...', icon: <RotateCcw size={17}/>, warning: true, needsReason: true,
    call: (studentId, termId, reason) => reopenAdvisingSchedule(studentId, termId, reason),
    done: 'Schedule reopened as a Draft. The student can no longer see it.',
  },
};

// Same focus trap and Escape handling as the other dialogs of the advising pages.
function ConfirmDialog({ action, busy, error, onConfirm, onCancel }) {
  const ref = useRef(null);
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    const focusable = () => [...dialog.querySelectorAll('textarea, button:not([disabled])')];
    (dialog.querySelector('textarea') || focusable()[0])?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onCancel(); return; }
      const items = focusable();
      if (event.key !== 'Tab' || items.length === 0) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => { document.removeEventListener('keydown', handleKeyDown); if (previous?.isConnected) previous.focus(); };
  }, [onCancel]);

  const blocked = busy || (action.needsReason && (!trimmed || trimmed.length > REASON_MAX));
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="schedule-workflow-title" ref={ref} style={{ maxWidth: 480, width: '92%', minHeight: 0 }}>
        <button type="button" className="modal-close" onClick={onCancel} aria-label="Close" disabled={busy}><X size={15}/></button>
        <div className={`modal-icon${action.warning ? ' warning' : ''}`}>{action.icon}</div>
        <h2 id="schedule-workflow-title">{action.title}</h2>
        <p>{action.text}</p>
        {action.needsReason && (
          <>
            <label className="field-label" htmlFor="reopen-reason">Reason for reopening (required)</label>
            <textarea id="reopen-reason" className="date-input" rows={4} maxLength={REASON_MAX} value={reason} disabled={busy}
              onChange={(event) => setReason(event.target.value)} placeholder="For example: the student passed the makeup exam, so the retake is no longer needed."
              style={{ height: 'auto', padding: 9, resize: 'vertical', fontFamily: 'inherit' }}/>
            <span className="table-muted">{trimmed.length}/{REASON_MAX}</span>
          </>
        )}
        {error && <p className="api-error" role="alert"><b>{error.message}</b><span>{error.hint}</span></p>}
        <div className="modal-buttons">
          <button className="subtle-button" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className={action.warning ? 'danger-button' : 'btn-primary'} onClick={() => onConfirm(trimmed)} disabled={blocked}>
            {busy ? <LoaderCircle size={13}/> : <Check size={13}/>} {busy ? action.busy : action.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

function ScheduleWorkflow({ student, termId, draft, validation, onChanged }) {
  const [view, setView] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(''); // key of ACTIONS while its dialog is open
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [toast, setToast] = useState('');

  // Reload whenever the draft changes elsewhere on the page (courses, slots, saves).
  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    getAdvisingSchedule(student._id, termId, controller.signal)
      .then(setView)
      .catch((failure) => { if (failure.name !== 'AbortError') setLoadError(failure); });
    return () => controller.abort();
  }, [student._id, termId, draft?.updatedAt, draft?.status, attempt]);

  const status = view?.status || draft?.status;
  const history = view?.workflowHistory || [];
  const lastReopen = history.find((item) => item.action === 'Reopened');

  const run = async (reason) => {
    const action = ACTIONS[pending];
    setBusy(true); setActionError(null);
    try {
      setView(await action.call(student._id, termId, reason));
      setPending('');
      setToast(action.done);
      onChanged();
    } catch (failure) {
      setActionError(failure);
    } finally {
      setBusy(false);
    }
  };
  const open = (key) => { setActionError(null); setToast(''); setPending(key); };
  const close = () => { if (!busy) setPending(''); };

  let help, button, why = '';
  if (status === 'Draft') {
    const issues = validation?.issueCount ?? 0;
    if (!validation) why = 'Checking the draft...';
    else if (!(draft?.courses?.length)) why = 'Add courses and assign their slots first.';
    else if (issues) why = `Fix the ${issues} validation ${issues === 1 ? 'issue' : 'issues'} above first.`;
    help = lastReopen
      ? 'This schedule was reopened. Complete and validate it again, then mark it ready so the student can see it.'
      : 'When every course has its lecture, tutorial and lab slots and no validation issue remains, mark the schedule ready. The student then sees it read-only and may request slot changes.';
    button = <button className="btn-primary" disabled={Boolean(why)} onClick={() => open('ready')}><Eye size={13}/> Mark ready for student review</button>;
  } else if (status === 'Ready for Student Review') {
    help = 'The student can see this schedule and may request slot changes. Process it once every slot-change request, approval and payment choice is resolved.';
    button = <button className="btn-primary" onClick={() => open('process')}><Send size={13}/> Process schedule</button>;
  } else if (status === 'Processed') {
    help = `Processed${view?.processedAt ? ` on ${stamp(view.processedAt)}` : ''}. The student can view and download the final schedule. Reopen it to make changes.`;
    button = <button className="danger-button" onClick={() => open('reopen')}><RotateCcw size={13}/> Reopen schedule</button>;
  }

  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>Review and processing</h3>
          <p>{help || 'Loading the schedule status.'}</p>
        </div>
        {status && <span className={`workflow-label ${workflowTone(status)}`}><i/>{status}</span>}
      </div>

      {loadError ? (
        <p className="api-error" role="alert" style={{ margin: '0 15px 15px' }}>
          <b>{loadError.message}</b><span>{loadError.hint}</span>
          <button className="text-button" onClick={() => setAttempt((count) => count + 1)}>Try again</button>
        </p>
      ) : (
        <div className="heading-actions" style={{ padding: '0 15px 15px', justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          {button}
          {why && <span className="blocker-label"><TriangleAlert size={11}/> {why}</span>}
          {status === 'Draft' && !why && <span className="workflow-label green"><i/><CheckCircle2 size={11}/> Complete and valid</span>}
        </div>
      )}

      {lastReopen && status === 'Draft' && (
        <p className="schedule-help" style={{ padding: '0 15px 10px' }}>
          <span className="workflow-label gold"><i/>Reopened {stamp(lastReopen.at)} by {lastReopen.byName || 'staff'}: “{lastReopen.reason}”</span>
        </p>
      )}

      {history.length > 0 && (
        <div className="student-table-wrap">
          <table className="student-table">
            <thead><tr><th><History size={11}/> ACTION</th><th>SCHEDULE VERSION</th><th>BY</th><th>DATE</th><th>REASON</th></tr></thead>
            <tbody>
              {history.map((item, index) => (
                <tr key={`${item.at}-${index}`} style={{ cursor: 'default' }}>
                  <td><span className={`workflow-label ${item.action === 'Reopened' ? 'gold' : workflowTone(item.action)}`}><i/>{item.action}</span></td>
                  <td>{item.scheduleVersion ?? <span className="table-muted">Not recorded</span>}</td>
                  <td><b>{item.byName || '—'}</b><span className="blocker-label">{[item.byRole, item.byEmail].filter(Boolean).join(' · ')}</span></td>
                  <td><span className="date-label">{stamp(item.at)}</span></td>
                  <td style={{ whiteSpace: 'normal' }}>{item.reason || <span className="table-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pending && <ConfirmDialog action={ACTIONS[pending]} busy={busy} error={actionError} onConfirm={run} onCancel={close}/>}
      {toast && <div className="toast" role="status"><Check size={16}/><span>{toast}</span><button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={15}/></button></div>}
    </div>
  );
}

export default ScheduleWorkflow;
