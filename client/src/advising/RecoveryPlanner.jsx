import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowRight, BookOpen, Check, CircleAlert, Clock3, LoaderCircle, Save, Send, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import {
  addSharedRecoveryPlanFeedback, deleteMyRecoveryPlan, getMyRecoveryAnalysis, getMyRecoveryPlans,
  getSharedRecoveryPlans, saveMyRecoveryPlan, shareMyRecoveryPlan,
} from './api.js';
import './recovery-planner.css';

const hourLabel = (value) => `${Number(value || 0).toLocaleString()} credit hours`;
const statusLabel = (status) => status === 'failed' ? 'Failed' : status === 'unattended' ? 'Unattended' : 'Remaining';
const makeRequestId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) throw new Error('This browser cannot safely identify a feedback retry. Update the browser and try again.');
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

function RecoveryError({ error, retry }) {
  return <div className="recovery-state recovery-state-error" role="alert"><CircleAlert size={20}/><div><b>{error.message}</b><p>{error.hint}</p></div>{retry && <button type="button" className="subtle-button" onClick={retry}>Retry</button>}</div>;
}

function RecoveryPlanCard({ plan, onShare, onDelete, busy }) {
  const terms = useMemo(() => {
    const groups = new Map();
    for (const item of plan.assignments || []) {
      const key = String(item.termId);
      if (!groups.has(key)) groups.set(key, { name: item.termName, courses: [] });
      groups.get(key).courses.push(item);
    }
    return [...groups.values()];
  }, [plan.assignments]);
  return <article className="recovery-saved-plan">
    <div className="recovery-panel-heading"><div><span className="recovery-kicker">SAVED {plan.completeness === 'Partial' ? 'PARTIAL ' : ''}RECOMMENDATION</span><h3>{plan.strategyLabel}</h3></div><span className={`recovery-status recovery-status-${plan.status.toLowerCase()}`}>{plan.status} · {plan.completeness || 'Complete'}</span></div>
    <p className="recovery-plan-meta">{plan.assignments?.length || 0} courses · saved {plan.createdAt ? new Date(plan.createdAt).toLocaleDateString() : 'just now'}</p>
    <div className="recovery-pathway">
      {terms.map((term) => <section className="recovery-term" key={term.name}><h4>{term.name}</h4><ul>{term.courses.map((course) => <li key={`${term.name}-${course.courseCode}`}><span><b>{course.courseCode}</b> · {course.courseName}</span><small>{hourLabel(course.creditHours)}</small></li>)}</ul></section>)}
    </div>
    {plan.unresolvedCourses?.length > 0 && <section className="recovery-blockers"><h4>Courses not yet placed</h4><ul>{plan.unresolvedCourses.map((course) => <li key={course.courseCode}><b>{course.courseCode}</b> · {course.reason}</li>)}</ul></section>}
    {plan.explanation?.length > 0 && <details className="recovery-limitations"><summary>Why these courses are placed this way</summary><ul>{plan.explanation.map((item) => <li key={item}>{item}</li>)}</ul></details>}
    {plan.sourceStatus !== 'Current' && <p className="recovery-warning" role="status">{plan.sourceStatus === 'Outdated' ? 'Academic records or offerings changed after this plan was saved. Generate a fresh plan before sharing.' : 'This saved plan predates source tracking and cannot be verified as current. Generate a fresh plan before sharing.'}</p>}
    {!!plan.feedback?.length && <section className="recovery-feedback"><h4>Advisor feedback</h4>{plan.feedback.map((item) => <blockquote key={item._id || item.createdAt}><p>{item.note}</p><footer>{item.advisorName} · {new Date(item.createdAt).toLocaleDateString()}</footer></blockquote>)}</section>}
    {plan.status === 'Draft' && <div className="recovery-action-row"><button type="button" className="recovery-primary" onClick={() => onShare(plan.id)} disabled={busy || plan.sourceStatus !== 'Current'}><Send size={16}/>{busy ? 'Sharing…' : 'Share with assigned advisor'}<ArrowRight size={16}/></button><button type="button" className="recovery-delete" onClick={() => onDelete(plan.id)} disabled={busy}><Trash2 size={15}/>Delete private plan</button></div>}
  </article>;
}

