import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LoaderCircle, RefreshCw, Search, Send, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { createMySlotChangeRequest, getAdvisingSlotChangeRequests, getAdvisingStudentFilters, getMySlotChangeRequests, withdrawMySlotChangeRequest } from './api.js';
import { dateLabel, timeLabel } from './format.js';
import { useAuth } from '../hooks/useAuth.js';
import './slotChangeRequests.css';

const slotText = (slot) => slot
  ? `${slot.day || 'Day not set'} · ${slot.startTime || 'Time not set'}–${slot.endTime || 'Time not set'} · Group ${slot.group || 'All'} · ${slot.location || 'Room not set'}`
  : 'No slot details available';

function RequestCard({ item, student = false, onWithdraw, withdrawing }) {
  return (
    <article className="slot-request-card">
      <div className="slot-request-card-top">
        <div>
          {!student && item.student && <div className="slot-request-person"><b>{item.student.fullName}</b><span>{item.student.studentId} · {item.student.email}</span></div>}
          <h4>{item.courseCode} <span>·</span> {item.componentType}{item.currentSlot?.meetingNumber ? ` ${item.currentSlot.meetingNumber}` : ''}</h4>
          <p>{item.courseName}</p>
        </div>
        <span className={`slot-request-status status-${item.status.toLowerCase().replaceAll(' ', '-')}`}><i/>{item.status}</span>
      </div>
      <dl className="slot-request-details">
        {!student && item.term && <div><dt>Academic term</dt><dd>{item.term.name}</dd></div>}
        <div><dt>Currently assigned</dt><dd>{slotText(item.currentSlot)}</dd></div>
        {item.replacementSlot && <div><dt>Approved replacement</dt><dd>{slotText(item.replacementSlot)}</dd></div>}
        {item.preferenceNote && <div><dt>Preference note</dt><dd>{item.preferenceNote}</dd></div>}
        {item.responseNote && <div><dt>Response</dt><dd>{item.responseNote}</dd></div>}
        {!student && item.student?.advisor && <div><dt>Assigned advisor</dt><dd>{item.student.advisor.fullName}</dd></div>}
      </dl>
      <div className="slot-request-card-bottom">
        <span>Submitted {dateLabel(item.createdAt)}{timeLabel(item.createdAt) ? ` · ${timeLabel(item.createdAt)}` : ''}</span>
        {student && item.status === 'Pending' && <button type="button" className="slot-request-withdraw" disabled={withdrawing} onClick={() => onWithdraw(item.id)}>
          {withdrawing ? <LoaderCircle size={14} className="spin"/> : <X size={14}/>}Withdraw request
        </button>}
      </div>
    </article>
  );
}

