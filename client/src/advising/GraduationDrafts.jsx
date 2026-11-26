import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../api.js';
import { Check, ChevronDown, FileText, LockKeyhole, Pencil, Plus, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import './graduation-drafts.css';
import ExitExamRequest from './ExitExamRequest.jsx';

const normalizeCourseCode = value => String(value || '').replace(/\s+/g, '').toUpperCase();
const assignmentsForRemaining = (student, saved = []) => {
  const placements = new Map(saved.map(item => [normalizeCourseCode(item.courseCode), item.term]));
  return (student.courseRecord?.remaining || []).map(course => ({ courseCode: course.courseCode, term: placements.get(normalizeCourseCode(course.courseCode)) || null }));
};

export default function GraduationDrafts({ student }) {
  const [courseRecord, setCourseRecord] = useState(null), [failure, setFailure] = useState(null), [reload, setReload] = useState(0);
  const path = `/graduation-plans/${encodeURIComponent(student._id)}/planning-context`;
  useEffect(() => {
    const controller = new AbortController();
    setCourseRecord(null); setFailure(null);
    request(path, { signal: controller.signal }).then(data => setCourseRecord(data.courseRecord))
      .catch(error => { if (error.name !== 'AbortError') setFailure(error); });
    return () => controller.abort();
  }, [path, reload]);
  const refresh = async () => { const data = await request(path); setCourseRecord(data.courseRecord); };
  if (failure) return <div className="advisor-panel graduation-drafts"><div className="graduation-body form-error" role="alert"><b>{failure.message}</b><span>{failure.hint}</span><button type="button" className="text-button" onClick={() => setReload(value => value + 1)}>Retry graduation requirements</button></div></div>;
  if (!courseRecord) return <div className="advisor-panel graduation-drafts"><p className="graduation-feedback" role="status">Loading graduation requirements...</p></div>;
  return <GraduationDraftEditor student={{ ...student, courseRecord }} refreshRequirements={refresh}/>;
}

function GraduationDraftEditor({ student, refreshRequirements }) {
  const [drafts, setDrafts] = useState([]);
  const [opened, setOpened] = useState(null);
  const [exitExamApproval, setExitExamApproval] = useState(null);
  const [editing, setEditing] = useState(false);
  const [year, setYear] = useState(new Date().getFullYear());
  const [assignments, setAssignments] = useState(() => (student.courseRecord?.remaining || []).map(course => ({ courseCode: course.courseCode, term: null })));
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [action, setAction] = useState('load');
  const [validation, setValidation] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const submitDialog = useRef(null);
  useEffect(() => {
    const dialog = submitDialog.current;
    if (confirmSubmit && !dialog.open) dialog.showModal();
    if (!confirmSubmit && dialog.open) dialog.close();
  }, [confirmSubmit]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const pendingLeave = useRef(null);
  const discardDialog = useRef(null);
  const [openTarget, setOpenTarget] = useState('');
  useEffect(() => {
    const dialog = discardDialog.current;
    if (confirmDiscard && !dialog.open) dialog.showModal();
    if (!confirmDiscard && dialog.open) dialog.close();
  }, [confirmDiscard]);
  const deleteDialog = useRef(null);
  useEffect(() => {
    const dialog = deleteDialog.current;
    if (confirmDelete && !dialog.open) dialog.showModal();
    if (!confirmDelete && dialog.open) {
      dialog.close();
      if (!opened) document.getElementById('graduation-saved')?.focus();
    }
  }, [confirmDelete]);
  useEffect(() => { setValidation(null); }, [assignments, year, opened]);
  const path = `/graduation-plans/${encodeURIComponent(student._id)}/drafts`;
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError(null);
    request(path.replace('/drafts', '/plans'), { signal: controller.signal }).then(data => setDrafts(data.plans))
      .catch(failure => { if (failure.name !== 'AbortError') setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [path, attempt]);
  const open = async id => {
    setOpenTarget(id);
    setAction('open'); setBusy(true); setError(null); setMessage('');
    try { const { draft, exitExamApproval: approval } = await request(`${path.replace('/drafts', '/plans')}/${encodeURIComponent(id)}`); setOpened(draft); setExitExamApproval(approval || null); setAssignments(draft.status !== 'Draft' ? draft.assignments : assignmentsForRemaining(student, draft.assignments)); setYear(Number(draft.academicYear.slice(0, 4))); setEditing(false); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  const save = async event => {
    event.preventDefault(); setAction('save'); setBusy(true); setError(null); setMessage('');
    try {
      const { draft } = await request(opened ? `${path}/${encodeURIComponent(opened._id)}` : path, { method: opened ? 'PATCH' : 'POST', body: { academicYear: `${year}-${Number(year) + 1}`, assignments } });
      setDrafts(current => opened ? current.map(item => item._id === draft._id ? draft : item) : [draft, ...current]); setOpened(draft); setEditing(false); setMessage('Draft saved.');
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  const shown = assignments;
  const readOnly = Boolean(opened) && !editing;
  const submitted = Boolean(opened && opened.status !== 'Draft');
  const accepted = opened?.status === 'Accepted';
  const lastDecision = opened?.decisions?.at(-1);
  const normalizeCode = normalizeCourseCode;
  const approvedExitCode = opened?.academicYear === `${year}-${Number(year) + 1}` ? normalizeCode(exitExamApproval?.courseCode) : '';
  const remainingCourses = student.courseRecord?.remaining || [];
  const expectedCodes = new Set(remainingCourses.map(item => normalizeCode(item.courseCode)));
  const savedCodes = new Set((opened?.assignments || []).map(item => normalizeCode(item.courseCode)));
  const addedCourses = remainingCourses.filter(item => !savedCodes.has(normalizeCode(item.courseCode))).map(item => item.courseCode);
  const removedCourses = (opened?.assignments || []).filter(item => !expectedCodes.has(normalizeCode(item.courseCode))).map(item => item.courseCode);
  const needsCourseSync = Boolean(opened) && !submitted && (addedCourses.length > 0 || removedCourses.length > 0);
  const beginEdit = event => {
    event?.preventDefault();
    if (busy || !opened || submitted) return;
    setAssignments(assignmentsForRemaining(student, opened.assignments));
    setEditing(true); setMessage(''); setError(null);
  };
  const courseNames = new Map([...(student.courseRecord?.completed || []), ...(student.courseRecord?.current || []), ...remainingCourses].map(course => [normalizeCode(course.courseCode), course.courseName]));
  const setupCodes = new Set(['MISSING_TERM', 'AMBIGUOUS_TERM', 'INVALID_WINDOW', 'UNKNOWN_LIMIT', 'MISSING_GPA', 'MISSING_CREDIT_HOURS', 'MISSING_OFFERING_SEASON', 'UNRESOLVED_CURRICULUM', 'CURRICULUM_UNAVAILABLE', 'EXTRA_HOURS_UNVERIFIED']);
  const issues = [...new Map((validation?.issues || []).map(issue => [JSON.stringify([issue.code, issue.courseCode, issue.term, issue.message]), issue])).values()];
  const unassignedIssues = issues.filter(issue => issue.code === 'UNASSIGNED_COURSE');
  const setupIssues = issues.filter(issue => setupCodes.has(issue.code));
  const placementIssues = issues.filter(issue => issue.code !== 'UNASSIGNED_COURSE' && !setupCodes.has(issue.code));
  const dirty = opened ? editing && (String(year) !== opened.academicYear.slice(0, 4) || JSON.stringify(assignments) !== JSON.stringify(opened.assignments)) : assignments.some(item => item.term) || Number(year) !== new Date().getFullYear();
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const leave = callback => { if (dirty) { pendingLeave.current = callback; setConfirmDiscard(true); } else callback(); };
  const reset = event => { event?.preventDefault(); leave(() => { setOpened(null); setExitExamApproval(null); setEditing(false); setYear(new Date().getFullYear()); setAssignments((student.courseRecord?.remaining || []).map(course => ({ courseCode: course.courseCode, term: null }))); setMessage(''); setError(null); }); };
  const cancelEdit = event => { event.preventDefault(); leave(() => { setAssignments(assignmentsForRemaining(student, opened.assignments)); setYear(Number(opened.academicYear.slice(0, 4))); setEditing(false); setError(null); }); };
  const deleteDraft = async event => {
    event.preventDefault();
    if (busy || !opened) return;
    setAction('delete'); setBusy(true); setError(null); setMessage('');
    try {
      await request(`${path}/${encodeURIComponent(opened._id)}`, { method: 'DELETE' });
      setDrafts(current => current.filter(draft => draft._id !== opened._id));
      reset(); setConfirmDelete(false); setMessage('Draft deleted.');
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  const checkPlan = async event => {
    event.preventDefault(); setAction('validate'); setBusy(true); setError(null); setMessage('');
    try {
      await refreshRequirements();
      const data = await request(`/graduation-plans/${encodeURIComponent(student._id)}/validate`, { method: 'POST', body: { academicYear: `${year}-${Number(year) + 1}`, assignments, ...(opened ? { planId: opened._id } : {}) } });
      setValidation(data.validation);
      if (opened) setExitExamApproval(data.validation.exitExam || null);
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  const retry = event => {
    if (action === 'submit') { setConfirmSubmit(true); return; }
    if (action === 'save') return save(event);
    if (action === 'validate') return checkPlan(event);
    if (action === 'open' && openTarget) return open(openTarget);
    setAction('load'); setAttempt(value => value + 1);
  };
  const goToCourse = courseCode => {
    if (opened && !editing && !submitted) beginEdit();
    requestAnimationFrame(() => (document.getElementById(`graduation-course-${courseCode}`) || document.getElementById('graduation-course-changes'))?.focus());
  };
  const submitPlan = async event => {
    event.preventDefault();
    if (busy || !opened || submitted || needsCourseSync) return;
    setAction('submit'); setBusy(true); setError(null); setMessage('');
    try {
      const { draft } = await request(`${path.replace('/drafts', '/plans')}/${encodeURIComponent(opened._id)}/submit`, { method: 'POST' });
      setOpened(draft); setEditing(false); setDrafts(current => current.map(item => item._id === draft._id ? draft : item)); setMessage('Plan submitted.');
    } catch (failure) {
      setError(failure);
      if (failure.code === 'PLAN_NOT_READY') {
        try {
          const result = await request(`/graduation-plans/${encodeURIComponent(student._id)}/validate`, { method: 'POST', body: { academicYear: opened.academicYear, assignments: opened.assignments, planId: opened._id } });
          setValidation(result.validation);
        } catch { /* Keep the original actionable submission error. */ }
      }
    }
    finally { setConfirmSubmit(false); setBusy(false); }
  };
  return <div className="advisor-panel graduation-drafts" aria-busy={busy}>
    <div className="advisor-panel-head"><h3>Graduation plans</h3><span className="graduation-privacy">{submitted ? <><ShieldCheck size={13}/>{accepted ? 'Accepted' : 'Pending review'}</> : <><LockKeyhole size={13}/>Private draft</>}</span></div>
    <div className="graduation-body">
      {error && !confirmDelete && <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span><button className="text-button" disabled={busy} onClick={retry}>Try again</button></div>}
      {lastDecision && <div className="graduation-feedback"><b>{lastDecision.decision === 'Rejected' ? opened.status === 'Draft' ? 'Coordinator returned this plan for correction' : 'Previous Coordinator rejection' : 'Coordinator accepted this plan'}</b><p className="graduation-decision-note">{lastDecision.note}</p></div>}
      {message && <p className="graduation-success" role="status"><Check size={15}/>{message}</p>}
      {student.courseRecord.requirementWarnings?.length > 0 && <div className="form-error" role="alert"><b>Graduation requirements need review</b>{student.courseRecord.requirementWarnings.map(warning => <span key={warning}>{warning}</span>)}</div>}
      {busy && <p className="graduation-feedback" role="status">{action === 'submit' ? 'Submitting plan…' : action === 'validate' ? 'Checking plan…' : action === 'delete' ? 'Deleting draft…' : action === 'save' ? 'Saving your private draft…' : action === 'open' ? 'Opening saved draft…' : 'Loading your drafts…'}</p>}
      <form onSubmit={save}>
        <div className="graduation-fields">
          <div className="graduation-field"><label htmlFor="graduation-saved">Saved plans</label><div className="graduation-select"><select id="graduation-saved" disabled={busy} value={opened?._id || ''} onChange={event => { const id = event.target.value; if (id) leave(() => open(id)); else reset(); }}>
            <option value="">New draft</option>{drafts.map(draft => <option key={draft._id} value={draft._id}>{draft.academicYear} · {new Date(draft.createdAt).toLocaleString(undefined, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{draft.status !== 'Draft' ? ` · ${draft.status}` : ''}</option>)}
          </select><ChevronDown size={14}/></div></div>
          <div className="graduation-field"><label htmlFor="graduation-year">Academic year starts in</label><input id="graduation-year" type="number" min="2000" max="9998" required disabled={busy || readOnly} value={year} onChange={event => { setYear(event.target.value); setMessage(''); }}/><small>{year ? `${year}–${Number(year) + 1} academic year` : 'Enter a starting year.'}</small></div>
        </div>
        <div className="graduation-section-heading"><h4>Course placements</h4><button id="graduation-check-plan" className="subtle-button" type="button" disabled={busy || !year} onClick={checkPlan}><ShieldCheck size={14}/>Check plan</button></div>
        {editing && (addedCourses.length > 0 || removedCourses.length > 0) && <details id="graduation-course-changes" className="graduation-course-changes" tabIndex={-1}>
          <summary>Course list refreshed · {addedCourses.length} added · {removedCourses.length} removed</summary>
          {addedCourses.length > 0 && <p><b>Added:</b> {addedCourses.join(', ')}</p>}
          {removedCourses.length > 0 && <p><b>Removed:</b> {removedCourses.join(', ')}</p>}
        </details>}
        {validation && <section className="graduation-validation" aria-label="Plan validation">
          <div className="graduation-validation-heading"><p role="status"><b>{validation.valid ? 'Plan checks passed' : 'Plan needs attention'}</b></p><button type="button" className="icon-button" aria-label="Close plan check results" onClick={() => { setValidation(null); document.getElementById('graduation-check-plan')?.focus(); }}><X size={16}/></button></div>
          <div className="graduation-term-totals">{validation.terms.map(term => <div key={term.term}><b>{term.term}{term.year ? ` ${term.year}` : ''}</b><span>{term.totalHours === null ? 'Credit hours missing' : `${term.totalHours} credit hours`}{term.limit !== null ? ` · Limit ${term.limit}` : ' · Limit unavailable'}</span>{term.standardLimit != null && <span>Standard {term.standardLimit} + activated extra {term.activatedExtraHours || 0}</span>}</div>)}</div>
          {placementIssues.length > 0 && <details className="graduation-issue-group" open>
            <summary>Fix placements ({placementIssues.length})</summary>
            <ul className="graduation-issue-list">{placementIssues.map((issue,index) => <li key={`${issue.code}-${index}`}><span>{issue.message}</span>{issue.courseCode && shown.some(item => normalizeCode(item.courseCode) === normalizeCode(issue.courseCode)) && <button type="button" className="text-button" aria-label={`Edit placement for ${issue.courseCode}`} disabled={busy || submitted} onClick={() => goToCourse(issue.courseCode)}>Edit placement</button>}</li>)}</ul>
          </details>}
          {unassignedIssues.length > 0 && <details className="graduation-issue-group">
            <summary>Choose terms ({unassignedIssues.length} {unassignedIssues.length === 1 ? 'course' : 'courses'})</summary>
            <div className="graduation-unassigned-list">{unassignedIssues.map((issue,index) => <button key={`${issue.courseCode}-${index}`} type="button" className="text-button" disabled={busy || submitted} onClick={() => goToCourse(issue.courseCode)} aria-label={`Choose term for ${issue.courseCode}`}><b>{issue.courseCode}</b>{courseNames.get(normalizeCode(issue.courseCode)) && <span>{courseNames.get(normalizeCode(issue.courseCode))}</span>}</button>)}</div>
          </details>}
          {setupIssues.length > 0 && <details className="graduation-issue-group" open={setupIssues.length <= 4}>
            <summary>University setup ({setupIssues.length})</summary>
            <p className="graduation-setup-hint">Ask an Administrator to review these details.</p>
            <ul className="graduation-issue-list">{setupIssues.map((issue,index) => <li key={`${issue.code}-${index}`}>{issue.message}</li>)}</ul>
          </details>}
        </section>}
        <div className="student-table-wrap"><table className="student-table">
          <thead><tr><th>COURSE</th><th>PLANNED TERM</th></tr></thead>
          <tbody>{shown.map((assignment, index) => <tr key={assignment.courseCode}>
            <td><b>{assignment.courseCode}</b>{courseNames.get(normalizeCode(assignment.courseCode)) && <small className="graduation-course-name">{courseNames.get(normalizeCode(assignment.courseCode))}</small>}</td>
            <td>{readOnly ? <span className={`workflow-label ${assignment.term || approvedExitCode === normalizeCode(assignment.courseCode) ? 'green' : ''}`}>{assignment.term || (approvedExitCode === normalizeCode(assignment.courseCode) ? 'Exit exam (approved)' : 'Unassigned')}</span> : <div className="graduation-select"><select id={`graduation-course-${assignment.courseCode}`} aria-label={`Term for ${assignment.courseCode}`} disabled={busy} value={assignment.term || ''} onChange={event => { setMessage(''); setAssignments(current => current.map((item, i) => i === index ? { ...item, term: event.target.value || null } : item)); }}>
              <option value="">{approvedExitCode === normalizeCode(assignment.courseCode) ? 'Exit exam (approved)' : 'Unassigned'}</option>{['Winter', 'Spring', 'Summer'].map(term => <option key={term}>{term}</option>)}
            </select><ChevronDown size={14}/></div>}</td>
          </tr>)}</tbody>
        </table></div>
        {!shown.length && <div className="empty-state"><FileText size={22}/><b>No remaining courses</b><span>Review the student’s academic history to confirm completed courses.</span></div>}
        <div className="graduation-footer">
          {opened && <p>{submitted ? accepted ? 'Accepted · Read-only' : 'Submitted · Awaiting Coordinator review' : editing ? 'Editing draft' : needsCourseSync ? 'Course list refreshed · Edit and save before submitting' : 'Saved draft'}</p>}
          {submitted ? <button className="subtle-button" type="button" disabled={busy} onClick={reset}>New draft</button> : readOnly ? <>
            <button className="remove-button" type="button" disabled={busy} onClick={event => { event.preventDefault(); setError(null); setConfirmDelete(true); }}><Trash2 size={14}/>Delete draft</button>
            <button className="subtle-button" type="button" disabled={busy} onClick={reset}><Plus size={14}/>New draft</button>
            <button className="subtle-button" type="button" disabled={busy} onClick={beginEdit}><Pencil size={14}/>Edit draft</button>
            <button className="btn-primary" type="button" disabled={busy || needsCourseSync} onClick={event => { event.preventDefault(); setError(null); setConfirmSubmit(true); }}>Submit plan</button>
          </> : <>{editing && <button className="subtle-button" type="button" disabled={busy} onClick={cancelEdit}>Cancel</button>}<button className="btn-primary" type="submit" disabled={busy}><Save size={14}/>{busy && action === 'save' ? 'Saving…' : editing ? 'Save changes' : 'Save private draft'}</button></>}
        </div>
      </form>
      <ExitExamRequest key={student._id} studentId={student._id} academicYear={`${year}-${Number(year) + 1}`} planId={opened?._id} planUpdatedAt={opened?.updatedAt} planReady={Boolean(opened) && !editing && !needsCourseSync && !submitted}/>
      {createPortal(<dialog ref={submitDialog} className="modal graduation-delete-dialog" aria-labelledby="graduation-submit-title" aria-describedby="graduation-submit-description" onCancel={event => { event.preventDefault(); if (!busy) setConfirmSubmit(false); }}>
        <h2 id="graduation-submit-title">Submit graduation plan?</h2>
        <p id="graduation-submit-description">The plan will be checked and locked for Coordinator review. You cannot edit or delete it after submission.</p>
        <div className="graduation-delete-actions"><button type="button" className="subtle-button" autoFocus disabled={busy} onClick={() => setConfirmSubmit(false)}>Cancel</button><button type="button" className="btn-primary" disabled={busy} onClick={submitPlan}>{busy ? 'Submitting…' : 'Submit plan'}</button></div>
      </dialog>, document.body)}
      {createPortal(<dialog ref={discardDialog} className="modal graduation-delete-dialog" aria-labelledby="graduation-discard-title" aria-describedby="graduation-discard-description" onCancel={event => { event.preventDefault(); setConfirmDiscard(false); pendingLeave.current = null; }}>
        <h2 id="graduation-discard-title">Discard changes?</h2>
        <p id="graduation-discard-description">Your unsaved changes will be lost.</p>
        <div className="graduation-delete-actions"><button type="button" className="subtle-button" autoFocus onClick={() => { setConfirmDiscard(false); pendingLeave.current = null; }}>Keep editing</button><button type="button" className="danger-button" onClick={() => { const callback = pendingLeave.current; pendingLeave.current = null; setConfirmDiscard(false); callback?.(); }}>Discard changes</button></div>
      </dialog>, document.body)}
      {createPortal(<dialog ref={deleteDialog} className="modal graduation-delete-dialog" aria-labelledby="graduation-delete-title" aria-describedby="graduation-delete-description" onCancel={event => { event.preventDefault(); if (!busy) { setConfirmDelete(false); setError(null); } }}>
        <div className="modal-icon"><Trash2 size={18}/></div>
        <h2 id="graduation-delete-title">Delete draft?</h2>
        <p id="graduation-delete-description">The {opened?.academicYear} graduation draft will be permanently deleted.</p>
        {confirmDelete && error && <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span></div>}
        <div className="graduation-delete-actions"><button type="button" className="subtle-button" autoFocus disabled={busy} onClick={() => { setConfirmDelete(false); setError(null); }}>Cancel</button><button type="button" className="danger-button" disabled={busy} onClick={deleteDraft}>{busy ? 'Deleting…' : 'Delete draft'}</button></div>
      </dialog>, document.body)}
    </div>
  </div>;
}
