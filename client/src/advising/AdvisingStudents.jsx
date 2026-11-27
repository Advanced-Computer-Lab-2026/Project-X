import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, LoaderCircle, Search, ShieldCheck, SlidersHorizontal, TriangleAlert, X } from 'lucide-react';
import AdvisingDetails from './AdvisingDetails.jsx';
import SubmittedGraduationPlans from './SubmittedGraduationPlans.jsx';
import StaffSlotChangeRequests from './SlotChangeRequests.jsx';
import { StaffAdvisingRequests } from './AdvisingRequests.jsx';
import ExtraHoursRequests from './ExtraHoursRequests.jsx';
import ExtraHoursFinancialRecords from './ExtraHoursFinancialRecords.jsx';
import { getAdvisingStudentFilters, getAdvisingStudents } from './api.js';
import { dateLabel, initials, timeLabel, workflowTone } from './format.js';
import { useAuth } from '../hooks/useAuth.js';
import { getAcademicTerms } from '../api.js';
import { readTargetAcademicTermId, saveTargetAcademicTermId } from '../academicTermSelection.js';
import { defaultTermId } from '../scheduling/ProcessedSchedule.jsx';
import './advising-workspaces.css';

const emptyFilters = { advisor: '', major: '', advisingReason: '', workflowStatus: '', pendingRequestType: '' };
const pendingRequestLabel = (type) => (type === 'None' ? 'No pending request' : type);