export function StudentSlotChangeRequests({ termId, schedule }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [courseCode, setCourseCode] = useState('');
  const [componentType, setComponentType] = useState('');
  const [currentSlotId, setCurrentSlotId] = useState('');
  const [preferenceNote, setPreferenceNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async (signal) => {
    if (!termId) { setResult(null); setLoading(false); setError(null); return; }
    setLoading(true); setError(null);
    try { setResult(await getMySlotChangeRequests(termId, signal)); }
    catch (failure) { if (failure.name !== 'AbortError') setError(failure); }
    finally { setLoading(false); }
  }, [termId]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, attempt]);

  const courses = useMemo(() => {
    const byCode = new Map();
    (schedule?.schedule || []).forEach((slot) => byCode.set(slot.courseCode, { code: slot.courseCode, name: slot.courseName }));
    return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [schedule]);
  const courseSlots = (schedule?.schedule || []).filter((slot) => slot.courseCode === courseCode);
  const componentOptions = [...new Set(courseSlots.map((slot) => slot.type))];
  const selectedSlots = courseSlots.filter((slot) => slot.type === componentType);
  const eligibility = result?.eligibility;
  const requests = result?.requests || [];

  const submit = async (event) => {
    event.preventDefault(); setSaving(true); setError(null); setMessage('');
    try {
      await createMySlotChangeRequest({ termId, courseCode, componentType, currentSlotId, preferenceNote });
      setCourseCode(''); setComponentType(''); setCurrentSlotId(''); setPreferenceNote('');
      setMessage('Your request was sent to your advising team. Your assigned schedule has not changed.');
      await load();
    } catch (failure) { setError(failure); }
    finally { setSaving(false); }
  };

  const withdraw = async (id) => {
    setWithdrawingId(id); setError(null); setMessage('');
    try {
      await withdrawMySlotChangeRequest(id);
      setMessage('Request withdrawn. Your assigned schedule has not changed.');
      await load();
    } catch (failure) { setError(failure); }
    finally { setWithdrawingId(''); }
  };

  return <section className="directory-panel slot-change-panel" aria-labelledby="my-slot-change-title">
    <div className="advisor-panel-head slot-change-heading">
      <div><h3 id="my-slot-change-title">Slot-change requests</h3><p>Ask your Advisor to review one assigned meeting. Only your advising team can change the schedule.</p></div>
      <button type="button" className="subtle-button" onClick={() => setAttempt((value) => value + 1)} disabled={loading}>
        <RefreshCw size={14}/>Refresh
      </button>
    </div>

    {!termId && <div className="slot-change-message" role="status">Choose an academic term above to view or submit requests.</div>}
    {eligibility?.canRequest && <form className="slot-change-form" onSubmit={submit}>
      <div className="slot-change-form-title"><div><span className="eyebrow">REQUEST A CHANGE</span><h4>Which assigned meeting should your Advisor review?</h4></div><span className="slot-change-optional">Preference note is optional</span></div>
      <div className="slot-change-fields">
        <label>Course<select required value={courseCode} onChange={(event) => { setCourseCode(event.target.value); setComponentType(''); setCurrentSlotId(''); }}>
          <option value="">Choose a course</option>{courses.map((course) => <option key={course.code} value={course.code}>{course.code} · {course.name}</option>)}
        </select></label>
        <label>Component<select required value={componentType} disabled={!courseCode} onChange={(event) => { setComponentType(event.target.value); setCurrentSlotId(''); }}>
          <option value="">Choose a component</option>{componentOptions.map((type) => <option key={type} value={type}>{type}</option>)}
        </select></label>
        <label className="slot-change-current-field">Currently assigned meeting<select required value={currentSlotId} disabled={!componentType} onChange={(event) => setCurrentSlotId(event.target.value)}>
          <option value="">Choose a meeting</option>{selectedSlots.map((slot) => <option key={slot.slotId} value={slot.slotId}>{slot.day} · {slot.startTime}–{slot.endTime} · Group {slot.group || 'All'} · {slot.location}</option>)}
        </select></label>
        <label className="slot-change-note">Preference note <span>Optional</span><textarea value={preferenceNote} maxLength={500} onChange={(event) => setPreferenceNote(event.target.value)} placeholder="For example, a preferred group or day" rows={2}/></label>
      </div>
      {currentSlotId && <p className="slot-change-readonly"><ShieldCheck size={14}/>This request records your current slot; it does not change it.</p>}
      <div className="slot-change-submit-row"><span>{preferenceNote.length}/500</span><button type="submit" className="btn-primary" disabled={saving || !courseCode || !componentType || !currentSlotId}>
        {saving ? <LoaderCircle size={14} className="spin"/> : <Send size={14}/>} {saving ? 'Sending request…' : 'Send slot-change request'}
      </button></div>
    </form>}

    {eligibility && !eligibility.canRequest && <div className="slot-change-locked" role="status"><ShieldCheck size={16}/><div><b>New requests are unavailable</b><span>{eligibility.reason}</span>{eligibility.advisingDeadline && <small>Advising deadline: {dateLabel(eligibility.advisingDeadline)}</small>}</div></div>}
    {error && <div className="slot-change-error" role="alert">
      <TriangleAlert size={16}/>
      <div><b>{error.message}</b>{error.hint && <span>{error.hint}</span>}</div>
      <button type="button" className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
    </div>}
    {message && <p className="slot-change-success" role="status">{message}</p>}

    <div className="slot-change-list-heading"><div><h4>Your requests</h4><p>Pending requests do not alter your timetable.</p></div><span className="member-count">{requests.length} {requests.length === 1 ? 'REQUEST' : 'REQUESTS'}</span></div>
    {loading && <div className="empty-state" role="status"><LoaderCircle size={18} className="spin"/><b>Loading your requests</b></div>}
    {!loading && !error && termId && requests.length === 0 && <div className="slot-change-empty"><b>No slot-change requests for this term</b><span>Requests you submit will appear here with their status and any Advisor response.</span></div>}
    {!loading && !error && requests.length > 0 && <div className="slot-change-cards">{requests.map((item) => <RequestCard key={item.id} item={item} student onWithdraw={withdraw} withdrawing={withdrawingId === item.id}/>)}</div>}
  </section>;
}

