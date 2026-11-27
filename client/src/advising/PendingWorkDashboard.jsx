import React, { useEffect, useState } from 'react';
import { Activity, ArrowRight, ClipboardList, ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import { request } from '../api.js';
import { dateLabel, timeLabel } from './format.js';
import './pendingWorkDashboard.css';

const PAGE_SIZE = 25;
const GROUP_OPTIONS = [
  ['studentType', 'Student type'], ['requestType', 'Request type'], ['advisor', 'Assigned Advisor'],
];

export function requirePage(result, totalField, expectedTermPage) {
  if (!result || !Number.isInteger(result.page) || !Number.isInteger(result[totalField]) || !Array.isArray(result.groups)
    || (expectedTermPage && (result.academicTerm?.id !== expectedTermPage.termId
      || result.groupBy !== expectedTermPage.groupBy || result.page !== expectedTermPage.page))) {
    throw new Error('The pending-work response was incomplete. Try again.');
  }
  return result;
}

export function currentTermPage(data, termId, groupBy, page) {
  return data?.academicTerm?.id === termId && data.groupBy === groupBy && data.page === page ? data : null;
}

export default function PendingWorkDashboard({ terms = [], termId = '', onTermChange, onOpenStudent }) {
  const [groupBy, setGroupBy] = useState('studentType');
  const [page, setPage] = useState(1);
  const [loadedData, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [formalGroupBy, setFormalGroupBy] = useState('studentType');
  const [formalPage, setFormalPage] = useState(1);
  const [formalYear, setFormalYear] = useState('');
  const [formalData, setFormalData] = useState(null);
  const [formalLoading, setFormalLoading] = useState(true);
  const [formalError, setFormalError] = useState('');
  const [formalAttempt, setFormalAttempt] = useState(0);
  const [legacyGroupBy, setLegacyGroupBy] = useState('studentType');
  const [legacyPage, setLegacyPage] = useState(1);
  const [legacyData, setLegacyData] = useState(null);
  const [legacyLoading, setLegacyLoading] = useState(true);
  const [legacyError, setLegacyError] = useState('');
  const [legacyAttempt, setLegacyAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    if (!termId) { setData(null); setLoading(false); setError(''); return () => controller.abort(); }
    setLoading(true); setError(''); setData(null);
    const params = new URLSearchParams({ academicTermId: termId, groupBy, page: String(page), pageSize: String(PAGE_SIZE) });
    request(`/admin/pending-work?${params}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(requirePage(result, 'total', { termId, groupBy, page })); })
      .catch((failure) => { if (!controller.signal.aborted && failure.name !== 'AbortError') setError(`${failure.message} ${failure.hint || ''}`.trim()); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [termId, groupBy, page, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    setFormalLoading(true); setFormalError(''); setFormalData(null);
    const params = new URLSearchParams({ groupBy: formalGroupBy, page: String(formalPage), pageSize: String(PAGE_SIZE) });
    if (formalYear) params.set('academicYear', formalYear);
    request(`/admin/pending-work/formal-requests?${params}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setFormalData(requirePage(result, 'totalRequests')); })
      .catch((failure) => { if (!controller.signal.aborted && failure.name !== 'AbortError') setFormalError(`${failure.message} ${failure.hint || ''}`.trim()); })
      .finally(() => { if (!controller.signal.aborted) setFormalLoading(false); });
    return () => controller.abort();
  }, [formalYear, formalGroupBy, formalPage, formalAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    setLegacyLoading(true); setLegacyError(''); setLegacyData(null);
    const params = new URLSearchParams({ groupBy: legacyGroupBy, page: String(legacyPage), pageSize: String(PAGE_SIZE) });
    request(`/admin/pending-work/legacy-reconciliation?${params}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setLegacyData(requirePage(result, 'totalRequests')); })
      .catch((failure) => { if (!controller.signal.aborted && failure.name !== 'AbortError') setLegacyError(`${failure.message} ${failure.hint || ''}`.trim()); })
      .finally(() => { if (!controller.signal.aborted) setLegacyLoading(false); });
    return () => controller.abort();
  }, [legacyGroupBy, legacyPage, legacyAttempt]);

  const changeGroup = (value) => { setPage(1); setGroupBy(value); };
  const selectTerm = (value) => { setPage(1); onTermChange?.(value); };
  const data = currentTermPage(loadedData, termId, groupBy, page);
  const pending = loading || (Boolean(termId) && !data && !error);
  const totalPages = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE));

  return (
    <>
    <section className="directory-section pending-work-section" aria-labelledby="pending-work-title">
      <div className="section-heading">
        <div><div className="eyebrow">COORDINATOR SERVICES · FR-122</div><h2 id="pending-work-title">Pending work<span className="title-period">.</span></h2>
          <p>System-derived workflow status, current blocker, and requests awaiting action for the selected academic term.</p></div>
        {data && <span className="member-count">{data.total} STUDENTS · {data.totalPendingRequests} ACTIONABLE · {data.totalLegacyRecords || 0} LEGACY</span>}
      </div>

      <div className="directory-panel pending-work-toolbar">
        <label className="pending-work-control"><span>Academic term</span>
          <select className="filter-select" value={termId} onChange={(event) => selectTerm(event.target.value)} disabled={!terms.length}>
            {!terms.length && <option value="">No academic terms available</option>}
            {terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
          </select>
        </label>
        <label className="pending-work-control"><span>Group by</span>
          <select className="filter-select" value={groupBy} onChange={(event) => changeGroup(event.target.value)}>
            {GROUP_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {data?.groupCounts?.length > 0 && <div className="pending-work-group-counts" aria-label="Full result group totals">
          {data.groupCounts.map((group) => <span className="pending-work-count" key={group.key}>{group.label}<b>{group.studentCount}</b>
            {groupBy === 'requestType' && <small>{group.requestCount} request{group.requestCount === 1 ? '' : 's'}</small>}
          </span>)}
        </div>}
      </div>

      {pending ? <div className="directory-panel"><div className="empty-state" role="status"><Activity size={22}/><b>Loading pending work</b><span>Reading term-scoped student and request records.</span></div></div>
        : error ? <div className="directory-panel"><div className="empty-state" role="alert"><TriangleAlert size={22}/><b>Could not load pending work</b><span>{error}</span><button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></div></div>
          : !termId ? <div className="directory-panel"><div className="empty-state" role="status"><ClipboardList size={22}/><b>Choose an academic term</b><span>Select a configured term to view its workflows.</span></div></div>
            : data?.total === 0 ? <div className="directory-panel"><div className="empty-state" role="status"><ClipboardList size={22}/><b>No student workflows found</b><span>No Normal or Advising Student records are available.</span></div></div>
              : <div className="pending-work-groups">
                {data?.groups?.map((group) => <section className="directory-panel pending-work-group" key={group.key} aria-label={`${group.label} group`}>
                  <div className="pending-work-group-heading"><h3>{group.label}</h3><span className="member-count">{group.students.length} ON THIS PAGE</span></div>
                  <div className="student-table-wrap"><table className="student-table pending-work-table term-pending-work-table"><thead><tr><th>STUDENT</th><th>TYPE · MAJOR · SEM.</th><th>ASSIGNED ADVISOR</th><th>WORKFLOW STATUS</th><th>REQUESTS AWAITING ACTION</th><th>LAST UPDATE</th><th><span className="sr-only">Open student details</span></th></tr></thead>
                    <tbody>{group.students.map((student) => <tr key={`${group.key}-${student.id}`}>
                      <td><b>{student.fullName}</b><small className="blocker-label">{student.studentId} · {student.email}</small></td>
                      <td>{student.type}<small className="blocker-label">{student.major} · Semester {student.semester}</small></td>
                      <td>{student.advisor?.fullName || <span className="table-muted">Unassigned</span>}</td>
                      <td><span className={`workflow-label ${student.workflowStatus === 'Processed' || student.workflowStatus === 'Schedule Assigned' ? 'green' : student.workflowStatus === 'Not Started' ? 'gray' : 'gold'}`}><i/>{student.workflowStatus}</span>
                        {student.blockingStep && <small className="blocker-label">{student.blockingStep}</small>}</td>
                      <td>{student.pendingRequests.length ? <ul className="pending-work-request-list">{student.pendingRequests.map((item) => <li key={`${item.id}-${item.requestType}`}><b>{item.requestType}</b><small>{item.status} · Awaiting {item.awaitingRole}</small></li>)}</ul> : <span className="table-muted">None</span>}
                        {!!student.legacyRequests?.length && <div className="pending-work-legacy" role="note"><b>Legacy records · administrative reconciliation</b><ul className="pending-work-request-list">{student.legacyRequests.map((item) => <li key={item.id}><b>{item.requestType}</b><small>{item.status} · {item.id}</small></li>)}</ul></div>}
                      </td>
                      <td>{student.lastUpdated ? <><span className="date-label">{dateLabel(student.lastUpdated)}</span><small className="blocker-label">{timeLabel(student.lastUpdated)}</small></> : <span className="table-muted">Not recorded</span>}</td>
                      <td><button className="row-open" aria-label={`Open ${student.fullName}`} onClick={() => onOpenStudent?.(student)}><ArrowRight size={15}/></button></td>
                    </tr>)}</tbody></table></div>
                </section>)}
                <div className="table-footer pending-work-footer"><span>Showing page {data.page} of {totalPages} · {data.total} students across the full result</span>
                  <div className="pagination"><button aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15}/></button>
                    <span>{data.page} <i>/</i> {totalPages}</span><button aria-label="Next page" disabled={!data.hasMore || loading} onClick={() => setPage((value) => value + 1)}><ChevronRight size={15}/></button></div>
                </div>
              </div>}
    </section>
    <FormalAcademicYearSection
      groupBy={formalGroupBy} onGroupByChange={(value) => { setFormalPage(1); setFormalGroupBy(value); }}
      page={formalPage} onPageChange={setFormalPage} year={formalYear}
      onYearChange={(value) => { setFormalPage(1); setFormalYear(value); }}
      data={formalData} loading={formalLoading} error={formalError}
      onRetry={() => setFormalAttempt((value) => value + 1)} onOpenStudent={onOpenStudent}
    />
    <LegacyReconciliationSection
      groupBy={legacyGroupBy} onGroupByChange={(value) => { setLegacyPage(1); setLegacyGroupBy(value); }}
      page={legacyPage} onPageChange={setLegacyPage} data={legacyData} loading={legacyLoading} error={legacyError}
      onRetry={() => setLegacyAttempt((value) => value + 1)} onOpenStudent={onOpenStudent}
    />
    </>
  );
}

export function FormalAcademicYearSection({ groupBy, onGroupByChange, page, onPageChange, year, onYearChange, data, loading, error, onRetry, onOpenStudent }) {
  const pageSize = data?.pageSize || PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil((data?.totalRequests || 0) / pageSize));
  const pending = loading || (!data && !error);
  return (
    <section className="directory-section pending-work-section formal-pending-work-section" aria-labelledby="formal-pending-work-title">
      <div className="section-heading">
        <div><div className="eyebrow">COORDINATOR SERVICES · FORMAL REQUESTS</div><h2 id="formal-pending-work-title">Formal academic-year requests<span className="title-period">.</span></h2>
          <p>Submitted graduation plans and pending exit-exam requests, grouped by current student and Advisor records.</p></div>
        {data && <span className="member-count">{data.totalStudents} {data.totalStudents === 1 ? 'STUDENT' : 'STUDENTS'} · {data.totalRequests} {data.totalRequests === 1 ? 'REQUEST' : 'REQUESTS'}</span>}
      </div>
      <div className="directory-panel pending-work-toolbar">
        <label className="pending-work-control"><span>Academic year</span>
          <select className="filter-select" value={year} onChange={(event) => onYearChange(event.target.value)}>
            <option value="">All academic years</option>
            {(data?.academicYears || []).map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="pending-work-control"><span>Group by</span>
          <select className="filter-select" value={groupBy} onChange={(event) => onGroupByChange(event.target.value)}>
            {GROUP_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {data?.groupCounts?.length > 0 && <div className="pending-work-group-counts" aria-label="Full formal request totals">
          {data.groupCounts.map((group) => <span className="pending-work-count" key={group.key}>{group.label}<b>{group.studentCount} {group.studentCount === 1 ? 'student' : 'students'}</b><small>{group.requestCount} request{group.requestCount === 1 ? '' : 's'}</small></span>)}
        </div>}
      </div>
      {pending ? <div className="directory-panel"><div className="empty-state" role="status"><Activity size={22}/><b>Loading formal requests</b><span>Reading submitted plans and pending exit-exam requests.</span></div></div>
        : error ? <div className="directory-panel"><div className="empty-state" role="alert"><TriangleAlert size={22}/><b>Could not load formal requests</b><span>{error}</span><button className="text-button" onClick={onRetry}>Try again</button></div></div>
          : data?.totalRequests === 0 ? <div className="directory-panel"><div className="empty-state" role="status"><ClipboardList size={22}/><b>No formal requests awaiting action</b><span>{year ? `No submitted graduation plans or pending exit-exam requests for ${year}.` : 'No submitted graduation plans or pending exit-exam requests were found.'}</span></div></div>
            : <div className="pending-work-groups">
              {data?.groups?.map((group) => <section className="directory-panel pending-work-group" key={group.key} aria-label={`${group.label} formal requests`}>
                <div className="pending-work-group-heading"><h3>{group.label}</h3><span className="member-count">{group.studentCount} {group.studentCount === 1 ? 'STUDENT' : 'STUDENTS'} · {group.requestCount} {group.requestCount === 1 ? 'REQUEST' : 'REQUESTS'}</span></div>
                <div className="student-table-wrap"><table className="student-table pending-work-table formal-pending-work-table"><thead><tr><th>STUDENT</th><th>STUDENT TYPE</th><th>CURRENT ADVISOR</th><th>REQUEST</th><th>ACADEMIC YEAR</th><th>STATUS</th><th>SUBMITTED</th><th>RECORD</th></tr></thead>
                  <tbody>{group.requests.map((item) => <tr key={`${group.key}-${item.id}`}>
                    <td><b>{item.student.fullName}</b><small className="blocker-label">{item.student.studentId}</small></td>
                    <td>{item.studentType}</td><td>{item.advisor?.fullName || <span className="table-muted">Unassigned</span>}</td>
                    <td>{item.requestType}<small className="blocker-label">Awaiting Coordinator</small></td>
                    <td>{item.academicYear}</td><td>{item.status}</td>
                    <td>{item.submittedAt ? <><span className="date-label">{dateLabel(item.submittedAt)}</span><small className="blocker-label">{timeLabel(item.submittedAt)}</small></> : <span className="table-muted">Not recorded</span>}</td>
                    <td><button className="row-open formal-record-open" aria-label={`Open student ${item.student.fullName}`} onClick={() => onOpenStudent?.({ id: item.student.id, studentId: item.student.studentId, fullName: item.student.fullName, type: item.studentType, advisor: item.advisor, formalRequest: { id: item.id, type: item.requestType, academicYear: item.academicYear, status: item.status } })}><ArrowRight size={15}/></button><small className="blocker-label">{item.id}</small></td>
                  </tr>)}</tbody></table></div>
              </section>)}
              <div className="table-footer pending-work-footer"><span>Showing page {data.page} of {totalPages} · {data.totalRequests} requests across the full result · {data.totalStudents} distinct students</span>
                <div className="pagination"><button aria-label="Previous formal-request page" disabled={page <= 1 || loading} onClick={() => onPageChange((value) => value - 1)}><ChevronLeft size={15}/></button>
                  <span>{data.page} <i>/</i> {totalPages}</span><button aria-label="Next formal-request page" disabled={!data.hasMore || loading} onClick={() => onPageChange((value) => value + 1)}><ChevronRight size={15}/></button></div>
              </div>
            </div>}
    </section>
  );
}

export function LegacyReconciliationSection({ groupBy, onGroupByChange, page, onPageChange, data, loading, error, onRetry, onOpenStudent }) {
  const totalPages = Math.max(1, Math.ceil((data?.totalRequests || 0) / (data?.pageSize || PAGE_SIZE)));
  const pending = loading || (!data && !error);
  return (
    <section className="directory-section pending-work-section formal-pending-work-section" aria-labelledby="legacy-reconciliation-title">
      <div className="section-heading">
        <div><div className="eyebrow">COORDINATOR SERVICES · LEGACY DATA</div><h2 id="legacy-reconciliation-title">Legacy requests for reconciliation<span className="title-period">.</span></h2>
          <p>Pending generic requests without an academic-term link. These records need administrative reconciliation and have no supported decision action.</p></div>
        {data && <span className="member-count">{data.totalStudents} {data.totalStudents === 1 ? 'STUDENT' : 'STUDENTS'} · {data.totalRequests} {data.totalRequests === 1 ? 'RECORD' : 'RECORDS'}</span>}
      </div>
      <div className="directory-panel pending-work-toolbar">
        <label className="pending-work-control"><span>Group by</span>
          <select className="filter-select" value={groupBy} onChange={(event) => onGroupByChange(event.target.value)}>
            {GROUP_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {data?.groupCounts?.length > 0 && <div className="pending-work-group-counts" aria-label="Full legacy reconciliation totals">
          {data.groupCounts.map((group) => <span className="pending-work-count" key={group.key}>{group.label}<b>{group.studentCount} {group.studentCount === 1 ? 'student' : 'students'}</b><small>{group.requestCount} record{group.requestCount === 1 ? '' : 's'}</small></span>)}
        </div>}
      </div>
      {pending ? <div className="directory-panel"><div className="empty-state" role="status"><Activity size={22}/><b>Loading legacy requests</b><span>Reading unscoped pending records for reconciliation.</span></div></div>
        : error ? <div className="directory-panel"><div className="empty-state" role="alert"><TriangleAlert size={22}/><b>Could not load legacy requests</b><span>{error}</span><button className="text-button" onClick={onRetry}>Try again</button></div></div>
          : data?.totalRequests === 0 ? <div className="directory-panel"><div className="empty-state" role="status"><ClipboardList size={22}/><b>No unscoped legacy requests</b><span>There are no pending generic plan, exit-exam, or extra-hours records without an academic-term link.</span></div></div>
            : <div className="pending-work-groups">
              {data?.groups?.map((group) => <section className="directory-panel pending-work-group" key={group.key} aria-label={`${group.label} legacy records`}>
                <div className="pending-work-group-heading"><h3>{group.label}</h3><span className="member-count">{group.studentCount} {group.studentCount === 1 ? 'STUDENT' : 'STUDENTS'} · {group.requestCount} {group.requestCount === 1 ? 'RECORD' : 'RECORDS'}</span></div>
                <div className="student-table-wrap"><table className="student-table pending-work-table formal-pending-work-table"><thead><tr><th>STUDENT</th><th>STUDENT TYPE</th><th>CURRENT ADVISOR</th><th>LEGACY REQUEST</th><th>STATUS</th><th>RECORDED</th><th>RECORD</th></tr></thead>
                  <tbody>{group.requests.map((item) => <tr key={`${group.key}-${item.id}`}>
                    <td><b>{item.student.fullName}</b><small className="blocker-label">{item.student.studentId}</small></td>
                    <td>{item.studentType}</td><td>{item.advisor?.fullName || <span className="table-muted">Unassigned</span>}</td>
                    <td>{item.requestType}<small className="blocker-label">Administrative reconciliation required</small></td><td>{item.status}</td>
                    <td>{item.submittedAt ? <><span className="date-label">{dateLabel(item.submittedAt)}</span><small className="blocker-label">{timeLabel(item.submittedAt)}</small></> : <span className="table-muted">Not recorded</span>}</td>
                    <td><button className="row-open formal-record-open" aria-label={`Open student ${item.student.fullName}`} onClick={() => onOpenStudent?.({ id: item.student.id, studentId: item.student.studentId, fullName: item.student.fullName, type: item.studentType, advisor: item.advisor })}><ArrowRight size={15}/></button><small className="blocker-label">{item.id}</small></td>
                  </tr>)}</tbody></table></div>
              </section>)}
              <div className="table-footer pending-work-footer"><span>Showing page {data.page} of {totalPages} · {data.totalRequests} legacy records · {data.totalStudents} distinct students</span>
                <div className="pagination"><button aria-label="Previous legacy-record page" disabled={page <= 1 || loading} onClick={() => onPageChange((value) => value - 1)}><ChevronLeft size={15}/></button>
                  <span>{data.page} <i>/</i> {totalPages}</span><button aria-label="Next legacy-record page" disabled={!data.hasMore || loading} onClick={() => onPageChange((value) => value + 1)}><ChevronRight size={15}/></button></div>
              </div>
            </div>}
    </section>
  );
}
