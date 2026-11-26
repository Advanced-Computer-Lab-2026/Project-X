import React, { useEffect, useState } from 'react';
import { Activity, ArrowRight, ClipboardList, ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import { request } from '../api.js';
import { dateLabel, timeLabel } from './format.js';
import './pendingWorkDashboard.css';

const PAGE_SIZE = 25;
const GROUP_OPTIONS = [
  ['studentType', 'Student type'], ['requestType', 'Request type'], ['advisor', 'Assigned Advisor'],
];

export default function PendingWorkDashboard({ terms = [], termId = '', onTermChange, onOpenStudent }) {
  const [groupBy, setGroupBy] = useState('studentType');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    if (!termId) { setData(null); setLoading(false); setError(''); return () => controller.abort(); }
    setLoading(true); setError(''); setData(null);
    const params = new URLSearchParams({ academicTermId: termId, groupBy, page: String(page), pageSize: String(PAGE_SIZE) });
    request(`/admin/pending-work?${params}`, { signal: controller.signal })
      .then(setData)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(`${failure.message} ${failure.hint || ''}`.trim()); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [termId, groupBy, page, attempt]);

  const changeGroup = (value) => { setPage(1); setGroupBy(value); };
  const selectTerm = (value) => { setPage(1); onTermChange?.(value); };
  const totalPages = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE));

  return (
    <section className="directory-section pending-work-section" aria-labelledby="pending-work-title">
      <div className="section-heading">
        <div><div className="eyebrow">COORDINATOR SERVICES · FR-122</div><h2 id="pending-work-title">Pending work<span className="title-period">.</span></h2>
          <p>System-derived workflow status, current blocker, and requests awaiting action for the selected academic term.</p></div>
        {data && <span className="member-count">{data.total} STUDENTS · {data.totalPendingRequests} REQUESTS</span>}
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

      {loading ? <div className="directory-panel"><div className="empty-state" role="status"><Activity size={22}/><b>Loading pending work</b><span>Reading term-scoped student and request records.</span></div></div>
        : error ? <div className="directory-panel"><div className="empty-state" role="alert"><TriangleAlert size={22}/><b>Could not load pending work</b><span>{error}</span><button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></div></div>
          : !termId ? <div className="directory-panel"><div className="empty-state" role="status"><ClipboardList size={22}/><b>Choose an academic term</b><span>Select a configured term to view its workflows.</span></div></div>
            : data?.total === 0 ? <div className="directory-panel"><div className="empty-state" role="status"><ClipboardList size={22}/><b>No student workflows found</b><span>No Normal or Advising Student records are available.</span></div></div>
              : <div className="pending-work-groups">
                {data?.groups?.map((group) => <section className="directory-panel pending-work-group" key={group.key} aria-label={`${group.label} group`}>
                  <div className="pending-work-group-heading"><h3>{group.label}</h3><span className="member-count">{group.students.length} ON THIS PAGE</span></div>
                  <div className="student-table-wrap"><table className="student-table pending-work-table"><thead><tr><th>STUDENT</th><th>TYPE · MAJOR · SEM.</th><th>ASSIGNED ADVISOR</th><th>WORKFLOW STATUS</th><th>REQUESTS AWAITING ACTION</th><th>LAST UPDATE</th><th><span className="sr-only">Open student details</span></th></tr></thead>
                    <tbody>{group.students.map((student) => <tr key={`${group.key}-${student.id}`}>
                      <td><b>{student.fullName}</b><small className="blocker-label">{student.studentId} · {student.email}</small></td>
                      <td>{student.type}<small className="blocker-label">{student.major} · Semester {student.semester}</small></td>
                      <td>{student.advisor?.fullName || <span className="table-muted">Unassigned</span>}</td>
                      <td><span className={`workflow-label ${student.workflowStatus === 'Processed' || student.workflowStatus === 'Schedule Assigned' ? 'green' : student.workflowStatus === 'Not Started' ? 'gray' : 'gold'}`}><i/>{student.workflowStatus}</span>
                        {student.blockingStep && <small className="blocker-label">{student.blockingStep}</small>}</td>
                      <td>{student.pendingRequests.length ? <ul className="pending-work-request-list">{student.pendingRequests.map((item) => <li key={`${item.id}-${item.requestType}`}><b>{item.requestType}</b><small>{item.status} · Awaiting {item.awaitingRole}</small></li>)}</ul> : <span className="table-muted">None</span>}</td>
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
  );
}
