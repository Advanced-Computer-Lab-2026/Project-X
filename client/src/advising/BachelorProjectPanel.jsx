import React, { useEffect, useMemo, useReducer, useState } from 'react';
import { ClipboardCheck, LoaderCircle, RotateCcw, Save, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react';
import DataTable from '../components/ui/DataTable.jsx';
import { checkBachelorProject, getBachelorProject, removeBachelorProject, saveBachelorProject } from './api.js';
import { hasUnsavedChanges, initialPanelState, panelReducer, saveButtonState, selectionTotals } from './bachelorProjectState.js';
import './BachelorProjectPanel.css';

// FR60: an Advisor or Coordinator adds the Bachelor Project to an eligible student's draft, chooses Winter or Spring
// (independent of the draft's term) and up to 4 additional courses (max 2 Core, max 2 Humanities). The additional
// courses are submitted as a real extra-hours request: the Coordinator approves it and the student pays or defers it
// (Reqs 83-95) before the courses join the usable schedule.
//
// The panel keeps two things apart: the SAVED project and request (from the server, only replaced by a successful
// save) and the EDITED selection (the ticks on screen). Whenever they differ the selection is marked "Unsaved".

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

const tone = (value) => {
  if (['Approved', 'Paid', 'Settled', 'Deferred to Next Installment'].includes(value)) return 'workflow-label green';
  if (['Rejected', 'Failed', 'Cancelled', 'Refunded'].includes(value)) return 'account-label inactive';
  return 'workflow-label gold';
};
const Label = ({ value }) => <span className={tone(value)}><i/>{value}</span>;
// The curriculum's Total Hours supplies planning credit hours when the separate catalogue field is empty.
const creditCell = (course) => (Number(course.creditHours) > 0
  ? <b>{course.creditHours}</b>
  : <><span className="account-label inactive"><i/>Not set</span><span className="blocker-label">No credit hours or curriculum Total Hours in the catalogue</span></>);

// The new UI already removes hover and shows a not-allowed cursor on disabled buttons, but .btn-primary keeps its full
// colour; this panel only adds the faded look so a disabled Save is recognisable (scoped, no global CSS change).
const DISABLED_STYLE = { opacity: 0.45 };

export function SaveProjectButton({ state, busy, hasProject, alreadySaved = false, onSave }) {
  return (
    <button className="btn-primary" onClick={onSave} disabled={state.disabled} aria-disabled={state.disabled}
      style={state.disabled ? DISABLED_STYLE : undefined} title={state.reason || undefined}>
      {busy ? <LoaderCircle size={13}/> : <Save size={13}/>} {alreadySaved ? 'Already saved' : hasProject ? 'Save Bachelor Project' : 'Add Bachelor Project'}
    </button>
  );
}

function BachelorProjectPanel({ studentId, termId, reloadKey, onChanged }) {
  const [state, dispatch] = useReducer(panelReducer, initialPanelState);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const { view, saved, edited, error, notice } = state;

  useEffect(() => {
    if (!termId) return undefined;
    const controller = new AbortController();
    setLoadError(null);
    getBachelorProject(studentId, termId, controller.signal)
      .then((data) => dispatch({ type: 'loaded', view: data }))
      .catch((failure) => { if (failure.name !== 'AbortError') setLoadError(failure); });
    return () => controller.abort();
  }, [studentId, termId, reloadKey, attempt]);

  const season = edited?.season || '';
  const seasonInfo = view?.seasons?.[season] || null;
  // The picker shows only courses that the server currently permits for this student.
  const options = useMemo(() => seasonInfo?.candidates || [], [seasonInfo]);
  useEffect(() => { if (edited) dispatch({ type: 'prune', offeringIds: options.map((course) => course.offeringId) }); }, [options]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = edited?.offeringIds || [];
  const selected = options.filter((course) => chosen.includes(course.offeringId));
  const totals = selectionTotals(selected);
  const limits = view?.limits || { core: 2, humanities: 2, total: 4 };
  const overLimit = [
    totals.core > limits.core && `at most ${limits.core} Core courses`,
    totals.humanities > limits.humanities && `at most ${limits.humanities} Humanities courses`,
    totals.total > limits.total && `at most ${limits.total} additional courses`,
  ].filter(Boolean);
  const unsaved = hasUnsavedChanges(saved, edited);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await saveBachelorProject(studentId, termId, {
        season, additionalOfferingIds: chosen, graduatingWithinOneYear: Boolean(edited.graduatingWithinOneYear),
      });
      const message = {
        create: `Saved. An extra-hours request for ${data.project?.extraHoursRequest?.requestedHours ?? 0} h was submitted to the Coordinator.`,
        update: `Saved. The pending extra-hours request was updated to ${data.project?.extraHoursRequest?.requestedHours ?? 0} h.`,
        keep: 'Saved. The extra-hours request is unchanged.',
        none: 'Saved. No additional courses, so no extra-hours request is needed.',
      }[data.extraHoursAction] || 'Bachelor Project saved.';
      dispatch({ type: 'saveSucceeded', view: data, notice: message });
      onChanged?.();
    } catch (failure) {
      // Nothing was stored: keep the edits so they can be corrected; the saved project and request stay as they were.
      dispatch({ type: 'saveFailed', error: failure });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    try {
      dispatch({ type: 'saveSucceeded', view: await removeBachelorProject(studentId, termId), notice: 'Bachelor Project removed from the draft.' });
      onChanged?.();
    } catch (failure) {
      dispatch({ type: 'saveFailed', error: failure });
    } finally {
      setBusy(false);
    }
  };

  const runCheck = async () => {
    if (busy) return;
    setBusy(true);
    setChecking(true);
    dispatch({ type: 'checkStarted' });
    try {
      const result = await checkBachelorProject(studentId, termId, { season, additionalOfferingIds: chosen, graduatingWithinOneYear: Boolean(edited.graduatingWithinOneYear) });
      dispatch({ type: 'checked', result });
    } catch (failure) {
      dispatch({ type: 'checkFailed', error: failure });
    } finally {
      setChecking(false);
      setBusy(false);
    }
  };

  const head = (
    <div className="advisor-panel-head bachelor-project-heading">
      <div>
        <h3>Bachelor Project</h3>
        <p>Choose the project term and this student’s remaining courses. Up to {limits.core} Core and {limits.humanities} Humanities courses can accompany the project.</p>
      </div>
      <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {view?.project && <span className="workflow-label green"><i/>Saved · {view.project.season}</span>}
        {unsaved && <span className="workflow-label gold" role="status"><i/>Unsaved changes</span>}
      </span>
    </div>
  );

  if (loadError) {
    return <div className="advisor-panel" style={{ marginTop: 19 }}>{head}<StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={loadError.message} text={loadError.hint} action={<button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}/></div>;
  }
  if (!view) {
    return <div className="advisor-panel" style={{ marginTop: 19 }}>{head}<StatePanel icon={<LoaderCircle size={22}/>} title="Loading Bachelor Project" text="Checking eligibility, the project terms and the courses that can be added."/></div>;
  }

  const { eligibility, project, editable, probation } = view;
  const request = project?.extraHoursRequest || null;
  const requestClosed = Boolean(request && (request.coordinatorDecision === 'Rejected' || request.withdrawnAt || request.settlementStatus === 'Refunded'));
  const resubmit = Boolean(project?.additionalCourses.length && requestClosed);
  const requestLocked = request && request.coordinatorDecision === 'Approved' && !requestClosed;
  const disabled = !editable || busy;
  const canCheck = eligibility.eligible && season && seasonInfo?.academicTerm && !busy;
  const saveState = saveButtonState({
    editable, unsaved, requestMissing: project?.requestMissing, resubmit, eligible: eligibility.eligible, season,
    hasProjectTerm: Boolean(seasonInfo?.academicTerm), overLimit: overLimit.length > 0,
    probationWithCourses: Boolean(probation && chosen.length), busy, totals,
  });
  const selectionAlreadySaved = Boolean(project && !unsaved && !project.requestMissing && !resubmit);
  const savedTotals = selectionTotals(project?.additionalCourses || []);

  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      {head}

      <div className="bachelor-project-content">
        <p className="bachelor-project-eligibility" role="status">
          {eligibility.eligible
            ? <span className="workflow-label green"><i/>Eligible for the Bachelor Project</span>
            : <span className="account-label inactive"><i/>Not eligible for the Bachelor Project</span>}
          <span>{eligibility.reason}</span>
        </p>
        {!editable && (
          <p className="bachelor-project-note" role="status">{view.hasDraft ? `This schedule is ${view.draftStatus} and read-only.` : 'Create the draft first.'}</p>
        )}
      </div>

      {error && (
        <p className="api-error" role="alert">
          <b>Not saved: {error.message}</b><span>{error.hint}</span>
          <span>Your selection below is kept so you can correct it. The saved Bachelor Project and its extra-hours request were not changed.</span>
          <button className="text-button" onClick={() => dispatch({ type: 'dismissError' })}>Dismiss</button>
        </p>
      )}
      {notice && !error && <p className="bachelor-project-feedback" role="status">{notice}</p>}

      {eligibility.eligible && (
        <>
          <div className="bachelor-project-term" role="radiogroup" aria-label="Bachelor Project season">
            <strong>Project term</strong>
            {Object.entries(view.seasons).map(([value, info]) => (
              <label key={value} className={season === value ? 'selected' : ''}>
                <input type="radio" name={`bachelor-season-${studentId}`} value={value} checked={season === value} disabled={disabled || requestLocked} onChange={() => dispatch({ type: 'season', season: value })}/>
                <span>{value}<small>{info.academicTerm?.name || 'No term yet'}</small></span>
              </label>
            ))}
          </div>
          {seasonInfo?.note && <p className="bachelor-project-note" role="alert">{seasonInfo.note}</p>}

          <div className="bachelor-project-section-head"><div><h4>Courses with the project</h4><p>Only courses this student can take in the project term are shown: remaining Core or permitted Humanities courses from the current semester or earlier, with prerequisites met and an open offering.</p></div><span className="bachelor-project-count" aria-label="Selected course limits">{totals.core}/{limits.core} Core · {totals.humanities}/{limits.humanities} Humanities · {totals.extraHours} extra hours</span></div>
          {overLimit.length > 0 && <p className="bachelor-project-warning" role="alert">Too many courses selected: {overLimit.join(', ')}.</p>}
          {totals.missingCreditHours.length > 0 && (
            <p className="bachelor-project-warning" role="alert">Credit hours are missing for {totals.missingCreditHours.join(', ')}. You can check this selection, but it cannot be saved until the catalogue hours are set.</p>
          )}
          {probation && <p className="bachelor-project-note" role="status">On probation: the project can be added alone, without extra courses.</p>}
          {requestLocked && <p className="bachelor-project-note" role="status">The approved extra-hours request locks the term and course selection.</p>}

          <div className="student-table-wrap bachelor-project-table-wrap">
            {seasonInfo?.academicTerm && options.length === 0 ? (
              <StatePanel icon={<ShieldAlert size={22}/>} title="No additional courses available" text={`No remaining course with completed prerequisites has a suitable published offering in ${seasonInfo.academicTerm.name}. The project can still be added alone.`}/>
            ) : options.length > 0 && (
              <DataTable className="student-table" pageSize={20}>
                <thead><tr><th>SELECT</th><th>COURSE</th><th>TYPE</th><th>CREDIT HOURS</th></tr></thead>
                <tbody>
                  {options.map((course) => {
                    const rowDisabled = disabled || probation || requestLocked;
                    const rowSelected = chosen.includes(course.offeringId);
                    const toggle = () => dispatch({ type: 'toggle', offeringId: course.offeringId });
                    return <tr key={course.offeringId} className={`bachelor-project-course-row${rowSelected ? ' selected' : ''}`}
                      tabIndex={rowDisabled ? -1 : 0} aria-selected={rowSelected} aria-disabled={Boolean(rowDisabled)}
                      aria-label={`${course.courseCode}, ${course.courseName}, ${rowSelected ? 'selected' : 'not selected'}`}
                      onClick={(event) => { if (!rowDisabled && !event.target.closest('input')) toggle(); }}
                      onKeyDown={(event) => { if (!rowDisabled && event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); toggle(); } }}>
                      <td><input type="checkbox" aria-label={`Select ${course.courseCode}`}
                        disabled={rowDisabled}
                        title={Number(course.creditHours) > 0 ? undefined : 'No credit hours or curriculum Total Hours: you can check this selection, but cannot submit its extra-hours request yet.'}
                        checked={rowSelected} onChange={toggle}/></td>
                      <td><span className="date-label">{course.courseCode}</span><br/><b>{course.courseName}</b></td>
                      <td><span className="workflow-label"><i/>{course.category}</span></td>
                      <td>{creditCell(course)}</td>
                    </tr>;
                  })}
                </tbody>
              </DataTable>
            )}
          </div>

          {chosen.length > 0 && (
            <label className="bachelor-project-graduating">
              <input type="checkbox" checked={Boolean(edited.graduatingWithinOneYear)} disabled={disabled || requestLocked} onChange={(event) => dispatch({ type: 'graduating', value: event.target.checked })}/>
              Graduating within one year
              <span className="table-muted">This determines the extra-hours limit: 3 extra hours otherwise, up to 34 total hours when graduating within one year.</span>
            </label>
          )}
        </>
      )}

      {project && (
        <div className="bachelor-project-saved">
          <div className="bachelor-project-section-head"><div><h4>Saved Bachelor Project</h4><p>{project.academicTerm.name} · {project.additionalCourses.length ? project.additionalCourses.map((course) => course.courseCode).join(', ') : 'Project only, no extra courses'}</p></div><span className="workflow-label green"><i/>Saved</span></div>
          {request ? <div className="bachelor-project-saved-facts"><span><small>Extra hours</small><b>{request.requestedHours} h</b></span><span><small>Coordinator</small><Label value={request.coordinatorDecision}/></span><span><small>Settlement</small>{request.coordinatorDecision === 'Approved' ? <Label value={request.displayStatus}/> : <span>After approval</span>}</span><span><small>Courses usable</small><b>{project.additionalCoursesUsable ? 'Yes' : 'Not yet'}</b></span></div>
            : project.requestMissing ? <p className="bachelor-project-warning">No extra-hours request has been submitted yet for {savedTotals.extraHours} hours. Save to submit one.</p>
              : <p className="bachelor-project-note">No approval or payment is needed for the project alone.</p>}
          {project.blocker && <p className="bachelor-project-note" role="status">{project.blocker}</p>}
          {request?.responseNote && <p className="bachelor-project-note">Coordinator note: {request.responseNote}</p>}
        </div>
      )}

      {eligibility.eligible && (
        <div className="modal-buttons" style={{ padding: '12px 15px 15px' }}>
          {project && <button className="danger-button" onClick={remove} disabled={disabled}><Trash2 size={13}/> Remove project</button>}
          <button className="subtle-button" onClick={() => dispatch({ type: 'reset' })} disabled={busy || !unsaved} style={(busy || !unsaved) ? DISABLED_STYLE : undefined}><RotateCcw size={13}/> Reset to saved</button>
          <button className="subtle-button" onClick={runCheck} disabled={!canCheck} style={!canCheck ? DISABLED_STYLE : undefined} title="Runs every FR60 rule on the selection. Nothing is saved and no request is created."><ClipboardCheck size={13}/> {checking ? 'Checking…' : 'Check selection'}</button>
          <SaveProjectButton state={saveState} busy={busy} hasProject={Boolean(project)} alreadySaved={selectionAlreadySaved} onSave={save}/>
        </div>
      )}
      {eligibility.eligible && checking && <p className="bachelor-project-check-feedback" role="status">Checking the project term, selected courses, and extra-hours rules…</p>}
      {eligibility.eligible && !checking && state.check && (state.check.ok ? (
        state.check.result.financial.validated ? (
          <p className="bachelor-project-check-feedback valid" role="status">
            <b>{selectionAlreadySaved ? 'Checked: this selection is already saved.' : `Selection is valid for ${state.check.result.academicTerm.name}.`}</b>
            {selectionAlreadySaved
              ? (!editable ? ' This draft is read-only, so it cannot be changed.' : requestLocked ? ' The approved extra-hours request locks the saved selection.' : chosen.length === 0 ? ' No additional courses are selected. Select an eligible course above to make a change; Save becomes available when the selection meets the rules.' : ' Change a course or the project term to make a new selection; Save becomes available when it meets the rules.')
              : <> {state.check.result.financial.message} {state.check.result.financial.status === 'VALID' && ` ${state.check.result.financial.requestedHours} extra hours · EGP ${Number(state.check.result.financial.totalCost).toLocaleString('en-EG')}.`} Nothing was saved. You can now save this selection.</>}
          </p>
        ) : (
          <p className="bachelor-project-check-feedback invalid" role="alert"><b>Selection cannot be saved yet.</b> {state.check.result.financial.message} {state.check.result.financial.hint} Nothing was saved.</p>
        )
      ) : (
        <p className="bachelor-project-check-feedback invalid" role="alert"><b>Check failed.</b> {state.check.error.message} {state.check.error.hint} Nothing was saved.</p>
      ))}
      {eligibility.eligible && saveState.disabled && !busy && (
        <p className="schedule-help" role="status" style={{ padding: '0 15px 12px' }}><span className="blocker-label">{saveState.reason}</span></p>
      )}
    </div>
  );
}

export default BachelorProjectPanel;