export default function StaffSlotChangeRequests() {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ status: '', advisorId: '', courseCode: '', submittedFrom: '', submittedTo: '' });
  const [advisorOptions, setAdvisorOptions] = useState([]);
  const [optionsError, setOptionsError] = useState(null);
  const { user } = useAuth();
  const isCoordinator = user?.role === 'COORDINATOR';
  const activeFilterCount = Object.values(filters).filter(Boolean).length + Number(Boolean(searchInput.trim()));

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!isCoordinator) return undefined;
    const controller = new AbortController();
    getAdvisingStudentFilters(controller.signal)
      .then((result) => { setAdvisorOptions(result.advisors || []); setOptionsError(null); })
      .catch((failure) => { if (failure.name !== 'AbortError') setOptionsError(failure); });
    return () => controller.abort();
  }, [isCoordinator, attempt]);

  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(null);
    getAdvisingSlotChangeRequests({ ...filters, q: search }, controller.signal)
      .then((result) => { setRequests(result.requests || []); setLoading(false); })
      .catch((failure) => { if (failure.name !== 'AbortError') { setError(failure); setLoading(false); } });
    return () => controller.abort();
  }, [attempt, filters, search]);

  const setFilter = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const clearFilters = () => {
    setSearchInput(''); setSearch('');
    setFilters({ status: '', advisorId: '', courseCode: '', submittedFrom: '', submittedTo: '' });
  };

  return <section className="directory-panel slot-change-inbox" aria-labelledby="slot-change-inbox-title">
    <div className="advisor-panel-head slot-change-heading">
      <div><h3 id="slot-change-inbox-title">Advising slot-change requests</h3><p>Review the assigned meeting and the student’s preference. Decisions are handled by the request-review workflow.</p></div>
      <button type="button" className="subtle-button" onClick={() => setAttempt((value) => value + 1)} disabled={loading}><RefreshCw size={14}/>Refresh</button>
    </div>
    <p className="slot-change-scope"><ShieldCheck size={14}/>Advisors see requests from their assigned students. Coordinators see all advising-student requests.</p>
    <div className="slot-request-filter-panel" aria-label="Search and filter slot-change requests">
      <label className="slot-request-search"><Search size={15}/><input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search student ID, name, or course code" aria-label="Search by student ID, student name, or course code"/>{searchInput && <button type="button" aria-label="Clear search" onClick={() => { setSearchInput(''); setSearch(''); }}><X size={13}/></button>}</label>
      <label><span>Request status</span><select value={filters.status} onChange={(event) => setFilter('status', event.target.value)} aria-label="Filter by request status"><option value="">All statuses</option>{['Pending', 'Approved', 'Rejected', 'Withdrawn'].map((status) => <option key={status}>{status}</option>)}</select></label>
      {isCoordinator ? <label><span>Advisor</span><select value={filters.advisorId} onChange={(event) => setFilter('advisorId', event.target.value)} aria-label="Filter by Advisor"><option value="">All Advisors</option>{advisorOptions.map((advisor) => <option key={advisor._id} value={advisor._id}>{advisor.fullName}</option>)}</select></label>
        : <div className="slot-request-own-scope"><span>Advisor scope</span><b>Assigned students</b></div>}
      <label><span>Course code</span><input value={filters.courseCode} onChange={(event) => setFilter('courseCode', event.target.value)} placeholder="e.g. CSEN 403" aria-label="Filter by course code"/></label>
      <label><span>Submitted from</span><input type="date" value={filters.submittedFrom} max={filters.submittedTo || undefined} onChange={(event) => setFilter('submittedFrom', event.target.value)} aria-label="Filter from submission date"/></label>
      <label><span>Submitted to</span><input type="date" value={filters.submittedTo} min={filters.submittedFrom || undefined} onChange={(event) => setFilter('submittedTo', event.target.value)} aria-label="Filter through submission date"/></label>
      <button type="button" className="slot-request-clear-filters" onClick={clearFilters} disabled={!activeFilterCount}>Clear filters{activeFilterCount ? ` · ${activeFilterCount}` : ''}</button>
    </div>
    {optionsError && <div className="slot-change-error" role="alert"><TriangleAlert size={16}/><div><b>Advisor filter options could not be loaded.</b><span>{optionsError.message}</span></div><button type="button" className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div>}
    {error && <div className="slot-change-error" role="alert">
      <TriangleAlert size={16}/>
      <div><b>{error.message}</b>{error.hint && <span>{error.hint}</span>}</div>
      <button type="button" className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
    </div>}
    {loading && <div className="empty-state" role="status"><LoaderCircle size={18} className="spin"/><b>Loading requests</b><span>Fetching requests visible to your role.</span></div>}
    {!loading && !error && requests.length === 0 && <div className="slot-change-empty"><b>{activeFilterCount ? 'No requests match these filters' : 'No slot-change requests yet'}</b><span>{activeFilterCount ? 'Adjust or clear the filters to see more requests.' : 'New requests from advising students will appear here.'}</span></div>}
    {!loading && !error && requests.length > 0 && <div className="slot-change-cards">{requests.map((item) => <RequestCard key={item.id} item={item}/>)}</div>}
    <div className="table-footer"><span>{error ? 'Request list unavailable' : `Showing ${requests.length} requests`}</span><span>View only · Decisions do not occur on this page</span></div>
  </section>;
}
