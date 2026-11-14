import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, LoaderCircle, ShieldCheck } from 'lucide-react';
import { request } from '../api.js';
import { useAuth } from '../hooks/useAuth.js';
import './graduation-drafts.css';

const dateLabel = value => value ? new Date(value).toLocaleString() : 'Not recorded';
const normalize = value => String(value || '').replace(/\s+/g, '').toUpperCase();

export default function SubmittedGraduationPlans({ studentId = '', onBack }) {
  const { user } = useAuth();
  const [page, setPage] = useState(1), [result, setResult] = useState(null);
  const [selectedId, setSelectedId] = useState(''), [plan, setPlan] = useState(null);
  const [listError, setListError] = useState(null), [detailError, setDetailError] = useState(null);
  const [loading, setLoading] = useState(true), [detailLoading, setDetailLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const base = '/graduation-plans/submitted';
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setListError(null); setResult(null);
    const query = new URLSearchParams({ page: String(page), ...(studentId ? { studentId } : {}) });
    request(`${base}?${query}`, { signal: controller.signal }).then(setResult)
      .catch(error => { if (error.name !== 'AbortError') setListError(error); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, studentId, attempt, user.id]);
  useEffect(() => {
    if (!selectedId) { setPlan(null); return; }
    const controller = new AbortController();
    setDetailLoading(true); setDetailError(null); setPlan(null);
    request(`${base}/${encodeURIComponent(selectedId)}`, { signal: controller.signal }).then(data => setPlan(data.plan))
      .catch(error => { if (error.name !== 'AbortError') setDetailError(error); })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selectedId, attempt, user.id]);
  const error = selectedId ? detailError : listError;
  const busy = selectedId ? detailLoading : loading;
  const rows = result?.plans || [];
  return <section className="advisor-panel graduation-drafts submitted-graduation-plans" aria-label="Submitted graduation plans" aria-busy={busy}>
    <div className="advisor-panel-head"><h3>Submitted graduation plans</h3><span className="graduation-privacy"><ShieldCheck size={13}/>Read-only</span></div>
    <div className="graduation-body">
      <div className="submitted-plan-heading">
        <p className="graduation-feedback">{user.role === 'COORDINATOR' ? 'All submitted plans are available for review. Private drafts are excluded.' : 'Only plans you submitted appear here. Your private drafts remain in Graduation drafts.'}</p>
        {selectedId ? <button type="button" className="subtle-button" onClick={() => setSelectedId('')}><ArrowLeft size={14}/>Back to submitted plans</button>
          : onBack && <button type="button" className="subtle-button" onClick={onBack}><ArrowLeft size={14}/>Advising students</button>}
      </div>
      {error && <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span><button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>}
      {busy ? <div className="empty-state" role="status"><LoaderCircle size={22}/><b>Loading submitted {selectedId ? 'plan' : 'plans'}</b></div>
        : !error && selectedId && plan ? <>
          <dl className="submitted-plan-summary">
            <div><dt>Student</dt><dd>{plan.student?.fullName || 'Student unavailable'}<small>{plan.student?.studentId || 'ID unavailable'}</small></dd></div>
            <div><dt>Submitting Advisor</dt><dd>{plan.advisor?.fullName || 'Advisor unavailable'}<small>{plan.advisor?.email}</small></dd></div>
            <div><dt>Academic year</dt><dd>{plan.academicYear}</dd></div>
            <div><dt>Status</dt><dd><span className="workflow-label green">{plan.status}</span></dd></div>
            <div><dt>Submitted</dt><dd>{dateLabel(plan.submittedAt)}</dd></div>
          </dl>
          {plan.terms.length > 0 && <div className="graduation-term-totals">{plan.terms.map(term => <div key={term.term}><b>{term.term} {term.year}</b><span>{term.totalHours == null ? 'Hours not recorded' : `${term.totalHours} credit hours`}{term.limit != null ? ` · Limit ${term.limit}` : ''}</span></div>)}</div>}
          <div className="student-table-wrap"><table className="student-table"><thead><tr><th>Course</th><th>Submitted placement</th></tr></thead><tbody>
            {plan.assignments.map(item => <tr key={item.courseCode}><td><b>{item.courseCode}</b><small className="graduation-course-name">{item.courseName || 'Course name unavailable'}</small></td><td>{item.term || (plan.exitExam && normalize(plan.exitExam.courseCode) === normalize(item.courseCode) ? 'Exit exam (approved)' : 'Unassigned')}</td></tr>)}
            {plan.exitExam && !plan.assignments.some(item => normalize(item.courseCode) === normalize(plan.exitExam.courseCode)) && <tr><td><b>{plan.exitExam.courseCode}</b><small className="graduation-course-name">{plan.exitExam.courseName}</small></td><td>Exit exam (approved)</td></tr>}
          </tbody></table></div>
          {!plan.assignments.length && !plan.exitExam && <p className="graduation-feedback">No course placements were recorded in this submitted plan.</p>}
          <p className="graduation-feedback">These are the saved submission details. This view does not edit or decide on the plan.</p>
        </> : !error && !selectedId ? <>
          {!rows.length ? <div className="empty-state"><FileText size={22}/><b>No submitted graduation plans</b><span>{user.role === 'ADVISOR' ? 'Submit one of your finalized plans to see it here.' : 'Submitted Advisor plans will appear here.'}</span></div>
            : <div className="student-table-wrap"><table className="student-table"><thead><tr><th>Student</th><th>Advisor</th><th>Year</th><th>Status</th><th>Submitted</th><th>Details</th></tr></thead><tbody>{rows.map(item => <tr key={item._id}>
              <td><b>{item.student?.fullName || 'Student unavailable'}</b><small className="graduation-course-name">{item.student?.studentId || 'ID unavailable'}</small></td>
              <td>{item.advisor?.fullName || 'Advisor unavailable'}</td><td>{item.academicYear}</td><td><span className="workflow-label green">{item.status}</span></td><td>{dateLabel(item.submittedAt)}</td>
              <td><button type="button" className="subtle-button" aria-label={`View submitted plan for ${item.student?.fullName || item.student?.studentId || 'student'}`} onClick={() => setSelectedId(item._id)}>View plan</button></td>
            </tr>)}</tbody></table></div>}
          {result && <div className="graduation-footer"><p>{result.total} submitted {result.total === 1 ? 'plan' : 'plans'} · Page {result.page} of {result.pages}</p><button type="button" className="subtle-button" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}><ChevronLeft size={14}/>Previous</button><button type="button" className="subtle-button" disabled={result.page >= result.pages} onClick={() => setPage(result.page + 1)}>Next<ChevronRight size={14}/></button></div>}
        </> : null}
    </div>
  </section>;
}
