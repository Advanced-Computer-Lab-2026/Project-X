import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Check, CheckCircle2, ClipboardList, LoaderCircle, Lock, Plus, Save, ShieldAlert, Trash2, TriangleAlert, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import { getAcademicTerms } from '../api.js';
import { defaultTermId } from '../scheduling/ProcessedSchedule.jsx';
import ScheduleSlots from './ScheduleSlots.jsx';
import ScheduleWorkflow from './ScheduleWorkflow.jsx';
import { MandatoryCourseRemovalModal } from './AdvisingRequests.jsx';
import BachelorProjectPanel from './BachelorProjectPanel.jsx';
import {
  addDraftCourse, addMandatoryCourses, createDraft, createCourseOfferingRequest, getAdvisingRequestsStaff, getAdvisingSummary,
  getDraft, getDraftValidation, getEligibleCourses, getMyCourseOfferingRequests, removeDraftCourse, saveDraft,
} from './api.js';
import { dateLabel, timeLabel } from './format.js';
import './extraHoursRequests.css';
import './DraftScheduleBuilder.css';

// Reqs 62, 63, 70-74, 79: plan the courses of an advising student's draft schedule.
// Slots of the planned courses (Reqs 75-78) are handled by <ScheduleSlots/>, rendered once a draft exists.

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

const isEditable = (draft) => String(draft?.status || '').toLowerCase() === 'draft';
const stamp = (value) => `${dateLabel(value)} ${timeLabel(value)}`;

function ErrorBanner({ error, onRetry, onDismiss }) {
  return (
    <p className="api-error" role="alert">
      <b>{error.message}</b><span>{error.hint}</span>
      {onRetry && <button className="text-button" onClick={onRetry}>Retry</button>}
      {onDismiss && <button className="text-button" onClick={onDismiss}>Dismiss</button>}
    </p>
  );
}

// Confirmation dialog with the same focus trap and Escape handling as the dialogs in App.jsx.
function RemoveDialog({ course, busy, onConfirm, onCancel }) {
  const ref = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    const focusable = [...dialog.querySelectorAll('button:not([disabled])')];
    focusable[0]?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onCancel(); return; }
      if (event.key !== 'Tab' || focusable.length === 0) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => { document.removeEventListener('keydown', handleKeyDown); if (previous?.isConnected) previous.focus(); };
  }, [onCancel]);

  return (
    <div className="modal-backdrop remove-course-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <div className="modal remove-course-dialog" role="dialog" aria-modal="true" aria-labelledby="remove-course-title" ref={ref}>
        <button type="button" className="modal-close" onClick={onCancel} aria-label="Close" disabled={busy}><X size={15}/></button>
        <div className="modal-icon warning"><Trash2 size={17}/></div>
        <h2 id="remove-course-title">Remove {course.courseCode}?</h2>
        <p>{course.courseName} will leave the draft schedule and any slots assigned to it are released. You can add it again later if it is still eligible.</p>
        <div className="modal-buttons">
          <button className="subtle-button" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="danger-button" onClick={onConfirm} disabled={busy}>
            {busy ? <LoaderCircle size={13}/> : <Trash2 size={13}/>} {busy ? 'Removing...' : 'Remove course'}
          </button>
        </div>
      </div>
    </div>
  );
}

