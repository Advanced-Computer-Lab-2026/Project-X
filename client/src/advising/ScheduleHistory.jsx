import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, History, LoaderCircle, Search, TriangleAlert } from 'lucide-react';
import { request } from '../api.js';
import { exportScheduleHistoryCsv } from './api.js';
import { runScheduleHistoryExport, triggerScheduleHistoryDownload } from './scheduleHistoryExport.js';
import { dateLabel, timeLabel } from './format.js';
import './scheduleHistory.css';

const PAGE_SIZE = 25;

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

export default function ScheduleHistory({ studentId, onBack }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportLock = useRef(false);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('All');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const selected = Boolean(studentId);
  const hasFilters = Boolean(search.trim() || action !== 'All' || startDate || endDate);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    const path = selected
      ? `/advising-schedule-history/students/${encodeURIComponent(studentId)}`
      : '/advising-schedule-history';
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (search.trim()) params.set('search', search.trim());
    if (action !== 'All') params.set('action', action);
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    request(`${path}?${params}`, { signal: controller.signal })
      .then(setData)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [studentId, selected, page, attempt, search, action, startDate, endDate]);

  const clearFilters = () => {
    setPage(1);
    setSearch('');
    setAction('All');
    setStartDate('');
    setEndDate('');
  };

  const downloadCsv = async () => {
    await runScheduleHistoryExport({ lock: exportLock, setLoading: setExporting, setError: setExportError, perform: async () => {
      await triggerScheduleHistoryDownload({
        exportCsv: exportScheduleHistoryCsv,
        studentId: selected ? studentId : undefined,
        filters: {
          search: search.trim(), action: action === 'All' ? '' : action,
          startDate, endDate,
        },
        filename: selected ? 'student-schedule-activity-history.csv' : 'schedule-activity-history.csv',
      });
    } });
  };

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
        <div className="schedule-history-heading-actions">
          {data && <span className="member-count">{data.total} HISTORY ENTRIES</span>}
          <button className="subtle-button schedule-history-export" type="button" onClick={downloadCsv} disabled={exporting}>
            {exporting ? <LoaderCircle size={14} className="schedule-history-export-spinner"/> : <Download size={14}/>}
            {exporting ? 'Preparing CSV…' : 'Export CSV'}
          </button>
        </div>
      </div>

      {exportError && <div className="schedule-history-export-error" role="alert">{exportError}</div>}

      <div className="directory-panel schedule-history-filter-panel">
        <div className="directory-toolbar schedule-history-toolbar">
          <label className="search-input schedule-history-search">
            <Search size={16}/>
            <input value={search} onChange={(event) => { setPage(1); setSearch(event.target.value); }}
              placeholder="Search student ID, staff name or GUC email" aria-label="Search schedule history" maxLength={100}/>
          </label>
          <div className="schedule-history-controls">
            <label className="schedule-history-control">
              <span>Action</span>
              <span className="filter-select-wrap"><select className="filter-select" value={action}
                onChange={(event) => { setPage(1); setAction(event.target.value); }} aria-label="Filter by action">
                <option value="All">All actions</option><option value="Processed">Processed</option><option value="Reopened">Reopened</option>
              </select></span>
            </label>
            <label className="schedule-history-control">
              <span>From date</span>
              <input className="schedule-history-date" type="date" value={startDate}
                onChange={(event) => { setPage(1); setStartDate(event.target.value); }} aria-label="From date"/>
            </label>
            <label className="schedule-history-control">
              <span>To date</span>
              <input className="schedule-history-date" type="date" value={endDate}
                onChange={(event) => { setPage(1); setEndDate(event.target.value); }} aria-label="To date"/>
            </label>
            {hasFilters && <button className="text-button schedule-history-clear" onClick={clearFilters}>Clear filters</button>}
          </div>
        </div>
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
          <StatePanel icon={<History size={22}/>} title={hasFilters ? 'No matching schedule activity' : 'No schedule history yet'}
            text={hasFilters ? 'Try a different search or date range, or clear the filters.' : 'Processing and reopening actions will appear here when they are recorded.'}
            action={hasFilters ? <button className="text-button" onClick={clearFilters}>Clear filters</button> : null}/>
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
                  <td>{entry.scheduleVersion === null ? <span className="table-muted">{entry.scheduleVersionLabel || 'Not recorded'}</span> : entry.scheduleVersion}</td>
                  <td><b>{entry.staffFullName || '—'}</b><small className="blocker-label">{[entry.staffEmailStatus === 'NOT_APPLICABLE' ? 'Not applicable' : entry.staffEmail, entry.staffRole].filter(Boolean).join(' · ') || '—'}</small></td>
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
