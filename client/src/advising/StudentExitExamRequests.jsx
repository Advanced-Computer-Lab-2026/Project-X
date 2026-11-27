import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { request } from '../api.js';
import { useAuth } from '../hooks/useAuth.js';
import './graduation-drafts.css';

const dateLabel = value => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Cairo' }) : 'Not recorded';
const statusLabel = value => value === 'Pending' ? 'Pending review' : value;
export default function StudentExitExamRequests({ initialRecordId = '' }) {
  const { user } = useAuth();
  const [page, setPage] = useState(1), [selectedId, setSelectedId] = useState(initialRecordId);
  const [data, setData] = useState(null), [error, setError] = useState(null), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError(null);
    request(selectedId ? `/exit-exams/me/${encodeURIComponent(selectedId)}` : `/exit-exams/me?page=${page}`, { signal: controller.signal })
      .then(setData).catch(failure => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [page, selectedId, attempt, user.id]);
  const selected = data?.request;
  const badge = status => <span className={`workflow-label ${status === 'Approved' ? 'green' : status === 'Pending' ? '' : 'gray'}`}><i/>{statusLabel(status)}</span>;
  return <section className="advisor-panel graduation-drafts submitted-graduation-plans" aria-label="My exit-exam requests" aria-busy={!data && !error}>
    <div className="advisor-panel-head"><h3>Exit-exam requests</h3><span className="graduation-privacy"><ShieldCheck size={13}/>Read-only</span></div>
    <div className="graduation-body">
      <div className="submitted-plan-heading"><p className="graduation-feedback">View requests submitted for you and the Coordinator's response.</p>
        {selectedId && <button type="button" className="subtle-button" onClick={() => setSelectedId('')}><ArrowLeft size={14}/>Back to requests</button>}
        <button type="button" className="subtle-button" disabled={!data && !error} onClick={() => setAttempt(value => value + 1)}><RefreshCw size={14}/>Refresh</button>
      </div>
      {error ? <div className="form-error" role="alert"><b>{error.message}</b><span>{error.hint}</span><button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>
        : !data ? <div className="empty-state" role="status"><LoaderCircle size={22}/><b>Loading your exit-exam {selectedId ? 'request' : 'requests'}</b></div>
        : selected ? <>
          <dl className="submitted-plan-summary"><div><dt>Course</dt><dd>{selected.courseCode}<small>{selected.courseName || 'Course name unavailable'}</small></dd></div><div><dt>Academic year</dt><dd>{selected.academicYear}</dd></div><div><dt>Status</dt><dd>{badge(selected.status)}</dd></div><div><dt>Submitted (Cairo time)</dt><dd>{dateLabel(selected.createdAt)}</dd></div>{selected.status !== 'Pending' && <div><dt>Decision (Cairo time)</dt><dd>{dateLabel(selected.decidedAt)}</dd></div>}</dl>
          <div className="graduation-feedback"><b>Coordinator response</b><p className="graduation-decision-note">{selected.status === 'Pending' ? 'Awaiting Coordinator response.' : selected.responseNote || 'No response note was recorded.'}</p></div>
          {selected.status === 'Approved' && <p className="graduation-feedback">This approves the exit-exam request. Acceptance of your entire graduation plan is shown separately under Accepted graduation plan.</p>}
          {selected.status === 'Rejected' && <p className="graduation-feedback">Contact your Advisor to discuss the response and the next steps for this course.</p>}
        </> : <>
          {!data.requests.length ? <div className="empty-state"><FileText size={22}/><b>No exit-exam requests have been submitted for you.</b><span>Contact your Advisor if you have questions about exit-exam eligibility.</span></div>
            : <div className="student-table-wrap"><table className="student-table"><thead><tr><th>Course</th><th>Academic year</th><th>Status</th><th>Submitted (Cairo time)</th><th>Details</th></tr></thead><tbody>{data.requests.map(item => <tr key={item._id}><td><b>{item.courseCode}</b><small className="graduation-course-name">{item.courseName || 'Course name unavailable'}</small></td><td>{item.academicYear}</td><td>{badge(item.status)}</td><td>{dateLabel(item.createdAt)}</td><td><button type="button" className="subtle-button" aria-label={`View exit-exam request for ${item.courseCode}`} onClick={() => setSelectedId(item._id)}>View request</button></td></tr>)}</tbody></table></div>}
          <div className="graduation-footer"><p>{data.total} {data.total === 1 ? 'request' : 'requests'} · Page {data.page} of {data.pages}</p><button type="button" className="subtle-button" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}><ChevronLeft size={14}/>Previous</button><button type="button" className="subtle-button" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>Next<ChevronRight size={14}/></button></div>
        </>}
    </div>
  </section>;
}
