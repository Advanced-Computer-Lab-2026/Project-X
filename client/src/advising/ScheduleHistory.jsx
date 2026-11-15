import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, History, LoaderCircle, TriangleAlert } from 'lucide-react';
import { request } from '../api.js';
import { dateLabel, timeLabel } from './format.js';

const PAGE_SIZE = 25;

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

export default function ScheduleHistory({ studentId, onBack }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const selected = Boolean(studentId);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    const path = selected
      ? `/advising-schedule-history/students/${encodeURIComponent(studentId)}`
      : '/advising-schedule-history';
    request(`${path}?page=${page}&pageSize=${PAGE_SIZE}`, { signal: controller.signal })
      .then(setData)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [studentId, selected, page, attempt]);

  const title = selected ? 'Schedule processing history' : 'Schedule activity history';
  return (
    <section className="directory-section" aria-labelledby="schedule-history-title">
      {onBack && <button className="back-button" onClick={onBack}><ArrowLeft size={15}/>Student details</button>}
      <div className="section-heading" style={{ marginTop: onBack ? 14 : 0 }}>
        <div>
          <div className="eyebrow">ADVISING SERVICES · FR-123</div>
          <h2 id="schedule-history-title">{title}<span className="title-period">.</span></h2>
          <p>{selected ? 'Recorded processing and reopening actions for this advising student.' : 'Recorded processing and reopening actions across advising students.'}</p>
        </div>
        {data && <span className="member-count">{data.total} HISTORY ENTRIES</span>}
      </div>

      {error ? (
        <div className="directory-panel">
          <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message || 'Could not load schedule history.'} text={error.hint || 'Check your connection and try again.'} action={<button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}/>
        </div>
      ) : !data ? (
        <div className="directory-panel">
          <StatePanel icon={<LoaderCircle size={22}/>} title="Loading schedule history" text="Fetching recorded advising schedule actions."/>
        </div>
      ) : data.entries.length === 0 ? (
        <div className="directory-panel">
          <StatePanel icon={<History size={22}/>} title="No schedule history yet" text="Processing and reopening actions will appear here when they are recorded."/>
        </div>
      ) : (
        <div className="directory-panel">
          <div className="student-table-wrap">
            <table className="student-table">
              <thead><tr><th>STUDENT ID</th><th>ACTION</th><th>SCHEDULE VERSION</th><th>STAFF MEMBER</th><th>DATE &amp; TIME</th><th>REOPENING REASON</th></tr></thead>
              <tbody>{data.entries.map((entry, index) => (
                <tr key={`${entry.scheduleId}-${entry.action}-${entry.at}-${index}`}>
                  <td><b>{entry.studentId}</b></td>
                  <td><span className={`workflow-label ${entry.action === 'Reopened' ? 'gold' : 'green'}`}><i/>{entry.action}</span></td>
                  <td>{entry.scheduleVersion === null ? <span className="table-muted">Not recorded</span> : entry.scheduleVersion}</td>
                  <td><b>{entry.staffFullName || '—'}</b><small className="blocker-label">{[entry.staffEmail, entry.staffRole].filter(Boolean).join(' · ') || '—'}</small></td>
                  <td><span className="date-label">{dateLabel(entry.at)}</span><small className="blocker-label">{timeLabel(entry.at)}</small></td>
                  <td style={{ whiteSpace: 'normal' }}>{entry.action === 'Reopened' ? (entry.reason || '—') : <span className="table-muted">—</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="table-footer">
            <span>Showing {data.entries.length} of {data.total} schedule actions</span>
            <div className="pagination">
              <button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15}/></button>
              <span>{data.page} <i>/</i> {Math.max(1, Math.ceil(data.total / data.pageSize))}</span>
              <button aria-label="Next page" disabled={!data.hasMore} onClick={() => setPage((value) => value + 1)}><ChevronRight size={15}/></button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
