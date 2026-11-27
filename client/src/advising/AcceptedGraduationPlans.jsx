import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, LoaderCircle, ShieldCheck } from 'lucide-react';
import { request } from '../api.js';
import { useAuth } from '../hooks/useAuth.js';
import './graduation-drafts.css';

const dateLabel = value => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'Not recorded';
const normalize = value => String(value || '').replace(/\s+/g, '').toUpperCase();
export default function AcceptedGraduationPlans({ initialRecordId = '' }) {
  const { user } = useAuth();
  const [page, setPage] = useState(1), [selectedId, setSelectedId] = useState(initialRecordId);
  const [data, setData] = useState(null), [error, setError] = useState(null), [attempt, setAttempt] = useState(0);
  const heading = useRef(null), planButtons = useRef(new Map()), returnToPlan = useRef(null);
  const base = '/graduation-plans/accepted';
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError(null);
    request(selectedId ? `${base}/${encodeURIComponent(selectedId)}` : `${base}?page=${page}`, { signal: controller.signal })
      .then(setData).catch(failure => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [page, selectedId, attempt, user.id]);
  useEffect(() => {
    if (selectedId) heading.current?.focus();
  }, [selectedId]);
  useEffect(() => {
    if (selectedId || !returnToPlan.current || (!data?.plans && !error)) return;
    (planButtons.current.get(returnToPlan.current) || heading.current)?.focus();
    returnToPlan.current = null;
  }, [selectedId, data, error]);
  const plan = data?.plan;
  const exitCode = normalize(plan?.exitExam?.courseCode);
  const placements = plan?.assignments.filter(item => normalize(item.courseCode) !== exitCode || item.term) || [];
  return <section className="advisor-panel graduation-drafts submitted-graduation-plans" aria-label="Accepted graduation plans" aria-busy={!data && !error}>
    <div className="advisor-panel-head"><h3 ref={heading} tabIndex={-1}>{selectedId ? 'Accepted graduation plan' : 'Accepted graduation plans'}</h3><span className="graduation-privacy"><ShieldCheck size={13}/>Read-only</span></div>
    <div className="graduation-body">
      <div className="submitted-plan-heading"><p className="graduation-feedback">Your graduation plans become available here after Coordinator acceptance.</p>{selectedId && <button type="button" className="subtle-button" onClick={() => { setData(null); setError(null); setSelectedId(''); }}><ArrowLeft size={14}/>Back to accepted plans</button>}</div>
      {error ? <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span><button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>
        : !data ? <div className="empty-state" role="status"><LoaderCircle size={22}/><b>Loading your accepted {selectedId ? 'plan' : 'plans'}</b></div>
        : plan ? <>
          <dl className="submitted-plan-summary"><div><dt>Academic year</dt><dd>{plan.academicYear}</dd></div><div><dt>Status</dt><dd><span className="workflow-label green">Accepted</span></dd></div><div><dt>Accepted (Cairo time)</dt><dd>{dateLabel(plan.acceptedAt)}</dd></div></dl>
          {plan.acceptanceNote && <div className="graduation-feedback"><b>Coordinator acceptance note</b><p className="graduation-decision-note">{plan.acceptanceNote}</p></div>}
          {['Winter', 'Spring', 'Summer', null].map(season => {
            const courses = placements.filter(item => item.term === season || (!season && !['Winter', 'Spring', 'Summer'].includes(item.term)));
            const totals = plan.terms.find(item => item.term === season);
            if (!season && !courses.length) return null;
            return <div key={season || 'unrecorded'}>
              <div className="submitted-plan-heading"><h4>{season || 'Placement not recorded'} {totals?.year || ''}</h4>{season && <span className="graduation-feedback">{totals?.totalHours == null ? 'Credit hours not recorded' : `${totals.totalHours} credit hours`}</span>}</div>
              {courses.length ? <div className="student-table-wrap"><table className="student-table"><thead><tr><th>Course code</th><th>Course name</th></tr></thead><tbody>{courses.map(item => <tr key={item.courseCode}><td><b>{item.courseCode}</b></td><td>{item.courseName || 'Course name unavailable'}</td></tr>)}</tbody></table></div> : <p className="graduation-feedback">No courses planned for this term.</p>}
            </div>;
          })}
          {plan.exitExam && <div className="graduation-feedback"><b>Approved exit exam</b><p>{plan.exitExam.courseCode} {plan.exitExam.courseName || ''}</p></div>}
          <p className="graduation-feedback">These are your accepted graduation placements. Contact your Advisor if you have questions about the plan.</p>
        </> : <>
          {!data.plans.length ? <div className="empty-state"><FileText size={22}/><b>No accepted graduation plan is available yet.</b><span>Contact your Advisor if you need an update on your graduation plan.</span></div>
            : <div className="student-table-wrap"><table className="student-table"><thead><tr><th>Academic year</th><th>Status</th><th>Accepted (Cairo time)</th><th>Details</th></tr></thead><tbody>{data.plans.map(item => <tr key={item._id}><td>{item.academicYear}</td><td><span className="workflow-label green">Accepted</span></td><td>{dateLabel(item.acceptedAt)}</td><td><button ref={element => { if (element) planButtons.current.set(item._id, element); else planButtons.current.delete(item._id); }} type="button" className="subtle-button" onClick={() => { returnToPlan.current = item._id; setSelectedId(item._id); }} aria-label={`View accepted ${item.academicYear} graduation plan`}>View plan</button></td></tr>)}</tbody></table></div>}
          <div className="graduation-footer"><p>{data.total} accepted {data.total === 1 ? 'plan' : 'plans'} · Page {data.page} of {data.pages}</p><button type="button" className="subtle-button" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}><ChevronLeft size={14}/>Previous</button><button type="button" className="subtle-button" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>Next<ChevronRight size={14}/></button></div>
        </>}
    </div>
  </section>;
}