function AdvisingStudents({ onBack, initialWorkspaceTab = 'students' }) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(emptyFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [options, setOptions] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(null);
  const [optionsError, setOptionsError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState(initialWorkspaceTab);
  // The schedule status and blocking step belong to one academic term (schedules are per term).
  const [terms, setTerms] = useState(null);
  const [termId, setTermId] = useState('');
  const [termsError, setTermsError] = useState(null);
  const { user } = useAuth();

  // Wait for the advisor to stop typing before asking the server.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    getAdvisingStudentFilters(controller.signal)
      .then((data) => { setOptions(data); setOptionsError(null); })
      .catch((error) => { if (error.name !== 'AbortError') setOptionsError(error); });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    let current = true;
    getAcademicTerms()
      .then((list) => {
        if (!current) return;
        setTerms(list); setTermsError(null);
        // Same shared target term as the student directory; otherwise the running, next or latest term.
        setTermId((previous) => previous || readTargetAcademicTermId(list) || defaultTermId(list));
      })
      .catch((error) => { if (current) setTermsError(error); });
    return () => { current = false; };
  }, [attempt]);

  const selectTerm = (nextId) => setTermId(saveTargetAcademicTermId(terms || [], nextId));

  useEffect(() => {
    // Reload when coming back from a student's details or the slot-change requests, where statuses may have changed.
    if (selectedId || activeWorkspaceTab !== 'students') return undefined;
    if (!termId) { setLoading(false); return undefined; }
    const controller = new AbortController();
    setLoading(true);
    getAdvisingStudents({ q: search, ...filters, academicTermId: termId }, controller.signal)
      .then((data) => { setResult(data); setListError(null); setLoading(false); })
      .catch((error) => { if (error.name !== 'AbortError') { setListError(error); setLoading(false); } });
    return () => controller.abort();
  }, [search, filters, termId, attempt, selectedId, activeWorkspaceTab]);

  const setFilter = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const clearFilters = () => { setQuery(''); setSearch(''); setFilters(emptyFilters); };
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const error = termsError || listError || optionsError;
  const noTerms = Array.isArray(terms) && terms.length === 0;
  const students = result?.students || [];

  const filterFields = options ? [
    ['advisor', 'All advisors', options.advisors.map((advisor) => [advisor._id, advisor.fullName])],
    ['major', 'All majors', options.majors.map((major) => [major, major])],
    ['advisingReason', 'All advising reasons', options.advisingReasons.map((reason) => [reason, reason])],
    ['workflowStatus', 'All schedule statuses', options.workflowStatuses.map((status) => [status, status])],
    ['pendingRequestType', 'All pending requests', options.pendingRequestTypes.map((type) => [type, pendingRequestLabel(type)])],
  ] : [];

  // The list keeps its search and filters while a student's details are open.
  if (selectedId) return <AdvisingDetails studentId={selectedId} initialTermId={termId} onBack={() => setSelectedId(null)}/>;

  return (
    <section className={`directory-section advising-workspaces${user?.role === 'ADMINISTRATOR' ? ' admin-advising-workspace' : ''}`} aria-labelledby="advising-title">
      <div className="section-heading">
        <div>
          <div className="eyebrow" aria-hidden="true">&nbsp;</div>
          <h2 id="advising-title">Advising students<span className="title-period">.</span></h2>
          <p>{activeWorkspaceTab === 'financial-records' ? 'Extra credit hours financial records' : 'Search every advising student, narrow the list, and see where each schedule is waiting.'}</p>
        </div>
        <div className="heading-actions">
          {['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR'].includes(user?.role) && <div className="academic-tabs advising-request-tabs" role="tablist" aria-label="Advising workspaces">
            <button type="button" role="tab" aria-selected={activeWorkspaceTab === 'students'} className={`subtle-button${activeWorkspaceTab === 'students' ? ' current' : ''}`} onClick={() => setActiveWorkspaceTab('students')}>Students</button>
            {['ADVISOR', 'COORDINATOR'].includes(user?.role) && <>
              <button type="button" role="tab" aria-selected={activeWorkspaceTab === 'graduation-plans'} className={`subtle-button${activeWorkspaceTab === 'graduation-plans' ? ' current' : ''}`} onClick={() => setActiveWorkspaceTab('graduation-plans')}>Submitted graduation plans</button>
              <button type="button" role="tab" aria-selected={activeWorkspaceTab === 'slots'} className={`subtle-button${activeWorkspaceTab === 'slots' ? ' current' : ''}`} onClick={() => setActiveWorkspaceTab('slots')}>Slot-change requests</button>
              <button type="button" role="tab" aria-selected={activeWorkspaceTab === 'requests'} className={`subtle-button${activeWorkspaceTab === 'requests' ? ' current' : ''}`} onClick={() => setActiveWorkspaceTab('requests')}>Course removal requests</button>
              <button type="button" role="tab" aria-selected={activeWorkspaceTab === 'extra-hours'} className={`subtle-button${activeWorkspaceTab === 'extra-hours' ? ' current' : ''}`} onClick={() => setActiveWorkspaceTab('extra-hours')}>Extra-hours requests</button>
            </>}
            {['COORDINATOR', 'ADMINISTRATOR'].includes(user?.role) && (
              <button type="button" role="tab" aria-selected={activeWorkspaceTab === 'financial-records'} className={`subtle-button${activeWorkspaceTab === 'financial-records' ? ' current' : ''}`} onClick={() => setActiveWorkspaceTab('financial-records')}>Extra credit hours financial records</button>
            )}
          </div>}
          {onBack && <button className="subtle-button" onClick={onBack}><ArrowLeft size={15}/>All students</button>}
        </div>
      </div>

      {activeWorkspaceTab === 'slots' && ['ADVISOR', 'COORDINATOR'].includes(user?.role) && (
        <StaffSlotChangeRequests onOpenStudent={(studentId) => { setActiveWorkspaceTab('students'); setSelectedId(studentId); }}/>
      )}
      {activeWorkspaceTab === 'requests' && ['ADVISOR', 'COORDINATOR'].includes(user?.role) && (
        <StaffAdvisingRequests onOpenStudent={(studentId) => { setActiveWorkspaceTab('students'); setSelectedId(studentId); }}/>
      )}
      {activeWorkspaceTab === 'extra-hours' && ['ADVISOR', 'COORDINATOR'].includes(user?.role) && (
        <ExtraHoursRequests onOpenStudent={(studentId) => { setActiveWorkspaceTab('students'); setSelectedId(studentId); }}/>
      )}
      {activeWorkspaceTab === 'graduation-plans' && ['ADVISOR', 'COORDINATOR'].includes(user?.role) && (
        <SubmittedGraduationPlans onBack={() => setActiveWorkspaceTab('students')}/>
        )}
      {activeWorkspaceTab === 'financial-records' && ['COORDINATOR', 'ADMINISTRATOR'].includes(user?.role) && (
        <ExtraHoursFinancialRecords onOpenStudent={(studentId) => { setActiveWorkspaceTab('students'); setSelectedId(studentId); }}/>
      )}
      {activeWorkspaceTab === 'students' && <>

      <div className="directory-panel">
        <div className="directory-toolbar">
          <label className="search-input">
            <Search size={16}/>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student ID, full name, or GUC email" aria-label="Search advising students"/>
            {query && <button type="button" className="text-button" aria-label="Clear search" onClick={() => { setQuery(''); setSearch(''); }}><X size={13}/></button>}
          </label>
          <div className="toolbar-side">
            <label className="filter-select-wrap">
              <span className="sr-only">Academic term</span>
              <select className="filter-select" aria-label="Academic term" value={termId} onChange={(event) => selectTerm(event.target.value)} disabled={!terms?.length}>
                {!terms?.length && <option value="">{terms ? 'No academic terms' : 'Loading terms…'}</option>}
                {(terms || []).map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
              </select>
              <ChevronDown size={12}/>
            </label>
            <span className="results-count">{result ? result.count : '—'} <span>results</span></span>
            <button className="filter-toggle" onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={15}/>Filters <ChevronDown size={13}/></button>
          </div>
        </div>

        <div className={`filterbar ${filtersOpen ? 'expanded' : ''}`}>
          <div className="filterbar-label">REFINE BY <span>{activeFilters || ''}</span></div>
          {filterFields.map(([key, label, choices]) => (
            <label className="filter-select-wrap" key={key}>
              <span className="sr-only">Filter by {label.replace('All ', '')}</span>
              <select className="filter-select" value={filters[key]} onChange={(event) => setFilter(key, event.target.value)}>
                <option value="">{label}</option>
                {choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
              <ChevronDown size={12}/>
            </label>
          ))}
          <button className="clear-filters" onClick={clearFilters} disabled={!activeFilters && !query}>Clear all</button>
        </div>

        <div className="student-table-wrap">
          {error ? (
            <div className="empty-state" role="alert">
              <TriangleAlert size={22}/>
              <b>{error.message}</b>
              <span>{error.hint}</span>
              <button className="text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
            </div>
          ) : noTerms ? (
            <div className="empty-state"><TriangleAlert size={22}/><b>No academic terms are available</b><span>Schedule statuses are shown per term. Ask the Coordinator to create an academic term.</span></div>
          ) : !result ? (
            <div className="empty-state" role="status"><LoaderCircle size={22}/><b>Loading advising students</b><span>Fetching the latest records.</span></div>
          ) : (
            <>
              <table className="student-table advising-students-table" aria-label="Advising students" aria-busy={loading}>
                <thead>
                  <tr><th scope="col">STUDENT</th><th scope="col">STUDENT ID</th><th scope="col">MAJOR · SEM.</th><th scope="col">ASSIGNED ADVISOR</th><th scope="col">ADVISING REASON</th><th scope="col">WORKFLOW STATUS</th><th scope="col">LAST UPDATE</th><th scope="col">DETAILS</th></tr>
                </thead>
                <tbody>
                  {students.map((student) => (
                    <tr key={student._id} onClick={() => setSelectedId(student._id)} tabIndex="0" onKeyDown={(event) => event.key === 'Enter' && setSelectedId(student._id)}>
                      <td><div className="person-cell"><span className={`student-avatar avatar-${student.major.toLowerCase()}`}>{initials(student.fullName)}</span><span><b>{student.fullName}</b><small>{student.email}</small></span></div></td>
                      <td><span className="date-label">{student.studentId}</span></td>
                      <td>{student.major} <span className="table-muted">·</span> {student.semester}</td>
                      <td>{student.advisor ? student.advisor.fullName : <span className="table-muted">Unassigned</span>}</td>
                      <td>{student.advisingReason}{student.pendingRequestType !== 'None' && <small className="blocker-label">Pending: {student.pendingRequestType}</small>}</td>
                      <td><span className={`workflow-label ${workflowTone(student.workflowStatus)}`}><i/>{student.workflowStatus}</span>{student.blockingStep && <small className="blocker-label">{student.blockingStep}</small>}</td>
                      <td>{student.updatedAt
                        ? <><span className="date-label">{dateLabel(student.updatedAt)}</span><small className="blocker-label">{timeLabel(student.updatedAt)}</small></>
                        : <span className="table-muted">—</span>}</td>
                      <td><button className="row-open" aria-label={`Open advising details for ${student.fullName}`} onClick={(event) => { event.stopPropagation(); setSelectedId(student._id); }}><ArrowRight size={15}/></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {students.length === 0 && (
                <div className="empty-state">
                  <Search size={22}/>
                  <b>No advising students match</b>
                  <span>Try another search or clear the filters.</span>
                  <button className="text-button" onClick={clearFilters}>Clear all</button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="table-footer">
          <span>{result && !error ? `Showing ${result.count} of ${result.total} advising students` : 'Advising students'}</span>
        </div>
      </div>
      <p className="status-disclaimer"><ShieldCheck size={14}/> Every advisor can see all advising students. Pick an advisor in the filters to show only their assigned students. Schedule statuses are for the selected academic term.</p>
        </>}
    </section>
  );
}

export default AdvisingStudents;