function PreferencesPanel({ preferences }) {
  const items = [...(preferences?.items || [])].sort((a, b) => a.priority - b.priority);
  return (
    <div className="advisor-panel">
      <div className="advisor-panel-head">
        <div>
          <h3>Submitted preferences</h3>
          <p>In the student's priority order. Satisfy them when feasible, but never over academic rules.</p>
        </div>
        {preferences?.updatedAt && <span className="member-count">UPDATED {stamp(preferences.updatedAt).toUpperCase()}</span>}
      </div>
      {items.length === 0 ? (
        <StatePanel icon={<ClipboardList size={22}/>} title="No preferences submitted yet." text="You can still create the draft."/>
      ) : (
        <div className="student-table-wrap">
          <table className="student-table">
            <thead><tr><th>PRIORITY</th><th>CATEGORY</th><th>DETAIL</th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={`${item.priority}-${item.category}`} style={{ cursor: 'default' }}>
                  <td><span className="member-count">{item.priority}</span></td>
                  <td><span className="workflow-label"><i/>{item.category}</span></td>
                  <td><b>{item.value}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const normalizeCourseCode = (code) => String(code || '').replace(/\s+/g, '').toUpperCase();

function MandatoryStep({ mandatory, editable, busy, onAdd, canRequestRemoval = false, canRequestOffering = false, offeringRequests = [], requestingOfferingCode = '', onRequestOffering, pendingRemovalCodes = new Set(), onRequestRemoval }) {
  const [chosen, setChosen] = useState([]);
  const candidates = mandatory?.candidates || [];
  const selectable = candidates.filter((item) => !item.selected && item.hasPublishedOffering);
  // Drop choices that were added meanwhile.
  useEffect(() => { setChosen((current) => current.filter((code) => selectable.some((item) => item.courseCode === code))); }, [mandatory]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (code) => setChosen((current) => (current.includes(code) ? current.filter((value) => value !== code) : [...current, code]));
  const disabled = !editable || busy;

  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>Step 1 · Mandatory courses</h3>
          <p>Failed and unattended courses must be selected before any other course can be added.</p>
        </div>
        <span className="heading-actions">
          <button className="subtle-button" disabled={disabled || chosen.length === 0} onClick={() => onAdd(chosen)}>
            <Plus size={13}/> Add selected ({chosen.length})
          </button>
          <button className="btn-primary" disabled={disabled || selectable.length === 0} onClick={() => onAdd(selectable.map((item) => item.courseCode))}>
            {busy ? <LoaderCircle size={13}/> : <Plus size={13}/>} Add all mandatory courses
          </button>
        </span>
      </div>
      <div className="student-table-wrap">
        {candidates.length === 0 ? (
          <StatePanel icon={<CheckCircle2 size={22}/>} title="No mandatory courses" text="This student has no failed or unattended courses to retake."/>
        ) : (
          <table className="student-table">
            <thead>
              <tr>
                <th></th><th>COURSE</th><th>CREDIT HOURS</th><th>REASON</th><th>LAST ATTEMPT</th><th>STATE</th>
                {(canRequestRemoval || pendingRemovalCodes.size > 0) && <th>REMOVAL</th>}
              </tr>
            </thead>
            <tbody>
              {candidates.map((item) => {
                const canPick = !item.selected && item.hasPublishedOffering;
                const isPendingRemoval = pendingRemovalCodes.has(normalizeCourseCode(item.courseCode));
                const offeringRequest = offeringRequests.find((request) => normalizeCourseCode(request.courseCode || request.course?.code) === normalizeCourseCode(item.courseCode));
                return (
                  <tr key={item.courseCode} style={{ cursor: 'default' }}>
                    <td>
                      <input type="checkbox" aria-label={`Select ${item.courseCode}`} disabled={disabled || !canPick}
                        checked={chosen.includes(item.courseCode)} onChange={() => toggle(item.courseCode)}/>
                    </td>
                    <td><span className="date-label">{item.courseCode}</span><br/><b>{item.courseName}</b></td>
                    <td>{item.creditHours}</td>
                    <td>{item.status === 'failed' ? <span className="account-label inactive"><i/>Failed{item.grade ? ` (${item.grade})` : ''}</span> : <span className="workflow-label"><i/>Unattended</span>}</td>
                    <td><span className="table-muted">{[item.term, item.academicYear].filter(Boolean).join(' ') || '—'}</span></td>
                    <td>
                      {item.selected ? <span className="workflow-label green"><i/>In draft</span>
                        : !item.hasPublishedOffering ? <div className="missing-offering-action">
                          {offeringRequest?.status === 'Pending'
                            ? <span className="workflow-label gold"><i/>Administrator notified · Waiting for review</span>
                            : <span className="table-muted">{item.noOfferingReason || 'No published offering this term.'}</span>}
                          {canRequestOffering && (!offeringRequest || offeringRequest.status === 'Pending') && <button type="button" className="subtle-button offering-request-button" disabled={!editable || busy || requestingOfferingCode === item.courseCode} onClick={() => onRequestOffering?.(item)}>
                            {requestingOfferingCode === item.courseCode
                              ? <><LoaderCircle size={13} className="spin"/>{offeringRequest ? 'Checking notification…' : 'Sending request…'}</>
                              : offeringRequest ? <><Plus size={13}/>Resend Administrator notification</> : <><Plus size={13}/>Ask administrator to create a course offering</>}
                          </button>}
                          {offeringRequest?.status === 'Fulfilled' && <span className="workflow-label green"><i/>Offering is open · Refreshing course list</span>}
                        </div>
                          : <span className="workflow-label"><i/>Pending</span>}
                    </td>
                    {(canRequestRemoval || pendingRemovalCodes.size > 0) && (
                      <td>
                        {isPendingRemoval ? (
                          <span className="workflow-label gold"><i/>Pending review</span>
                        ) : canRequestRemoval ? (
                          <button
                            type="button"
                            className="subtle-button"
                            style={{ padding: '4px 10px', fontSize: 10, whiteSpace: 'nowrap' }}
                            disabled={busy}
                            onClick={() => onRequestRemoval?.(item)}
                          >
                            Request removal
                          </button>
                        ) : (
                          <span className="table-muted">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function EligibleCourses({ eligible, error, onRetry, editable, busy, busyCode, onAdd }) {
  const pending = eligible?.mandatoryPendingCodes || [];
  const reason = (course) => {
    if (pending.length > 0) return 'Select the mandatory courses first';
    if (!course.fitsRemainingHours) return `Would exceed your remaining ${eligible.remainingHours} h`;
    return '';
  };
  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>Step 2 · Eligible courses</h3>
          <p>Courses the student may take this term: prerequisites met, offered, with seats left.</p>
        </div>
        {eligible && <span className="member-count">{eligible.count} {eligible.count === 1 ? 'COURSE' : 'COURSES'}</span>}
      </div>
      {pending.length > 0 && !error && (
        <p className="schedule-help" style={{ padding: '0 15px 10px' }}><span className="blocker-label">Select the mandatory courses first: {pending.join(', ')}.</span></p>
      )}
      <div className="student-table-wrap">
        {error ? (
          <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={onRetry}>Try again</button>}/>
        ) : !eligible ? (
          <StatePanel icon={<LoaderCircle size={22}/>} title="Loading eligible courses" text="Checking prerequisites, offerings and remaining hours."/>
        ) : eligible.courses.length === 0 ? (
          <StatePanel icon={<BookOpen size={22}/>} title="No eligible courses" text="Nothing else can be added to this draft for the chosen term."/>
        ) : (
          <table className="student-table">
            <thead><tr><th>COURSE</th><th>CREDIT HOURS</th><th>TYPE</th><th>SEMESTER</th><th>PREREQUISITES</th><th></th></tr></thead>
            <tbody>
              {eligible.courses.map((course) => {
                const why = reason(course);
                return (
                  <tr key={course.courseCode} style={{ cursor: 'default' }}>
                    <td><span className="date-label">{course.courseCode}</span><br/><b>{course.courseName}</b></td>
                    <td>{course.creditHoursKnown === false ? <span className="table-muted">Not provided</span> : course.creditHours}</td>
                    <td><span className="workflow-label"><i/>{course.type || '—'}</span></td>
                    <td>{course.semester ?? '—'}</td>
                    <td>{course.prerequisites?.length ? course.prerequisites.join(', ') : <span className="table-muted">None</span>}</td>
                    <td>
                      <button className="btn-primary" disabled={!editable || busy || Boolean(why)} title={why || undefined}
                        aria-label={`Add ${course.courseCode} to the draft`} onClick={() => onAdd(course.courseCode)}>
                        {busyCode === course.courseCode ? <LoaderCircle size={13}/> : <Plus size={13}/>} Add
                      </button>
                      {why && <span className="blocker-label">{why}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

const LOCKED_HINT = 'Paid for or deferred through an extra-hours request — can only be removed by a refund or cancellation.';

function DraftCourses({ draft, editable, busy, onRemove, canRequestRemoval = false, pendingRemovalCodes = new Set(), onRequestRemoval }) {
  const courses = draft.courses || [];
  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>Courses in the draft</h3>
          <p>Mandatory courses stay in the draft unless an approved removal request exists.</p>
        </div>
        <span className="member-count">{courses.length} {courses.length === 1 ? 'COURSE' : 'COURSES'}</span>
      </div>
      <div className="student-table-wrap">
        {courses.length === 0 ? (
          <StatePanel icon={<BookOpen size={22}/>} title="No courses yet" text="Add the mandatory courses, then choose from the eligible courses."/>
        ) : (
          <table className="student-table">
            <thead><tr><th>COURSE</th><th>CREDIT HOURS</th><th>KIND</th><th></th></tr></thead>
            <tbody>
              {courses.map((course) => (
                <tr key={course.courseCode} style={{ cursor: 'default' }}>
                  <td><span className="date-label">{course.courseCode}</span><br/><b>{course.courseName}</b></td>
                  <td>{course.creditHours}</td>
                  <td>{course.mandatory ? <span className="account-label inactive"><i/>Mandatory</span> : <span className="workflow-label"><i/>Added by advisor</span>}
                    {course.extraHoursLocked && <span className="eh-lock" title={LOCKED_HINT}><Lock size={10}/> Extra hours</span>}</td>
                  <td>
                    {course.extraHoursLocked ? <span className="table-muted" title={LOCKED_HINT}>Locked: {LOCKED_HINT}</span>
                      : course.mandatory ? (
                        pendingRemovalCodes.has(normalizeCourseCode(course.courseCode)) ? (
                          <span className="workflow-label gold"><i/>Removal pending Coordinator review</span>
                        ) : canRequestRemoval ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span className="table-muted">Mandatory course</span>
                            <button
                              type="button"
                              className="subtle-button"
                              style={{ padding: '4px 10px', fontSize: 10, whiteSpace: 'nowrap' }}
                              disabled={busy}
                              onClick={() => onRequestRemoval?.(course)}
                            >
                              Request removal
                            </button>
                          </span>
                        ) : (
                          <span className="table-muted">Mandatory: removal needs an approved removal request</span>
                        )
                      ) : editable && <button className="danger-button" disabled={busy} aria-label={`Remove ${course.courseCode}`} onClick={() => onRemove(course)}><Trash2 size={13}/> Remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function ValidationPanel({ validation, error, onRetry }) {
  const groups = validation?.groups || [];
  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>Validation issues</h3>
          <p>Everything that must be fixed before this draft can be submitted.</p>
        </div>
        {validation && (validation.valid
          ? <span className="workflow-label green"><i/>Valid</span>
          : <span className="account-label inactive"><i/>{validation.issueCount} {validation.issueCount === 1 ? 'issue' : 'issues'}</span>)}
      </div>
      <div className="student-table-wrap">
        {error ? (
          <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={onRetry}>Try again</button>}/>
        ) : !validation ? (
          <StatePanel icon={<LoaderCircle size={22}/>} title="Checking the draft" text="Validating hours, mandatory courses and slots."/>
        ) : groups.length === 0 && validation.issueCount === 0 ? (
          <StatePanel icon={<CheckCircle2 size={22}/>} title="No validation issues" text="This draft currently satisfies every rule."/>
        ) : (
          <table className="student-table">
            <thead><tr><th>GROUP</th><th>COURSE</th><th>ISSUE</th></tr></thead>
            <tbody>
              {groups.flatMap((group) => group.issues.map((issue, index) => (
                <tr key={`${group.code}-${index}`} style={{ cursor: 'default' }}>
                  <td>{index === 0 ? <><span className="account-label inactive"><i/>{group.label}</span><span className="blocker-label">{group.count} {group.count === 1 ? 'issue' : 'issues'}</span></> : null}</td>
                  <td>{issue.courseCode ? <span className="date-label">{issue.courseCode}</span> : <span className="table-muted">—</span>}</td>
                  <td><b>{issue.message}</b>{issue.hint && <span className="blocker-label">{issue.hint}</span>}</td>
                </tr>
              )))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function DraftScheduleBuilder({ student }) {
  const { user } = useAuth();
  const studentId = student._id;
  const advisorId = student?.advisor?._id || student?.advisor;
  const isStaff = ['ADVISOR', 'COORDINATOR'].includes(user?.role);
  const isAssignedAdvisor = user?.role === 'ADVISOR' && Boolean(advisorId) && String(advisorId) === String(user.id);
  const [terms, setTerms] = useState([]);
  const [termId, setTermId] = useState('');
  const [termsError, setTermsError] = useState(null);
  const [termAttempt, setTermAttempt] = useState(0);

  const [draftView, setDraftView] = useState(null); // loaded draft view, or null
  const [noDraft, setNoDraft] = useState(false);
  const [allowedHint, setAllowedHint] = useState(null); // hours before a draft exists
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [eligible, setEligible] = useState(null);
  const [eligibleError, setEligibleError] = useState(null);
  const [validation, setValidation] = useState(null);
  const [validationError, setValidationError] = useState(null);
  const [removalRequests, setRemovalRequests] = useState([]);
  const [offeringRequests, setOfferingRequests] = useState([]);
  const [requestingOfferingCode, setRequestingOfferingCode] = useState('');
  const [requestingRemoval, setRequestingRemoval] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [busy, setBusy] = useState(false);
  const [busyCode, setBusyCode] = useState('');
  const [actionError, setActionError] = useState(null);
  const [readOnly, setReadOnly] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [toast, setToast] = useState('');

  useEffect(() => {
    let current = true;
    setTermsError(null);
    getAcademicTerms()
      .then((list) => { if (current) { setTerms(list); setTermId((previous) => previous || defaultTermId(list)); } })
      .catch((failure) => { if (current) setTermsError(failure); });
    return () => { current = false; };
  }, [termAttempt]);

  // Eligible courses, removal request state, and validation depend on the draft; refresh them after every change.
  const loadSide = useCallback(async (signal) => {
    const eligibleCall = getEligibleCourses(studentId, termId, signal)
      .then((value) => { setEligible(value); setEligibleError(null); })
      .catch((failure) => { if (failure.name !== 'AbortError') setEligibleError(failure); });
    const validationCall = getDraftValidation(studentId, termId, signal)
      .then((value) => { setValidation(value); setValidationError(null); })
      .catch((failure) => { if (failure.name !== 'AbortError') setValidationError(failure); });
    const requestsCall = isStaff
      ? getAdvisingRequestsStaff({ studentId }, signal)
          .then((list) => { setRemovalRequests(Array.isArray(list) ? list : []); })
          .catch((failure) => { if (failure.name !== 'AbortError') setRemovalRequests([]); })
      : Promise.resolve();
    const offeringRequestsCall = user?.role === 'COORDINATOR'
      ? getMyCourseOfferingRequests({ studentId, academicTermId: termId }, signal)
          .then((list) => { setOfferingRequests(Array.isArray(list) ? list : []); })
          .catch((failure) => { if (failure.name !== 'AbortError') setActionError(failure); })
      : Promise.resolve();
    await Promise.all([eligibleCall, validationCall, requestsCall, offeringRequestsCall]);
  }, [studentId, termId, isStaff, user?.role]);

  useEffect(() => {
    if (!termId) return undefined;
    const controller = new AbortController();
    setDraftView(null); setNoDraft(false); setLoadError(null); setAllowedHint(null);
    setEligible(null); setValidation(null); setEligibleError(null); setValidationError(null);
    setActionError(null); setReadOnly(false); setOfferingRequests([]);
    getDraft(studentId, termId, controller.signal)
      .then((view) => { setDraftView(view); loadSide(controller.signal); })
      .catch((failure) => {
        if (failure.name === 'AbortError') return;
        if (failure.code === 'DRAFT_NOT_FOUND') {
          setNoDraft(true);
          getAdvisingSummary(studentId, termId, controller.signal).then(setAllowedHint).catch(() => {});
        } else setLoadError(failure);
      });
    return () => controller.abort();
  }, [studentId, termId, attempt, loadSide]);

  const changeTerm = (value) => { setTermId(value); setToast(''); };

  // Runs one mutation: no double submits, shows message + hint on failure, refreshes eligible courses and validation.
  const mutate = async (call, { code = '', message = '' } = {}) => {
    if (busy) return;
    setBusy(true); setBusyCode(code); setActionError(null); setToast('');
    try {
      const view = await call();
      setDraftView(view); setNoDraft(false);
      if (message) setToast(message);
      setReloadKey((value) => value + 1);
      await loadSide();
    } catch (failure) {
      setActionError(failure);
      if (failure.code === 'SCHEDULE_NOT_EDITABLE') setReadOnly(true);
      if (['DRAFT_CHANGED', 'DRAFT_NOT_FOUND', 'DRAFT_ALREADY_EXISTS'].includes(failure.code)) setAttempt((value) => value + 1);
      else loadSide();
    } finally {
      setBusy(false); setBusyCode('');
    }
  };

  const create = () => mutate(() => createDraft(studentId, termId), { message: 'Draft created. Add the mandatory courses first.' });
  const requestOffering = async (course) => {
    if (requestingOfferingCode || !termId) return;
    setRequestingOfferingCode(course.courseCode);
    setActionError(null); setToast('');
    try {
      const result = await createCourseOfferingRequest({ courseCode: course.courseCode, academicTermId: termId, studentId });
      const request = result.request || {};
      setOfferingRequests((current) => [
        ...current.filter((item) => normalizeCourseCode(item.courseCode || item.course?.code) !== normalizeCourseCode(course.courseCode)),
        { ...request, courseCode: course.courseCode, status: request.status || 'Pending' },
      ]);
      setToast(result.message || 'Administrator notified. This request is pending review.');
    } catch (failure) {
      setActionError(failure);
    } finally {
      setRequestingOfferingCode('');
    }
  };
  const save = () => mutate(() => saveDraft(studentId, termId).then((view) => {
    const at = view.savedAt ? timeLabel(view.savedAt) : timeLabel(new Date());
    setToast(`Draft saved at ${at}`);
    return view;
  }));
  const addMandatory = (codes) => mutate(() => addMandatoryCourses(studentId, termId, codes), { message: `${codes.length} mandatory ${codes.length === 1 ? 'course' : 'courses'} added to the draft.` });
  const addCourse = (courseCode) => mutate(() => addDraftCourse(studentId, termId, courseCode), { code: courseCode, message: `${courseCode} added to the draft.` });
  const confirmRemove = async () => {
    const course = removing;
    await mutate(() => removeDraftCourse(studentId, termId, course.courseCode), { code: course.courseCode, message: `${course.courseCode} removed from the draft.` });
    setRemoving(null);
  };
  const closeRemove = useCallback(() => setRemoving(null), []);

  useEffect(() => {
    if (user?.role !== 'COORDINATOR' || !termId || !offeringRequests.some((request) => request.status === 'Pending')) return undefined;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const updated = await getMyCourseOfferingRequests({ studentId, academicTermId: termId });
        if (!active || !Array.isArray(updated)) return;
        const fulfilled = updated.some((request) => request.status === 'Fulfilled')
          && offeringRequests.some((request) => request.status === 'Pending');
        setOfferingRequests(updated);
        if (fulfilled) {
          const view = await getDraft(studentId, termId);
          if (active) setDraftView(view);
          if (active) await loadSide();
        }
      } catch { /* Keep the pending state visible; the next poll or manual page refresh can retry. */ }
    }, 8000);
    return () => { active = false; clearInterval(timer); };
  }, [user?.role, offeringRequests, studentId, termId, loadSide]);

  // Slot changes come from ScheduleSlots: refresh hours and validation (it already holds the new schedule).
  const slotsChanged = async () => {
    setToast('');
    try { setDraftView(await getDraft(studentId, termId)); } catch (failure) { setActionError(failure); }
    await loadSide();
  };

  const pendingRemovalCodes = new Set(
    removalRequests
      .filter((item) => item.status === 'Pending')
      .map((item) => normalizeCourseCode(item.courseCode))
  );
  const draft = draftView?.draft;
  const editable = Boolean(draft) && isEditable(draft) && !readOnly;
  const hours = draftView || allowedHint || {};
  const known = Boolean(draftView || allowedHint);
  const value = (number) => (known && number !== undefined && number !== null ? number : '—');
  const remaining = draftView?.remainingHours;
  const remainingWarn = draftView && remaining <= 0;

  return (
    <>
      <div className="section-heading draft-schedule-heading" style={{ marginTop: 0 }}>
        <div>
          <div className="eyebrow">COURSE PLANNING <span className="eyebrow-dot">·</span> DRAFT SCHEDULE</div>
          <label className="assignment-select draft-term-select">Academic term
            <select value={termId} onChange={(event) => changeTerm(event.target.value)} disabled={!terms.length || busy}>
              <option value="">Choose term</option>
              {terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
            </select>
          </label>
        </div>
        {draft && (
          <div className="heading-actions">
            <span className="workflow-label"><i/>{draft.status}</span>
            <button className="btn-primary" onClick={save} disabled={busy || !editable}>
              {busy && !busyCode ? <LoaderCircle size={14}/> : <Save size={14}/>} Save draft
            </button>
          </div>
        )}
      </div>
      {termsError && <ErrorBanner error={termsError} onRetry={() => setTermAttempt((count) => count + 1)}/>}

      {!termId ? (
        <div className="directory-panel"><StatePanel icon={<ClipboardList size={22}/>} title="Choose an academic term" text="Pick the term to plan the student's draft schedule for."/></div>
      ) : loadError ? (
        <div className="directory-panel"><StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={loadError.message} text={loadError.hint} action={<button className="text-button" onClick={() => setAttempt((count) => count + 1)}>Try again</button>}/></div>
      ) : !draftView && !noDraft ? (
        <div className="directory-panel"><StatePanel icon={<LoaderCircle size={22}/>} title="Loading draft schedule" text="Fetching the draft, preferences and allowed hours."/></div>
      ) : (
        <>
          <section className="overview-strip credit-hours-strip" aria-label="Credit hours">
            <div className="overview-label"><span className="section-index">01</span><span>CREDIT HOURS<br/><b>This term</b></span></div>
            <div className="stat"><span className="stat-value">{value(draftView?.selectedHours)}</span><span className="stat-label">SELECTED</span></div>
            <div className="stat"><span className="stat-value">{value(hours.allowedHours)}</span><span className="stat-label">ALLOWED{draftView?.probation || allowedHint?.allowance?.probation ? ' (PROBATION)' : ''}</span></div>
            <div className="stat"><span className="stat-value">{value(hours.approvedExtraHours)}</span><span className="stat-label">EXTRA</span></div>
            <div className="stat">
              <span className="stat-value" style={remainingWarn ? { color: 'var(--red)' } : undefined}>{value(remaining)}</span>
              <span className="stat-label">REMAINING{remainingWarn ? ' · LIMIT REACHED' : ''}</span>
            </div>
          </section>

          {(readOnly || (draft && !isEditable(draft))) && (
            <p className="schedule-help" role="status" style={{ marginTop: 12 }}>
              <span className="workflow-label gold"><i/><Lock size={11}/> This schedule is {draft?.status || 'not editable'} and read-only. Only a Draft schedule can be changed.</span>
            </p>
          )}
          {actionError && <ErrorBanner error={actionError} onDismiss={() => setActionError(null)}/>}

          <div className="detail-grid" style={{ alignItems: 'start' }}>
            <div>
              {noDraft ? (
                <div className="advisor-panel">
                  <div className="advisor-panel-head">
                    <div><h3>No draft yet</h3><p>Create the draft for this term, then add the mandatory and eligible courses.</p></div>
                  </div>
                  <StatePanel icon={<ShieldAlert size={22}/>} title="This student has no draft for the chosen term"
                    text="Creating a draft does not require preferences. Allowed hours are shown above."
                    action={<button className="btn-primary" onClick={create} disabled={busy}>{busy ? <LoaderCircle size={14}/> : <Plus size={14}/>} Create draft</button>}/>
                </div>
              ) : (
                <div className="advisor-panel">
                  <div className="advisor-panel-head">
                    <div><h3>Draft schedule</h3><p>{draft.complete ? 'The draft is complete.' : 'The draft is incomplete.'} Last updated {stamp(draft.updatedAt)}. It is restored automatically when you reopen this page.</p></div>
                    <span className="member-count">{draft.courses.length} {draft.courses.length === 1 ? 'COURSE' : 'COURSES'}</span>
                  </div>
                </div>
              )}
            </div>
            <div><PreferencesPanel preferences={draftView?.preferences}/></div>
          </div>

          {draftView && (
            <>
              <MandatoryStep
                mandatory={draftView.mandatory}
                editable={editable}
                busy={busy}
                onAdd={addMandatory}
                canRequestRemoval={isAssignedAdvisor}
                canRequestOffering={user?.role === 'COORDINATOR'}
                offeringRequests={offeringRequests}
                requestingOfferingCode={requestingOfferingCode}
                onRequestOffering={requestOffering}
                termName={terms.find((term) => term.id === termId)?.name || 'the selected term'}
                student={student}
                pendingRemovalCodes={pendingRemovalCodes}
                onRequestRemoval={setRequestingRemoval}
              />
              <EligibleCourses eligible={eligible} error={eligibleError} onRetry={() => loadSide()} editable={editable} busy={busy} busyCode={busyCode} onAdd={addCourse}/>
              <DraftCourses
                draft={draft}
                editable={editable}
                busy={busy}
                onRemove={setRemoving}
                canRequestRemoval={isAssignedAdvisor}
                pendingRemovalCodes={pendingRemovalCodes}
                onRequestRemoval={setRequestingRemoval}
              />
              <BachelorProjectPanel studentId={studentId} termId={termId} reloadKey={reloadKey} onChanged={() => loadSide()}/>
              <div style={{ marginTop: 19 }}>
                <ScheduleSlots key={`${studentId}:${termId}`} student={student} termId={termId} reloadKey={reloadKey} onScheduleChanged={slotsChanged}/>
              </div>
              <ValidationPanel validation={validation} error={validationError} onRetry={() => loadSide()}/>
              <ScheduleWorkflow student={student} termId={termId} draft={draft} validation={validation} onChanged={() => { setReadOnly(false); setReloadKey((value) => value + 1); slotsChanged(); }}/>
            </>
          )}
        </>
      )}

      {requestingRemoval && (
        <MandatoryCourseRemovalModal
          student={student}
          course={requestingRemoval}
          termId={termId}
          onClose={() => setRequestingRemoval(null)}
          onSubmitted={() => {
            const code = requestingRemoval.courseCode;
            setRequestingRemoval(null);
            setToast(`Removal request submitted for ${code}.`);
            loadSide();
          }}
        />
      )}
      {removing && <RemoveDialog course={removing} busy={busy} onConfirm={confirmRemove} onCancel={closeRemove}/>}
      {toast && <div className="toast" role="status"><Check size={16}/><span>{toast}</span><button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={15}/></button></div>}
    </>
  );
}

export default DraftScheduleBuilder;
