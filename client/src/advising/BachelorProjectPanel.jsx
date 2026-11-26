import React, { useEffect, useMemo, useReducer, useState } from 'react';
import { CheckCircle2, ClipboardCheck, GraduationCap, LoaderCircle, RotateCcw, Save, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react';
import DataTable from '../components/ui/DataTable.jsx';
import { checkBachelorProject, getBachelorProject, removeBachelorProject, saveBachelorProject } from './api.js';
import { hasUnsavedChanges, initialPanelState, notFinanciallyValidated, panelReducer, saveButtonState, selectionTotals, submissionBlocked } from './bachelorProjectState.js';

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
// Official credit hours and contact hours are shown apart; contact hours are never shown as credit hours.
const creditCell = (course) => (Number(course.creditHours) > 0
  ? <b>{course.creditHours}</b>
  : <><span className="account-label inactive"><i/>Not set</span><span className="blocker-label">No official credit hours in the catalogue</span></>);
const contactCell = (course) => (course.contactHours ? `${course.contactHours} / week` : <span className="table-muted">—</span>);

// The new UI already removes hover and shows a not-allowed cursor on disabled buttons, but .btn-primary keeps its full
// colour; this panel only adds the faded look so a disabled Save is recognisable (scoped, no global CSS change).
const DISABLED_STYLE = { opacity: 0.45 };

export function SaveProjectButton({ state, busy, hasProject, onSave }) {
  return (
    <button className="btn-primary" onClick={onSave} disabled={state.disabled} aria-disabled={state.disabled}
      style={state.disabled ? DISABLED_STYLE : undefined} title={state.reason || undefined}>
      {busy ? <LoaderCircle size={13}/> : <Save size={13}/>} {hasProject ? 'Save Bachelor Project' : 'Add Bachelor Project'}
    </button>
  );
}

function BachelorProjectPanel({ studentId, termId, reloadKey, onChanged }) {
  const [state, dispatch] = useReducer(panelReducer, initialPanelState);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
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
  // Candidates come from the chosen season's term; the saved courses stay listed for their saved season.
  const options = useMemo(() => {
    const savedCourses = view?.project?.season === season ? view.project.additionalCourses : [];
    const merged = new Map([...savedCourses, ...(seasonInfo?.candidates || [])].map((course) => [course.offeringId, course]));
    return [...merged.values()].sort((a, b) => a.category.localeCompare(b.category) || a.courseCode.localeCompare(b.courseCode));
  }, [view, season, seasonInfo]);
  useEffect(() => { if (edited) dispatch({ type: 'prune', offeringIds: options.map((course) => course.offeringId) }); }, [options]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = edited?.offeringIds || [];
  const selected = options.filter((course) => chosen.includes(course.offeringId));
  const totals = selectionTotals(selected);
  const missingInList = options.filter((course) => !(Number(course.creditHours) > 0)).length;
  const limits = view?.limits || { core: 2, humanities: 2, total: 4 };
  const overLimit = [
    totals.core > limits.core && `at most ${limits.core} Core courses`,
    totals.humanities > limits.humanities && `at most ${limits.humanities} Humanities courses`,
    totals.total > limits.total && `at most ${limits.total} additional courses`,
  ].filter(Boolean);
  const unsaved = hasUnsavedChanges(saved, edited);
  const unvalidated = chosen.length > 0 && notFinanciallyValidated(totals);
  const blockedByMissingCreditsTop = submissionBlocked(totals, unsaved);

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
    try {
      const result = await checkBachelorProject(studentId, termId, { season, additionalOfferingIds: chosen, graduatingWithinOneYear: Boolean(edited.graduatingWithinOneYear) });
      dispatch({ type: 'checked', result });
    } catch (failure) {
      dispatch({ type: 'checkFailed', error: failure });
    } finally {
      setBusy(false);
    }
  };

  const head = (
    <div className="advisor-panel-head">
      <div>
        <h3>Bachelor Project</h3>
        <p>Take the project in Winter or Spring with up to {limits.total} additional courses: at most {limits.core} Core and {limits.humanities} Humanities. The additional courses are extra hours and need Coordinator approval and payment.</p>
      </div>
      <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {view?.project && <span className="workflow-label green"><i/>Saved · {view.project.season}</span>}
        {unsaved && <span className="workflow-label gold" role="status"><i/>Unsaved changes</span>}
        {unvalidated && <span className="account-label inactive" role="status"><i/>Not financially validated</span>}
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
  const requestLocked = request && request.coordinatorDecision === 'Approved';
  const disabled = !editable || busy;
  const blockedByMissingCredits = submissionBlocked(totals, unsaved);
  const canCheck = eligibility.eligible && season && seasonInfo?.academicTerm && !busy;
  const saveState = saveButtonState({
    editable, unsaved, requestMissing: project?.requestMissing, eligible: eligibility.eligible, season,
    hasProjectTerm: Boolean(seasonInfo?.academicTerm), overLimit: overLimit.length > 0,
    probationWithCourses: Boolean(probation && chosen.length), busy, totals,
  });
  const savedTotals = selectionTotals(project?.additionalCourses || []);

  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      {head}

      <div className="student-table-wrap" style={{ padding: '0 15px 12px' }}>
        <p className="schedule-help" role="status">
          {eligibility.eligible
            ? <span className="workflow-label green"><i/>Eligible for the Bachelor Project</span>
            : <span className="account-label inactive"><i/>Not eligible for the Bachelor Project</span>}
          <span className="blocker-label">{eligibility.reason}</span>
        </p>
        {!editable && (
          <p className="schedule-help" role="status"><span className="workflow-label gold"><i/>{view.hasDraft ? `This schedule is ${view.draftStatus} and read-only.` : 'Create the draft first.'}</span></p>
        )}
      </div>

      {error && (
        <p className="api-error" role="alert">
          <b>Not saved: {error.message}</b><span>{error.hint}</span>
          <span>Your selection below is kept so you can correct it. The saved Bachelor Project and its extra-hours request were not changed.</span>
          <button className="text-button" onClick={() => dispatch({ type: 'dismissError' })}>Dismiss</button>
        </p>
      )}
      {notice && !error && <p className="schedule-help" role="status" style={{ padding: '0 15px' }}><span className="workflow-label green"><i/><CheckCircle2 size={11}/> {notice}</span></p>}

      {eligibility.eligible && (
        <>
          <div style={{ padding: '0 15px 12px', display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center' }} role="radiogroup" aria-label="Bachelor Project season">
            <span className="field-label">Taken in</span>
            {Object.entries(view.seasons).map(([value, info]) => (
              <label key={value} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="radio" name={`bachelor-season-${studentId}`} value={value} checked={season === value} disabled={disabled || requestLocked} onChange={() => dispatch({ type: 'season', season: value })}/>
                {value}<span className="table-muted">{info.academicTerm ? ` (${info.academicTerm.name})` : ' (no term yet)'}</span>
              </label>
            ))}
          </div>
          {seasonInfo?.note && <p className="schedule-help" role="alert" style={{ padding: '0 15px' }}><span className="account-label inactive"><i/>{seasonInfo.note}</span></p>}

          <section className="overview-strip" aria-label={unsaved ? 'Unsaved selection counts' : 'Selection counts'} style={{ margin: '0 15px 12px' }}>
            <div className="overview-label"><GraduationCap size={16}/><span>{unsaved ? 'UNSAVED SELECTION' : 'SELECTION'}<br/><b>{unsaved ? 'Not submitted yet' : 'Matches the saved project'}</b></span></div>
            <div className="stat"><span className="stat-value" style={totals.core > limits.core ? { color: 'var(--red)' } : undefined}>{totals.core}/{limits.core}</span><span className="stat-label">CORE{unsaved ? ' · UNSAVED' : ''}</span></div>
            <div className="stat"><span className="stat-value" style={totals.humanities > limits.humanities ? { color: 'var(--red)' } : undefined}>{totals.humanities}/{limits.humanities}</span><span className="stat-label">HUMANITIES{unsaved ? ' · UNSAVED' : ''}</span></div>
            <div className="stat"><span className="stat-value" style={totals.total > limits.total ? { color: 'var(--red)' } : undefined}>{totals.total}/{limits.total}</span><span className="stat-label">TOTAL{unsaved ? ' · UNSAVED' : ''}</span></div>
            <div className="stat"><span className="stat-value">{totals.extraHours}</span><span className="stat-label">EXTRA CREDIT HOURS{unsaved ? ' · UNSAVED' : ''}{totals.missingCreditHours.length ? ` · ${totals.missingCreditHours.length} NOT SET` : ''}</span></div>
          </section>
          {overLimit.length > 0 && <p className="schedule-help" role="alert" style={{ padding: '0 15px' }}><span className="blocker-label" style={{ color: 'var(--red)' }}>Too many courses selected: {overLimit.join(', ')}.</span></p>}
          {state.check && (state.check.ok ? (
            <p className="schedule-help" role="status" style={{ padding: '0 15px' }}>
              <span className="workflow-label green"><i/>Check passed: course rules and limits OK ({state.check.result.counts.core} Core, {state.check.result.counts.humanities} Humanities, {state.check.result.counts.total} total in {state.check.result.academicTerm.name}). Nothing was saved.</span>
              <span className={state.check.result.financial.validated ? 'workflow-label green' : 'account-label inactive'}><i/>{state.check.result.financial.message}</span>
              {state.check.result.financial.hint && <span className="blocker-label">{state.check.result.financial.hint}</span>}
            </p>
          ) : (
            <p className="api-error" role="alert"><b>Check failed: {state.check.error.message}</b><span>{state.check.error.hint}</span><span>Nothing was saved.</span></p>
          ))}
          {missingInList > 0 && (
            <p className="schedule-help" role="status" style={{ padding: '0 15px' }}>
              <span className="workflow-label gold"><i/>{missingInList} of these courses {missingInList === 1 ? 'has' : 'have'} no official credit hours in the catalogue. Only weekly contact hours are recorded, and they are not used as credit hours or for the extra-hours price.</span>
              <span className="blocker-label">No extra-hours request can be submitted for such a course until the official credit hours (or an approved university policy) are available.</span>
            </p>
          )}
          {totals.missingCreditHours.length > 0 && (
            <p className="schedule-help" role="alert" style={{ padding: '0 15px' }}><span className="account-label inactive"><i/>Not financially validated. Selected without official credit hours: {totals.missingCreditHours.join(', ')}{totals.missingContactHours ? ` (${totals.missingContactHours} contact hours, not counted)` : ''}.</span>{blockedByMissingCreditsTop && <span className="blocker-label">Use Check selection to test the limits. Saving is blocked: no extra-hours request is created or changed for these courses.</span>}</p>
          )}
          {probation && <p className="schedule-help" role="status" style={{ padding: '0 15px' }}><span className="workflow-label gold"><i/>On probation: the project can be added, but no additional courses (extra hours are never approved on probation).</span></p>}
          {requestLocked && <p className="schedule-help" role="status" style={{ padding: '0 15px' }}><span className="workflow-label gold"><i/>The extra-hours request is approved, so the season and courses are locked.</span></p>}

          <div className="student-table-wrap">
            {seasonInfo?.academicTerm && options.length === 0 ? (
              <StatePanel icon={<ShieldAlert size={22}/>} title="No additional courses available" text={`No published Core or Humanities course in ${seasonInfo.academicTerm.name} can be taken with the project. The project can still be added alone.`}/>
            ) : options.length > 0 && (
              <DataTable className="student-table" pageSize={20}>
                <thead><tr><th></th><th>COURSE</th><th>CATEGORY</th><th>CREDIT HOURS</th><th>CONTACT HOURS</th><th>SEMESTER</th></tr></thead>
                <tbody>
                  {options.map((course) => (
                    <tr key={course.offeringId} style={{ cursor: 'default' }}>
                      <td><input type="checkbox" aria-label={`Select ${course.courseCode}`}
                        disabled={disabled || probation || requestLocked}
                        title={Number(course.creditHours) > 0 ? undefined : 'No official credit hours: can be selected to check the selection, but no extra-hours request can be submitted for it yet.'}
                        checked={chosen.includes(course.offeringId)} onChange={() => dispatch({ type: 'toggle', offeringId: course.offeringId })}/></td>
                      <td><span className="date-label">{course.courseCode}</span><br/><b>{course.courseName}</b></td>
                      <td><span className="workflow-label"><i/>{course.category}</span></td>
                      <td>{creditCell(course)}</td>
                      <td>{contactCell(course)}</td>
                      <td>{course.semester ?? <span className="table-muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            )}
          </div>

          {chosen.length > 0 && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 15px 0', fontSize: '0.85rem' }}>
              <input type="checkbox" checked={Boolean(edited.graduatingWithinOneYear)} disabled={disabled || requestLocked} onChange={(event) => dispatch({ type: 'graduating', value: event.target.checked })}/>
              Graduating within one year
              <span className="table-muted">(otherwise the extra-hours rules allow at most 3 extra hours; with it, up to 34 hours in total)</span>
            </label>
          )}
        </>
      )}

      {project && (
        <div className="student-table-wrap" style={{ padding: '12px 15px 0' }}>
          <div className="drawer-section-title spaced">SAVED BACHELOR PROJECT</div>
          <table className="student-table">
            <thead><tr><th>PROJECT TERM</th><th>SAVED COURSES</th><th>EXTRA HOURS</th><th>APPROVAL</th><th>PAYMENT</th><th>IN USABLE SCHEDULE</th></tr></thead>
            <tbody>
              <tr style={{ cursor: 'default' }}>
                <td><b>{project.academicTerm.name}</b><br/><span className="table-muted">{project.season}{project.graduatingWithinOneYear ? ' · graduating within one year' : ''}</span></td>
                <td>{project.additionalCourses.length ? project.additionalCourses.map((course) => course.courseCode).join(', ') : <span className="table-muted">None</span>}</td>
                <td>{request ? <b>{request.requestedHours} h</b> : project.requestMissing ? <b>Not submitted ({savedTotals.extraHours} credit h{savedTotals.missingCreditHours.length ? `; ${savedTotals.missingCreditHours.length} not set` : ""})</b> : <span className="table-muted">None</span>}</td>
                <td>{request ? <Label value={request.coordinatorDecision}/> : <span className="table-muted">{project.requestMissing ? 'No request yet' : 'Not required'}</span>}</td>
                <td>{request ? (request.coordinatorDecision === 'Approved' ? <Label value={request.displayStatus}/> : <span className="table-muted">After approval</span>) : <span className="table-muted">{project.requestMissing ? 'No request yet' : 'Not required'}</span>}</td>
                <td>{!request && !project.requestMissing ? <span className="table-muted">—</span>
                  : project.additionalCoursesUsable ? <span className="workflow-label green"><i/>Yes</span>
                    : <><span className="workflow-label gold"><i/>Not yet</span>{project.blocker && <span className="blocker-label">{project.blocker}</span>}</>}</td>
              </tr>
            </tbody>
          </table>
          {request?.responseNote && <p className="schedule-help"><span className="blocker-label">Coordinator note: {request.responseNote}</span></p>}
          {request && savedTotals.missingCreditHours.length > 0 && (
            <p className="schedule-help" role="status"><span className="workflow-label gold"><i/>This request was recorded earlier for {savedTotals.missingCreditHours.join(', ')}, which {savedTotals.missingCreditHours.length === 1 ? 'has' : 'have'} no official credit hours in the catalogue. Its hours and price are kept exactly as recorded and are not recalculated.</span></p>
          )}
        </div>
      )}

      {eligibility.eligible && (
        <div className="modal-buttons" style={{ padding: '12px 15px 15px' }}>
          {project && <button className="danger-button" onClick={remove} disabled={disabled}><Trash2 size={13}/> Remove project</button>}
          <button className="subtle-button" onClick={() => dispatch({ type: 'reset' })} disabled={busy || !unsaved} style={(busy || !unsaved) ? DISABLED_STYLE : undefined}><RotateCcw size={13}/> Reset to saved</button>
          <button className="subtle-button" onClick={runCheck} disabled={!canCheck} style={!canCheck ? DISABLED_STYLE : undefined} title="Runs every FR60 rule on the selection. Nothing is saved and no request is created."><ClipboardCheck size={13}/> Check selection</button>
          <SaveProjectButton state={saveState} busy={busy} hasProject={Boolean(project)} onSave={save}/>
        </div>
      )}
      {eligibility.eligible && saveState.disabled && !busy && (
        <p className="schedule-help" role="status" style={{ padding: '0 15px 12px' }}><span className="blocker-label">{saveState.reason}</span></p>
      )}
    </div>
  );
}

export default BachelorProjectPanel;
