import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { getAcademicTerms, request } from '../api.js';
import { useAuth } from '../hooks/useAuth.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';
import TemplateManager from './TemplateManager.jsx';
import SwapDestinationGroups from './SwapDestinationGroups.jsx';
import { StudentSlotChangeRequests } from '../advising/SlotChangeRequests.jsx';
import { StudentAdvisingRequests } from '../advising/AdvisingRequests.jsx';
import CalendarSyncCard from './CalendarSyncCard.jsx';
import './schedule.css';
import '../advising/academic-record-term.css';
const failureText = error => `${error.message} ${error.hint || ''}`.trim();
// Open on the term that is running today; otherwise the next one to start; otherwise the most recent.
// Term dates arrive as YYYY-MM-DD strings, which compare correctly as text.
export const defaultTermId = (terms, today = new Date().toISOString().slice(0, 10)) => {
  const running = terms.find(term => term.termStart <= today && today <= term.termEnd);
  const upcoming = terms.filter(term => term.termStart > today).sort((a, b) => a.termStart.localeCompare(b.termStart))[0];
  const latest = [...terms].sort((a, b) => b.termStart.localeCompare(a.termStart))[0];
  return (running || upcoming || latest)?.id || '';
};

export function ScheduleDetails({ data, chooseCourse = false, staffNotice = false }) {
  const [course, setCourse] = useState('');
  useEffect(() => setCourse(''), [data]);
  const selectedSlots = data.schedule.filter(s => s.courseCode === course);
  return <>
    <div className="directory-panel schedule-summary"><div className="detail-grid">
      <div><small>STUDENT</small><b>{data.student.fullName} · {data.student.studentId}</b></div>
      <div><small>TERM / GROUP</small><b>{data.academicTerm.name} · {data.group.name}</b></div>
      <div><small>STATUS</small><b>{data.status}</b></div>
    </div></div>
    {data.bachelorProject && <section className="directory-panel schedule-block" aria-label="Bachelor Project">
      <h3>Bachelor Project · {data.bachelorProject.academicTermName}</h3>
      <p className="schedule-help">Planned for {data.bachelorProject.season}. {data.bachelorProject.additionalCourses.length
        ? `Courses planned with the project: ${data.bachelorProject.additionalCourses.map(course => course.courseCode).join(', ')}. Their extra-hours approval and settlement determine when they become usable.`
        : 'No additional courses are planned with the project.'}</p>
    </section>}
    {data.validationIssues?.length > 0 && <p role="status">Schedule incomplete: {data.validationIssues.join('; ')}</p>}
    {staffNotice && data.status !== 'Processed' && <p className="schedule-help" role="status">{!data.complete || data.validationIssues?.length
      ? 'This draft is not complete, so the student cannot see it yet. Resolve the issues above, then mark it Ready for Student Review.'
      : data.status === 'Ready for Student Review' ? 'This schedule is ready for the student to review.' : 'This draft is complete but not yet marked Ready for Student Review.'}</p>}
    {!data.registeredCourses.length && <p className="schedule-help" role="status">No courses or timetable slots have been assigned yet.</p>}
    <div className="directory-panel schedule-block"><h3>Weekly calendar</h3><WeeklyCalendar slots={data.schedule}/></div>
    <div className="directory-panel schedule-block"><h3>Registered courses</h3>
      <div className="student-table-wrap"><table className="student-table schedule-table"><thead><tr><th>Course</th><th>Name</th><th>Credit hours</th></tr></thead>
        <tbody>{data.registeredCourses.map(c => <tr key={c.courseCode}
          className={chooseCourse ? 'schedule-course-row' : undefined}
          tabIndex={chooseCourse ? 0 : undefined}
          aria-label={chooseCourse ? `View assigned components for ${c.courseCode}, ${c.courseName}` : undefined}
          onClick={chooseCourse ? () => setCourse(c.courseCode) : undefined}
          onKeyDown={chooseCourse ? event => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); setCourse(c.courseCode); } } : undefined}
        ><td>{chooseCourse ? <button className="text-button" onClick={() => setCourse(c.courseCode)} aria-pressed={course === c.courseCode}>{c.courseCode}</button> : c.courseCode}</td><td>{c.courseName}</td><td>{c.creditHours ?? 'Not provided'}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan="2">Total registered credit hours</td><td>{data.totalCreditHours ?? 'Unavailable — missing course credits'}</td></tr></tfoot></table></div>
    </div>
    {course && <section className="directory-panel schedule-block print-hide" aria-label="Selected course details"><h3>{course} · Assigned components</h3>
      <div className="student-table-wrap"><table className="student-table schedule-table schedule-component-table"><thead><tr><th>Component</th><th>Day</th><th>Time</th><th>Room</th></tr></thead>
        <tbody>{selectedSlots.map((s,i) => <tr key={`${s.slotId || s.type}-${i}`}><td>{s.type}{s.meetingNumber ? ` · Meeting ${s.meetingNumber}` : ''}</td><td>{s.day}</td><td>{s.startTime}–{s.endTime}</td><td>{s.location}</td></tr>)}</tbody></table></div>
      <button className="subtle-button" onClick={() => setCourse('')}>Close course details</button></section>}
  </>;
}
export function ScheduleReader({ termId, studentId, role, attempt, onRetry, initialRecordId }) {
  const self = role.endsWith('_STUDENT');
  const [data, setData] = useState(null), [error, setError] = useState(''), [missing, setMissing] = useState(''), [loading, setLoading] = useState(false);
  const [printLoading, setPrintLoading] = useState(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController(); let current = true;
    setData(null); setError(''); setMissing(''); setLoading(true);
    const path = self ? '/my/schedule' : `/student/${encodeURIComponent(studentId)}/weekly-schedule`;
    request(`/scheduling${path}?termId=${encodeURIComponent(termId)}`, { signal: controller.signal })
      .then(value => { if (current) setData(value); }).catch(e => { if (current && e.name !== 'AbortError') (!self && e.status === 404 && /schedule/i.test(e.message) ? setMissing : setError)(failureText(e)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, studentId, self, attempt]);
  useEffect(() => {
    if (!self || data?.status !== 'Processed') return;
    document.documentElement.classList.add('schedule-print-root');
    return () => document.documentElement.classList.remove('schedule-print-root');
  }, [self, data]);
  const print = async () => {
    setPrintLoading(true); setError('');
    try {
      const fresh = await request(`/scheduling/my/processed-schedule?termId=${encodeURIComponent(termId)}`);
      if (!mounted.current) return;
      setData(fresh); requestAnimationFrame(() => requestAnimationFrame(() => { if (mounted.current) window.print(); }));
    } catch (e) { if (mounted.current) setError(failureText(e)); } finally { if (mounted.current) setPrintLoading(false); }
  };
  return <section className={`schedule-page ${data?.status === 'Processed' && self ? 'schedule-printable' : 'print-hide'}`}>
    {loading && <p role="status">Loading schedule…</p>}
    {error && <p className="api-error print-hide" role="alert"><span>{error}</span>{onRetry && <button type="button" className="subtle-button" onClick={onRetry}>Retry</button>}</p>}
    {missing && <div className="empty-state print-hide" role="status"><b>No schedule for this term</b><span>{missing}</span></div>}
    {data && <><div className="section-heading"><h3>{self ? 'My schedule' : 'Student schedule'}</h3>
      {self && data.status === 'Processed' && <button className="btn-primary print-hide" onClick={print} disabled={printLoading}>{printLoading ? 'Checking schedule…' : 'Print / Save as PDF'}</button>}</div>
      <ScheduleDetails data={data} chooseCourse staffNotice={!self}/>
      {self && <CalendarSyncCard termId={termId} scheduleStatus={data.status} />}
    </>}
    {role === 'ADVISING_STUDENT' && <>
      <StudentSlotChangeRequests termId={termId} schedule={data} initialRecordId={initialRecordId}/>
      <StudentAdvisingRequests termId={termId} schedule={data} initialRecordId={initialRecordId}/>
    </>}
  </section>;
}
export default function ProcessedSchedule({ initialView = 'schedule', initialTermId = '', initialRecordId = null }) {
  const { user } = useAuth(); const staff = !user.role.endsWith('_STUDENT');
  const [terms, setTerms] = useState([]), [termId, setTermId] = useState(''), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const [view, setView] = useState(['eligible', 'mine', 'circles'].includes(initialView) ? 'destinations' : 'schedule');
  const [studentInput, setStudentInput] = useState(''), [studentId, setStudentId] = useState(''), [attempt, setAttempt] = useState(0), [termAttempt, setTermAttempt] = useState(0);
  const [studentMatches, setStudentMatches] = useState([]), [studentSearchError, setStudentSearchError] = useState(''), [studentSearchLoading, setStudentSearchLoading] = useState(false);
  const [refreshingSchedule, setRefreshingSchedule] = useState(false);
  const refreshTimer = useRef(null);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  const refreshSchedule = () => {
    setRefreshingSchedule(true);
    setAttempt(value => value + 1);
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => setRefreshingSchedule(false), 900);
  };
  useEffect(() => {
    let current = true; setLoading(true); setError('');
    getAcademicTerms().then(list => { if (current) { setTerms(list); setTermId(list.some(term => term.id === initialTermId) ? initialTermId : ''); } })
      .catch(e => { if (current) setError(failureText(e)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [termAttempt]);
  useEffect(() => {
    if (!staff || !studentInput.trim()) { setStudentMatches([]); setStudentSearchError(''); setStudentSearchLoading(false); return undefined; }
    let current = true; const controller = new AbortController(); setStudentSearchLoading(true); setStudentSearchError(''); setStudentMatches([]);
    const params = new URLSearchParams({ q: studentInput.trim(), searchBy: 'studentId' });
    if (termId) params.set('termId', termId);
    request(`/scheduling/students?${params}`, { signal: controller.signal })
      .then((value) => { if (current) setStudentMatches(value.students || []); })
      .catch((failure) => { if (current && failure.name !== 'AbortError') setStudentSearchError(failureText(failure)); })
      .finally(() => { if (current) setStudentSearchLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [staff, termId, studentInput]);
  return <div className={`portal-content scheduling-workspace${user.role === 'ADVISING_STUDENT' ? ' advising-student-schedule' : ''}`}>
    <div className="section-heading print-hide"><div><h2>{user.role === 'COORDINATOR' ? 'Standard schedules' : staff ? 'Student schedules' : 'My timetable'}</h2>{user.role === 'ADVISING_STUDENT' && termId && <button type="button" className="icon-button schedule-refresh-icon advising-schedule-refresh" onClick={refreshSchedule} disabled={refreshingSchedule} aria-label="Refresh schedule" title="Refresh schedule"><RefreshCw size={17} className={refreshingSchedule ? 'is-refreshing' : ''} aria-hidden="true"/></button>}</div>
      <label className="academic-record-term schedule-term-picker"><span className="academic-record-term-label">Academic term</span><span className="academic-record-term-select"><select aria-label="Academic term" value={termId} onChange={e => setTermId(e.target.value)} disabled={loading}>
        <option value="">Choose term</option>{terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select><ChevronDown size={20} aria-hidden="true"/></span></label></div>
    {user.role === 'NORMAL_STUDENT' && <div className="academic-tabs schedule-view-tabs print-hide" aria-label="Schedule views">
      <button className={`subtle-button${view === 'schedule' ? ' current' : ''}`} aria-pressed={view === 'schedule'} onClick={() => setView('schedule')}>My schedule</button>
      <button className={`subtle-button${view === 'destinations' ? ' current' : ''}`} aria-pressed={view === 'destinations'} onClick={() => setView('destinations')}>Swap destination groups</button>
    </div>}
    {loading && <p role="status">Loading terms…</p>}
    {error && <p role="alert">{error} <button onClick={() => setTermAttempt(v => v + 1)}>Retry</button></p>}
    {!loading && !error && !terms.length && <p>No academic terms exist yet. Ask the administrator to create one.</p>}
    {!staff && !loading && !error && terms.length > 0 && !termId && <p role="status">Choose an academic term to view {view === 'destinations' ? 'eligible swap destination groups' : 'your schedule'}.</p>}
      {staff && <div className="directory-panel schedule-lookup print-hide"><h3>View a student's schedule</h3><p>Enter a student ID to open that student's weekly schedule for the selected term.</p>
        <form className="schedule-controls" onSubmit={e => { e.preventDefault(); setStudentId(studentInput.trim()); setAttempt(v => v + 1); }}>
          <label>Student ID <input required pattern=".*\S.*" title="Enter a student ID." value={studentInput} onChange={e => { setStudentInput(e.target.value); setStudentId(''); }} placeholder="64-12345"/></label><button className="btn-primary">View schedule</button>
          {termId && studentId && <button type="button" className="subtle-button" onClick={() => setAttempt(v => v + 1)}>Refresh schedule</button>}
        </form>
        {!termId && <p className="schedule-help" role="status">You can search for a student now. Choose an academic term to view their schedule.</p>}
        {studentSearchLoading && <p className="schedule-help" role="status">Loading students…</p>}
        {studentSearchError && <p className="api-error" role="alert">{studentSearchError}</p>}
        {!studentSearchLoading && !studentSearchError && studentMatches.length > 0 && <div className="schedule-student-results">
          {studentMatches.map((student) => <button type="button" className={`schedule-student-option ${student.studentId === studentInput ? 'selected' : ''}`} key={student.id} onClick={() => { setStudentInput(student.studentId); setStudentId(student.studentId); setAttempt(v => v + 1); }}>
            <span><b>{student.fullName}</b><small>{student.studentId} · {student.type} · {student.major} semester {student.semester}</small></span>
            <span className={student.assignment ? 'workflow-label green' : 'workflow-label gray'}><i/>{!termId ? 'Choose a term' : student.assignment ? student.assignment.status : 'No term schedule'}</span>
          </button>)}
        </div>}
        {!studentSearchLoading && !studentSearchError && studentInput.trim() && studentMatches.length === 0 && <p className="schedule-help">No student ID matches this search.</p>}
      </div>}
    {termId && <>
      {!staff && user.role !== 'ADVISING_STUDENT' && <button type="button" className="icon-button schedule-refresh-icon print-hide" onClick={refreshSchedule} disabled={refreshingSchedule} aria-label="Refresh schedule" title="Refresh schedule"><RefreshCw size={17} className={refreshingSchedule ? 'is-refreshing' : ''} aria-hidden="true"/></button>}
      {user.role === 'NORMAL_STUDENT' && view === 'destinations'
        ? <SwapDestinationGroups key={`${termId}:${attempt}`} termId={termId} initialView={initialView}/>
        : (!staff || studentId) && <ScheduleReader key={`${termId}:${studentId}:${attempt}`} termId={termId} studentId={studentId} role={user.role} attempt={attempt} initialRecordId={initialRecordId}/>}
    </>}
    {termId && user.role === 'COORDINATOR' && <TemplateManager key={termId} termId={termId} onAssigned={id => { setStudentInput(id); setStudentId(id); setAttempt(v => v + 1); }}/>}
  </div>;
}
