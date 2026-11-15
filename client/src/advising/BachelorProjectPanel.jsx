import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, GraduationCap, LoaderCircle, Save, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react';
import { getBachelorProject, removeBachelorProject, saveBachelorProject } from './api.js';

// FR60: an Advisor or Coordinator adds the Bachelor Project to an eligible student's draft, chooses Winter or
// Spring, and may pick up to 4 additional courses (max 2 Core, max 2 Humanities). The additional courses are
// extra hours: they stay outside the usable schedule until the extra-hours request is approved and paid.

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

const statusLabel = (value) => {
  if (value === 'Approved' || value === 'Paid') return <span className="workflow-label green"><i/>{value}</span>;
  if (value === 'Rejected') return <span className="account-label inactive"><i/>{value}</span>;
  if (value === 'Not Required') return <span className="table-muted">{value}</span>;
  return <span className="workflow-label gold"><i/>{value}</span>;
};

function BachelorProjectPanel({ studentId, termId, reloadKey, onChanged }) {
  const [view, setView] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [season, setSeason] = useState('');
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');

  // Show the saved project, or the term's own season for a new one.
  const adopt = useCallback((data) => {
    setView(data);
    setSeason(data.project?.season || (data.seasons?.[data.academicTerm.season] ? data.academicTerm.season : ''));
    setChosen((data.project?.additionalCourses || []).map((course) => course.courseCode));
  }, []);

  useEffect(() => {
    if (!termId) return undefined;
    const controller = new AbortController();
    setView(null); setLoadError(null); setError(null);
    getBachelorProject(studentId, termId, controller.signal)
      .then(adopt)
      .catch((failure) => { if (failure.name !== 'AbortError') setLoadError(failure); });
    return () => controller.abort();
  }, [studentId, termId, reloadKey, attempt, adopt]);

  // Candidates come from the chosen season's own term. Saved courses stay selectable for their saved season.
  const seasonInfo = view?.seasons?.[season] || null;
  const options = useMemo(() => {
    const saved = view?.project?.season === season ? view.project.additionalCourses : [];
    const merged = new Map([...saved, ...(seasonInfo?.candidates || [])].map((course) => [course.courseCode, course]));
    return [...merged.values()].sort((a, b) => a.category.localeCompare(b.category) || a.courseCode.localeCompare(b.courseCode));
  }, [view, season, seasonInfo]);
  // Switching season drops courses that the other season's term does not offer.
  useEffect(() => { setChosen((current) => current.filter((code) => options.some((course) => course.courseCode === code))); }, [options]);

  const selected = options.filter((course) => chosen.includes(course.courseCode));
  const counts = {
    core: selected.filter((course) => course.category === 'Core').length,
    humanities: selected.filter((course) => course.category === 'Humanities').length,
    total: selected.length,
  };
  const limits = view?.limits || { core: 2, humanities: 2, total: 4 };
  const extraHours = selected.reduce((sum, course) => sum + (Number(course.creditHours) || 0), 0);
  const overLimit = [
    counts.core > limits.core && `at most ${limits.core} Core courses`,
    counts.humanities > limits.humanities && `at most ${limits.humanities} Humanities courses`,
    counts.total > limits.total && `at most ${limits.total} additional courses`,
  ].filter(Boolean);

  const toggle = (code) => setChosen((current) => (current.includes(code) ? current.filter((value) => value !== code) : [...current, code]));

  const run = async (call, message) => {
    if (busy) return;
    setBusy(true); setError(null); setNotice('');
    try {
      adopt(await call());
      setNotice(message);
      onChanged?.();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(() => saveBachelorProject(studentId, termId, season, chosen),
    chosen.length ? `Bachelor Project saved for ${season}. ${chosen.length} additional ${chosen.length === 1 ? 'course is' : 'courses are'} waiting for extra-hours approval and payment.`
      : `Bachelor Project saved for ${season}.`);
  const remove = () => run(() => removeBachelorProject(studentId, termId), 'Bachelor Project removed from the draft.');

  const head = (
    <div className="advisor-panel-head">
      <div>
        <h3>Bachelor Project</h3>
        <p>Add the project for Winter or Spring, with up to {limits.total} additional courses: at most {limits.core} Core and {limits.humanities} Humanities.</p>
      </div>
      {view?.project && <span className="workflow-label green"><i/>Added · {view.project.season}</span>}
    </div>
  );

  if (loadError) {
    return <div className="advisor-panel" style={{ marginTop: 19 }}>{head}<StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={loadError.message} text={loadError.hint} action={<button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}/></div>;
  }
  if (!view) {
    return <div className="advisor-panel" style={{ marginTop: 19 }}>{head}<StatePanel icon={<LoaderCircle size={22}/>} title="Loading Bachelor Project" text="Checking eligibility and the courses that can be added."/></div>;
  }

  const { eligibility, project, editable, probation } = view;
  const disabled = !editable || busy;
  const canSave = editable && eligibility.eligible && season && overLimit.length === 0 && !(probation && chosen.length) && !busy;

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
          <b>{error.message}</b><span>{error.hint}</span>
          <button className="text-button" onClick={() => setError(null)}>Dismiss</button>
        </p>
      )}
      {notice && <p className="schedule-help" role="status" style={{ padding: '0 15px' }}><span className="workflow-label green"><i/><CheckCircle2 size={11}/> {notice}</span></p>}

      {eligibility.eligible && (
        <>
          <div style={{ padding: '0 15px 12px', display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center' }} role="radiogroup" aria-label="Bachelor Project season">
            <span className="field-label">Taken in</span>
            {Object.entries(view.seasons).map(([value, info]) => (
              <label key={value} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="radio" name={`bachelor-season-${studentId}`} value={value} checked={season === value} disabled={disabled} onChange={() => setSeason(value)}/>
                {value}<span className="table-muted">{info.academicTerm ? ` (${info.academicTerm.name})` : ' (no term yet)'}</span>
              </label>
            ))}
          </div>
          {seasonInfo?.note && <p className="schedule-help" role="status" style={{ padding: '0 15px' }}><span className="workflow-label gold"><i/>{seasonInfo.note}</span><span className="blocker-label">The project can still be saved without additional courses.</span></p>}

          <section className="overview-strip" aria-label="Additional course counts" style={{ margin: '0 15px 12px' }}>
            <div className="overview-label"><GraduationCap size={16}/><span>ADDITIONAL<br/><b>With the project</b></span></div>
            <div className="stat"><span className="stat-value" style={counts.core > limits.core ? { color: 'var(--red)' } : undefined}>{counts.core}/{limits.core}</span><span className="stat-label">CORE</span></div>
            <div className="stat"><span className="stat-value" style={counts.humanities > limits.humanities ? { color: 'var(--red)' } : undefined}>{counts.humanities}/{limits.humanities}</span><span className="stat-label">HUMANITIES</span></div>
            <div className="stat"><span className="stat-value" style={counts.total > limits.total ? { color: 'var(--red)' } : undefined}>{counts.total}/{limits.total}</span><span className="stat-label">TOTAL</span></div>
            <div className="stat"><span className="stat-value">{extraHours}</span><span className="stat-label">EXTRA HOURS</span></div>
          </section>
          {overLimit.length > 0 && <p className="schedule-help" role="alert" style={{ padding: '0 15px' }}><span className="blocker-label" style={{ color: 'var(--red)' }}>Too many courses selected: {overLimit.join(', ')}.</span></p>}
          {probation && <p className="schedule-help" role="status" style={{ padding: '0 15px' }}><span className="workflow-label gold"><i/>On probation: the project can be added, but no additional courses (extra hours are never approved on probation).</span></p>}

          <div className="student-table-wrap">
            {options.length === 0 ? (
              <StatePanel icon={<ShieldAlert size={22}/>} title="No additional courses available" text="No published Core or Humanities course in the chosen season's term can be taken with the project. The project can still be added alone."/>
            ) : (
              <table className="student-table">
                <thead><tr><th></th><th>COURSE</th><th>CATEGORY</th><th>CREDIT HOURS</th></tr></thead>
                <tbody>
                  {options.map((course) => (
                    <tr key={course.courseCode} style={{ cursor: 'default' }}>
                      <td><input type="checkbox" aria-label={`Select ${course.courseCode}`} disabled={disabled || probation} checked={chosen.includes(course.courseCode)} onChange={() => toggle(course.courseCode)}/></td>
                      <td><span className="date-label">{course.courseCode}</span><br/><b>{course.courseName}</b></td>
                      <td><span className="workflow-label"><i/>{course.category}</span></td>
                      <td>{course.creditHours}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {project && (
        <div className="student-table-wrap" style={{ padding: '12px 15px 0' }}>
          <table className="student-table">
            <thead><tr><th>EXTRA HOURS</th><th>APPROVAL</th><th>PAYMENT</th><th>IN USABLE SCHEDULE</th></tr></thead>
            <tbody>
              <tr style={{ cursor: 'default' }}>
                <td><b>{project.extraHours.requestedHours} h</b></td>
                <td>{statusLabel(project.extraHours.approvalStatus)}</td>
                <td>{statusLabel(project.extraHours.paymentStatus)}</td>
                <td>{project.additionalCourses.length === 0 ? <span className="table-muted">No additional courses</span>
                  : project.additionalCoursesActive ? <span className="workflow-label green"><i/>Active</span>
                    : <><span className="workflow-label gold"><i/>Not yet</span>{project.blocker && <span className="blocker-label">{project.blocker}</span>}</>}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {eligibility.eligible && (
        <div className="modal-buttons" style={{ padding: '12px 15px 15px' }}>
          {project && <button className="danger-button" onClick={remove} disabled={disabled}><Trash2 size={13}/> Remove project</button>}
          <button className="btn-primary" onClick={save} disabled={!canSave}>
            {busy ? <LoaderCircle size={13}/> : <Save size={13}/>} {project ? 'Save Bachelor Project' : 'Add Bachelor Project'}
          </button>
        </div>
      )}
    </div>
  );
}

export default BachelorProjectPanel;
