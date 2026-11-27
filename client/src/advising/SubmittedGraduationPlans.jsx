import FilterToolbar from '../components/FilterToolbar.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, SlidersHorizontal, Search, X, FileText, LoaderCircle, ShieldCheck } from 'lucide-react';
import { request } from '../api.js';
import { useAuth } from '../hooks/useAuth.js';
import './graduation-drafts.css';
import GraduationPlanDecision from './GraduationPlanDecision.jsx';

const dateLabel = value => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'Not recorded';
const emptyFilters = { status: '', advisorId: '', submittedFrom: '', submittedTo: '' };
const normalize = value => String(value || '').replace(/\s+/g, '').toUpperCase();

export default function SubmittedGraduationPlans({ studentId = '', initialRecordId = '', onBack }) {
  const { user } = useAuth();
  const [page, setPage] = useState(1), [result, setResult] = useState(null);
  const [selectedId, setSelectedId] = useState(initialRecordId), [plan, setPlan] = useState(null);
  const [listError, setListError] = useState(null), [detailError, setDetailError] = useState(null);
  const [loading, setLoading] = useState(true), [detailLoading, setDetailLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filters, setFilters] = useState(emptyFilters);
  const [options, setOptions] = useState(null), [optionsError, setOptionsError] = useState(null);
  const [query, setQuery] = useState(''), [search, setSearch] = useState('');
  const [decision, setDecision] = useState(''), [decisionMessage, setDecisionMessage] = useState('');
  const [decisionRefreshReady, setDecisionRefreshReady] = useState(false);
  const heading = useRef(null), planButtons = useRef(new Map()), returnToPlan = useRef(null);
  const decisionConfirmation = useRef(null), pendingDecisionFocus = useRef(false);
  const coordinator = user.role === 'COORDINATOR';
  const activeFilters = coordinator ? Object.values(filters).filter(Boolean).length : 0;
  const changeFilter = (key, value) => { setFilters(current => ({ ...current, [key]: value })); setPage(1); };
  const clearFilters = () => { setFilters(emptyFilters); setQuery(''); setSearch(''); setPage(1); };
  const base = '/graduation-plans/submitted';
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(query.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setListError(null); setResult(null);
    const query = new URLSearchParams({ page: String(page), ...(studentId ? { studentId } : {}) });
    if (coordinator) Object.entries(filters).forEach(([key, value]) => { if (value) query.set(key, value); });
    if (coordinator && search) query.set('q', search);
    request(`${base}?${query}`, { signal: controller.signal }).then(setResult)
      .catch(error => { if (error.name !== 'AbortError') setListError(error); })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
          if (pendingDecisionFocus.current && !selectedId) setDecisionRefreshReady(true);
        }
      });
    return () => controller.abort();
  }, [page, studentId, attempt, user.id, coordinator, filters, search]);
  useEffect(() => {
    setOptions(null); setOptionsError(null);
    if (!coordinator) return;
    const controller = new AbortController();
    const query = new URLSearchParams(studentId ? { studentId } : {});
    request(`${base}/filter-options?${query}`, { signal: controller.signal }).then(setOptions)
      .catch(error => { if (error.name !== 'AbortError') setOptionsError(error); });
    return () => controller.abort();
  }, [coordinator, studentId, attempt, user.id]);
  useEffect(() => {
    if (!selectedId) { setPlan(null); return; }
    const controller = new AbortController();
    setDetailLoading(true); setDetailError(null); setPlan(null);
    request(`${base}/${encodeURIComponent(selectedId)}`, { signal: controller.signal }).then(data => setPlan(data.plan))
      .catch(error => { if (error.name !== 'AbortError') setDetailError(error); })
      .finally(() => {
        if (!controller.signal.aborted) {
          setDetailLoading(false);
          if (pendingDecisionFocus.current) setDecisionRefreshReady(true);
        }
      });
    return () => controller.abort();
  }, [selectedId, attempt, user.id]);
  useEffect(() => {
    if (selectedId) heading.current?.focus();
  }, [selectedId]);
  useEffect(() => {
    if (selectedId || loading || !returnToPlan.current) return;
    (planButtons.current.get(returnToPlan.current) || heading.current)?.focus();
    returnToPlan.current = null;
  }, [selectedId, loading, result]);
  useEffect(() => {
    if (!decisionRefreshReady || !pendingDecisionFocus.current || !decisionMessage) return;
    decisionConfirmation.current?.focus();
    pendingDecisionFocus.current = false;
  }, [decisionRefreshReady, decisionMessage]);
  const error = selectedId ? detailError : listError;
  const busy = selectedId ? detailLoading : loading;
  const rows = result?.plans || [];
  return <section className="advisor-panel graduation-drafts submitted-graduation-plans" aria-label="Submitted graduation plans" aria-busy={busy}>
    <div className="advisor-panel-head"><h3 ref={heading} tabIndex={-1}>{selectedId ? 'Submitted graduation plan' : 'Submitted graduation plans'}</h3><span className="graduation-privacy"><ShieldCheck size={13}/>{coordinator ? 'Coordinator review' : 'Read-only'}</span></div>
    <div className="graduation-body">
      <div className="submitted-plan-heading">
        <p className="graduation-feedback">{user.role === 'COORDINATOR' ? 'All submitted plans are available for review. Private drafts are excluded.' : 'Only plans you submitted appear here. Your private drafts remain in Graduation drafts.'}</p>
        {selectedId ? <button type="button" className="subtle-button" onClick={() => setSelectedId('')}><ArrowLeft size={14}/>Back to submitted plans</button>
          : onBack && <button type="button" className="subtle-button" onClick={onBack}><ArrowLeft size={14}/>Advising students</button>}
      </div>
      {decisionMessage && <p ref={decisionConfirmation} tabIndex={-1} className="graduation-success" role="status">{decisionMessage}</p>}
      {coordinator && !selectedId && <>
        <FilterToolbar label="Search and filter submitted plans"
          search={{ value: query, onChange: setQuery, onClear: () => { setQuery(''); setSearch(''); setPage(1); }, maxLength: 120, label: 'Search submitted plans by student ID, Advisor name or GUC email', placeholder: 'Search student ID, Advisor name or GUC email' }}
          definitions={[
            { key: 'status', label: 'Status', emptyLabel: 'All submitted statuses', options: options?.statuses || ['Submitted'] },
            { key: 'advisorId', label: 'Submitting Advisor', emptyLabel: 'All Advisors', disabled: !options, options: (options?.advisors || []).map(advisor => ({ value: advisor._id, label: (advisor.fullName || 'Advisor unavailable') + (advisor.email ? ' | ' + advisor.email : '') })) },
            { key: 'submittedFrom', label: 'Submitted from', type: 'date', max: filters.submittedTo || undefined, hint: 'Cairo date; includes this day.' },
            { key: 'submittedTo', label: 'Submitted to', type: 'date', min: filters.submittedFrom || undefined, hint: 'Cairo date; includes this day.' },
          ]} filters={filters} onChange={changeFilter} onClear={clearFilters} count={loading ? '…' : result?.total ?? '—'} countLabel="plans"/>
        {optionsError && <div className="form-error" role="alert"><b>{optionsError.message}</b><span>{optionsError.hint}</span><button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry Advisor choices</button></div>}
      </>}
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
          {plan.decision && <div className="graduation-feedback"><b>Accepted on {dateLabel(plan.decision.decidedAt)}</b><p className="graduation-decision-note">{plan.decision.note}</p></div>}
          <p className="graduation-feedback">These are the saved submission details. Course placements remain read-only.</p>
          {coordinator && plan.status === 'Submitted' && <div className="graduation-footer"><button type="button" className="subtle-button" onClick={() => { setDecisionMessage(''); setDecision('Accepted'); }}>Accept plan</button><button type="button" className="danger-button" onClick={() => { setDecisionMessage(''); setDecision('Rejected'); }}>Reject plan</button></div>}
        </> : !error && !selectedId ? <>
          {!rows.length ? <div className="empty-state"><FileText size={22}/><b>{activeFilters || search ? 'No plans match your search or filters' : 'No submitted graduation plans'}</b><span>{activeFilters || search ? 'Adjust your search or filters, or use Clear all to see submitted plans.' : user.role === 'ADVISOR' ? 'Submit one of your finalized plans to see it here.' : 'Submitted Advisor plans will appear here.'}</span></div>
            : <div className="student-table-wrap"><table className="student-table"><thead><tr><th>Student</th><th>Advisor</th><th>Year</th><th>Status</th><th>Submitted</th><th>Details</th></tr></thead><tbody>{rows.map(item => <tr key={item._id}>
              <td><b>{item.student?.fullName || 'Student unavailable'}</b><small className="graduation-course-name">{item.student?.studentId || 'ID unavailable'}</small></td>
              <td>{item.advisor?.fullName || 'Advisor unavailable'}</td><td>{item.academicYear}</td><td><span className="workflow-label green">{item.status}</span></td><td>{dateLabel(item.submittedAt)}</td>
              <td><button ref={element => { if (element) planButtons.current.set(item._id, element); else planButtons.current.delete(item._id); }} type="button" className="subtle-button" aria-label={`View submitted plan for ${item.student?.fullName || item.student?.studentId || 'student'}`} onClick={() => { returnToPlan.current = item._id; setSelectedId(item._id); }}>View plan</button></td>
            </tr>)}</tbody></table></div>}
          {result && <div className="graduation-footer"><p>{result.total} submitted {result.total === 1 ? 'plan' : 'plans'} · Page {result.page} of {result.pages}</p><button type="button" className="subtle-button" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}><ChevronLeft size={14}/>Previous</button><button type="button" className="subtle-button" disabled={result.page >= result.pages} onClick={() => setPage(result.page + 1)}>Next<ChevronRight size={14}/></button></div>}
        </> : null}
    </div>
    {decision && plan && <GraduationPlanDecision plan={plan} decision={decision} onClose={() => setDecision('')} onReload={() => { setDecision(''); setSelectedId(''); setAttempt(value => value + 1); }} onSaved={saved => { pendingDecisionFocus.current = true; setDecisionRefreshReady(false); setDecision(''); setDecisionMessage(saved === 'Accepted' ? 'Plan accepted. Its course placements remain read-only.' : 'Plan rejected and returned to its creating Advisor as a private draft.'); if (saved === 'Rejected') { returnToPlan.current = null; setSelectedId(''); } setAttempt(value => value + 1); }}/>}
  </section>;
}