export function RecoveryPlanner() {
  const [analysis, setAnalysis] = useState(null), [plans, setPlans] = useState([]);
  const [selectedStrategy, setSelectedStrategy] = useState('fastest');
  const [projectedGpa, setProjectedGpa] = useState('');
  const [error, setError] = useState(null), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController(); setError(null); setAnalysis(null);
    Promise.all([getMyRecoveryAnalysis(controller.signal), getMyRecoveryPlans(controller.signal)])
      .then(([nextAnalysis, nextPlans]) => { setAnalysis(nextAnalysis); setPlans(nextPlans); setProjectedGpa(nextAnalysis.student.gpa == null ? '' : String(nextAnalysis.student.gpa));
        if (nextAnalysis.strategies?.length && !nextAnalysis.strategies.some((strategy) => strategy.id === selectedStrategy && ['found', 'partial'].includes(strategy.status))) setSelectedStrategy(nextAnalysis.strategies.find((strategy) => ['found', 'partial'].includes(strategy.status))?.id || nextAnalysis.strategies[0].id); })
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [attempt]);

  const activeStrategy = analysis?.strategies?.find((strategy) => strategy.id === selectedStrategy);
  const threshold = Number(analysis?.standingThreshold ?? 3.7);
  const simulatedStanding = projectedGpa.trim() !== '' && Number.isFinite(Number(projectedGpa)) && Number(projectedGpa) >= 0
    ? Number(projectedGpa) >= threshold ? 'Probation' : 'Good Academic Standing' : null;
  const save = async () => {
    if (!activeStrategy || !['found', 'partial'].includes(activeStrategy.status)) return;
    setBusy(true); setError(null);
    try { const saved = await saveMyRecoveryPlan(selectedStrategy); setPlans((current) => [saved, ...current]); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  const share = async (id) => {
    setBusy(true); setError(null);
    try { const saved = await shareMyRecoveryPlan(id); setPlans((current) => current.map((plan) => plan.id === id ? saved : plan)); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  const deletePlan = async (id) => {
    if (!globalThis.confirm?.('Delete this private, unshared recommendation?')) return;
    setBusy(true); setError(null);
    try { await deleteMyRecoveryPlan(id); setPlans((current) => current.filter((plan) => plan.id !== id)); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };

  if (error && !analysis) return <RecoveryError error={error} retry={() => setAttempt((value) => value + 1)}/>;
  if (!analysis) return <div className="recovery-state"><LoaderCircle size={20}/><span>Reviewing academic history, course rules and upcoming offerings…</span></div>;

  return <div className="recovery-planner">
    <header className="recovery-hero"><span className="recovery-kicker"><Sparkles size={14}/> PERSONALIZED ACADEMIC RECOVERY</span><h2>Build a clearer path forward<span>.</span></h2><p>Recommendations use your academic history, curriculum, prerequisites, configured course offerings and current credit-hour rules.</p><div className="recovery-student-line"><b>{analysis.student.name}</b><span>{analysis.student.studentId}</span><span>{analysis.student.major} · Semester {analysis.student.semester}</span><span>{analysis.student.gpa == null ? 'GPA unavailable' : `GPA ${analysis.student.gpa.toFixed(2)}`} · {analysis.student.standing || 'Standing unavailable'}</span><span>{analysis.summary.completedCreditHours} completed credit hours{analysis.completedCreditHoursComplete === false ? ' · some history hours unavailable' : ''}</span><span>Advisor: {analysis.student.advisor?.name || 'Not assigned'}</span></div></header>
    {error && <RecoveryError error={error} retry={() => setAttempt((value) => value + 1)}/>}
    <section className="recovery-metrics" aria-label="Academic recovery summary">
      <div><small>FAILED</small><b>{analysis.summary.failed}</b></div><div><small>UNATTENDED</small><b>{analysis.summary.unattended}</b></div><div><small>REMAINING</small><b>{analysis.summary.remaining}</b></div><div><small>BLOCKED BY PREREQUISITES</small><b>{analysis.summary.blocked}</b></div>
    </section>

    <div className="recovery-columns">
      <section className="recovery-panel"><div className="recovery-panel-heading"><div><span className="recovery-kicker">ACADEMIC REVIEW</span><h3>Courses to recover</h3></div><BookOpen size={19}/></div>
        {analysis.courses.length ? <div className="recovery-course-list">{analysis.courses.map((course) => <article className="recovery-course" key={course.code}><div><b>{course.code}</b><span>{course.name}</span></div><span className={`recovery-course-status recovery-course-${course.status}`}>{statusLabel(course.status)}</span><small>{course.creditHours ? hourLabel(course.creditHours) : 'Hours need confirmation'}</small></article>)}</div>
          : <p className="recovery-empty">No unpassed required courses were found in the current catalogue and history.</p>}
      </section>
      <section className="recovery-panel"><div className="recovery-panel-heading"><div><span className="recovery-kicker">PREREQUISITE MAP</span><h3>What unlocks what</h3></div><Activity size={19}/></div>
        {analysis.graph.length ? <div className="recovery-graph-list">{analysis.graph.map((node) => <article key={node.courseCode}><span className="recovery-node-dot"/><div><b>{node.courseCode}</b><span>{node.courseName}</span>{node.prerequisites.length > 0 && <small>Requires: {node.prerequisites.join(', ')}</small>}</div>{node.blocked && <span className="recovery-blocked">Blocked</span>}</article>)}</div>
          : <p className="recovery-empty">No outstanding courses need prerequisite sequencing.</p>}
        {analysis.blocked.map((item) => <p className="recovery-block-reason" key={item.courseCode}><b>{item.courseCode}</b> waits for {item.blockedBy.join(', ')} to be completed first.</p>)}
      </section>
    </div>
    {(analysis.completedCourses?.length > 0 || analysis.currentCourses?.length > 0) && <section className="recovery-panel"><div className="recovery-panel-heading"><div><span className="recovery-kicker">COURSE HISTORY</span><h3>Completed and scheduled work</h3></div><span className="recovery-count">{analysis.summary.completedCreditHours} completed hours</span></div>{analysis.currentCourses?.length > 0 && <><h4>Already scheduled · not treated as completed</h4><ul className="recovery-history-list">{analysis.currentCourses.map((course, index) => <li key={`${course.termId}-${course.courseCode}-${index}`}><b>{course.courseCode}</b><span>{course.courseName}</span><small>{course.termName} · {course.scheduleStatus} · {course.creditHours ? hourLabel(course.creditHours) : 'Hours unavailable'}</small></li>)}</ul></>}{analysis.completedCourses?.length > 0 && <details className="recovery-limitations"><summary>Completed courses ({analysis.completedCourses.length})</summary><ul>{analysis.completedCourses.map((course) => <li key={course.code}><b>{course.code}</b> · {course.name} · {course.creditHours ? hourLabel(course.creditHours) : 'Hours unavailable'}</li>)}</ul></details>}{analysis.bachelorProjectEligibility && <p className="recovery-help">Bachelor Project: {analysis.bachelorProjectEligibility.eligible ? 'eligible under current course-history rules' : 'not confirmed'} — {analysis.bachelorProjectEligibility.reason}</p>}</section>}

    <section className="recovery-panel recovery-strategies"><div className="recovery-panel-heading"><div><span className="recovery-kicker">CONSTRAINT-BASED OPTIONS</span><h3>Compare recovery approaches</h3></div><ShieldCheck size={19}/></div>
      <p className="recovery-help">Every generated pathway respects prerequisite order, configured open offerings with remaining seats, and the existing credit-hour allowance.</p>
      <div className="recovery-strategy-grid">{analysis.strategies.map((strategy) => <button type="button" key={strategy.id} className={`recovery-strategy ${selectedStrategy === strategy.id ? 'is-selected' : ''}`} onClick={() => setSelectedStrategy(strategy.id)} aria-pressed={selectedStrategy === strategy.id}>
        <span className="recovery-strategy-top"><b>{strategy.label}</b>{['found', 'partial'].includes(strategy.status) ? <Check size={17}/> : <CircleAlert size={17}/>}</span><span>{strategy.description}</span>
        {strategy.status === 'found' ? <small>{strategy.termsUsed}-term planning horizon · {strategy.assignments.length} courses{strategy.searchComplete ? '' : ' · complete path found; optimality not confirmed'}</small> : strategy.status === 'partial' ? <small>{strategy.assignments.length} courses placed · {strategy.unresolvedCourses?.length || 0} unresolved{strategy.searchBudgetExhausted ? ' · search budget reached; this is not the best-path guarantee' : ''}</small> : <small>{strategy.status === 'limit' ? 'Search limit reached; result is inconclusive.' : strategy.status === 'invalid' ? strategy.message : 'No course could be placed safely under current offerings and limits.'}</small>}
      </button>)}</div>
      {activeStrategy && ['found', 'partial'].includes(activeStrategy.status) && <><div className="recovery-pathway">{activeStrategy.termLoads.map((term) => <section className="recovery-term" key={term.termId}><div className="recovery-term-heading"><h4>{term.termName}</h4><span>{term.creditHours} / {term.creditLimit} hours</span></div>{term.currentCourses?.length > 0 && <p className="recovery-help">Already scheduled: {term.currentCourses.join(', ')}</p>}<ul>{activeStrategy.assignments.filter((item) => String(item.termId) === String(term.termId)).map((course) => <li key={`${term.termId}-${course.courseCode}`}><span><b>{course.courseCode}</b> · {course.courseName}</span><small>{hourLabel(course.creditHours)}</small></li>)}</ul></section>)}</div>{activeStrategy.unresolvedCourses?.length > 0 && <section className="recovery-blockers"><h4>Not placed</h4><ul>{activeStrategy.unresolvedCourses.map((course) => <li key={course.courseCode}><b>{course.courseCode}</b> · {course.reason}</li>)}</ul></section>}</>}
      <div className="recovery-action-row"><span>Recommendations are advisory; your academic record and formal plans remain unchanged.</span><button type="button" className="recovery-primary" onClick={save} disabled={busy || !['found', 'partial'].includes(activeStrategy?.status)}><Save size={16}/>{busy ? 'Saving…' : activeStrategy?.status === 'partial' ? 'Save partial recommendation' : 'Save recommendation'}</button></div>
    </section>

    <section className="recovery-panel recovery-simulation"><div className="recovery-panel-heading"><div><span className="recovery-kicker">HYPOTHETICAL ONLY</span><h3>Standing scenario</h3></div><Activity size={19}/></div><p className="recovery-help">Enter a possible official GPA to see the standing classification under the approved {threshold.toFixed(2)} threshold. This is not a calculated GPA and does not update your record.</p><label>Hypothetical official GPA<input type="number" min="0" step="0.01" value={projectedGpa} onChange={(event) => setProjectedGpa(event.target.value)} placeholder="e.g. 3.65"/></label>{simulatedStanding && <div className="recovery-scenario-result"><span>Standing at {Number(projectedGpa).toFixed(2)}</span><b>{simulatedStanding}</b></div>}</section>

    {analysis.planningLimitations.length > 0 && <details className="recovery-limitations"><summary><CircleAlert size={16}/> Assumptions and data limits</summary><ul>{analysis.planningLimitations.map((item) => <li key={item}>{item}</li>)}</ul></details>}

    <section className="recovery-panel"><div className="recovery-panel-heading"><div><span className="recovery-kicker">PRIVATE UNTIL SHARED</span><h3>Saved recommendations</h3></div><span className="recovery-count">{plans.length} {plans.length === 1 ? 'plan' : 'plans'}</span></div>{plans.length ? <div className="recovery-saved-list">{plans.map((plan) => <RecoveryPlanCard key={plan.id} plan={plan} onShare={share} onDelete={deletePlan} busy={busy}/>)}</div> : <p className="recovery-empty">Save an approach to return to it or share it with your assigned Advisor.</p>}</section>
  </div>;
}

export function RecoveryPlanInbox() {
  const [plans, setPlans] = useState(null), [error, setError] = useState(null), [note, setNote] = useState({}), [busyId, setBusyId] = useState('');
  const [feedbackRequest, setFeedbackRequest] = useState({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { const controller = new AbortController(); setError(null); getSharedRecoveryPlans(controller.signal).then(setPlans).catch((failure) => { if (failure.name !== 'AbortError') setError(failure); }); return () => controller.abort(); }, [attempt]);
  const submitFeedback = async (planId) => {
    setBusyId(planId); setError(null);
    const text = (note[planId] || '').trim();
    let requestId = feedbackRequest[planId]?.note === text ? feedbackRequest[planId].id : null;
    try {
      requestId ||= makeRequestId();
      setFeedbackRequest((value) => ({ ...value, [planId]: { note: text, id: requestId } }));
      await addSharedRecoveryPlanFeedback(planId, text, requestId);
      setNote((value) => ({ ...value, [planId]: '' }));
      setFeedbackRequest((value) => { const next = { ...value }; delete next[planId]; return next; });
      setAttempt((value) => value + 1);
    }
    catch (failure) { setError(failure); }
    finally { setBusyId(''); }
  };
  if (error && !plans) return <RecoveryError error={error} retry={() => setAttempt((value) => value + 1)}/>;
  if (!plans) return <div className="recovery-state"><LoaderCircle size={20}/> Loading plans shared by your advising students…</div>;
  return <div className="recovery-planner recovery-inbox"><header className="recovery-hero"><span className="recovery-kicker"><ShieldCheck size={14}/> ADVISOR WORKSPACE</span><h2>Recovery plans for review<span>.</span></h2><p>Only recommendations shared by students currently assigned to you are shown.</p></header>{error && <RecoveryError error={error} retry={() => setAttempt((value) => value + 1)}/>} {!plans.length ? <div className="recovery-empty-panel"><BookOpen size={22}/><b>No shared plans yet</b><span>When an advising student shares a recommendation, it will appear here.</span></div> : <div className="recovery-saved-list">{plans.map((plan) => <article className="recovery-saved-plan" key={plan.id}><div className="recovery-panel-heading"><div><span className="recovery-kicker">{plan.student?.studentId} · {plan.student?.major} · SEMESTER {plan.student?.semester}</span><h3>{plan.student?.name}</h3></div><span className={`recovery-status recovery-status-${plan.status.toLowerCase()}`}>{plan.status}</span></div><p className="recovery-plan-meta">{plan.strategyLabel} · {plan.assignments.length} courses</p><div className="recovery-pathway">{[...new Map(plan.assignments.map((item) => [String(item.termId), { name: item.termName, courses: plan.assignments.filter((course) => String(course.termId) === String(item.termId)) }])).values()].map((term) => <section className="recovery-term" key={term.name}><h4>{term.name}</h4><ul>{term.courses.map((course) => <li key={`${term.name}-${course.courseCode}`}><span><b>{course.courseCode}</b> · {course.courseName}</span><small>{hourLabel(course.creditHours)}</small></li>)}</ul></section>)}</div>{plan.unresolvedCourses?.length > 0 && <section className="recovery-blockers"><h4>Courses not yet placed</h4><ul>{plan.unresolvedCourses.map((course) => <li key={course.courseCode}><b>{course.courseCode}</b> · {course.reason}</li>)}</ul></section>}{plan.explanation?.length > 0 && <details className="recovery-limitations"><summary>Why these courses are placed this way</summary><ul>{plan.explanation.map((item) => <li key={item}>{item}</li>)}</ul></details>}{plan.limitations?.length > 0 && <details className="recovery-limitations"><summary>Planning assumptions</summary><ul>{plan.limitations.map((item) => <li key={item}>{item}</li>)}</ul></details>}{plan.feedback?.length > 0 && <section className="recovery-feedback"><h4>Previous feedback</h4>{plan.feedback.map((item) => <blockquote key={item._id}><p>{item.note}</p><footer>{item.advisorName} · {new Date(item.createdAt).toLocaleDateString()}</footer></blockquote>)}</section>}<label className="recovery-feedback-field">Advisor feedback<textarea rows="3" maxLength="2000" value={note[plan.id] || ''} onChange={(event) => { const text = event.target.value; setNote((value) => ({ ...value, [plan.id]: text })); if (feedbackRequest[plan.id]?.note !== text.trim()) setFeedbackRequest((value) => { const next = { ...value }; delete next[plan.id]; return next; }); }} placeholder="Share a clear next step or an academic constraint to review."/></label><button type="button" className="recovery-primary" disabled={busyId === plan.id || !(note[plan.id] || '').trim()} onClick={() => submitFeedback(plan.id)}><Send size={16}/>{busyId === plan.id ? 'Sending…' : 'Send feedback'}<ArrowRight size={16}/></button></article>)}</div>}</div>;
}
