import CampusBanner from './CampusBanner.jsx';
import React, { useEffect, useState } from 'react';
import { BookOpen, CalendarDays, ClipboardList, GraduationCap, Clock3, Sparkles } from 'lucide-react';
import { getAcademicTerms, request } from '../api.js';

export default function StudentDashboard({ user, onNavigate }) {
  const [terms, setTerms] = useState([]), [termId, setTermId] = useState('');
  const [termsLoading, setTermsLoading] = useState(true);
  const [record, setRecord] = useState(null), [recordError, setRecordError] = useState('');
  const [recordLoading, setRecordLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setRecordLoading(true); setRecordError('');
    request('/advising-students/me', { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setRecord(value.student); })
      .catch(failure => { if (!controller.signal.aborted) setRecordError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setRecordLoading(false); });
    return () => controller.abort();
  }, [user.id]);
  const [schedule, setSchedule] = useState(null), [loading, setLoading] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setTermsLoading(true);
    getAcademicTerms().then(value => { if (current) { setTerms(value); setError(''); } }).catch(failure => { if (current) setError(failure.message); }).finally(() => { if (current) setTermsLoading(false); });
    return () => { current = false; };
  }, [attempt]);
  useEffect(() => {
    const controller = new AbortController();
    setSchedule(null); setMessage('');
    if (!termId) return;
    setLoading(true);
    request(`/scheduling/my/schedule?termId=${encodeURIComponent(termId)}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setSchedule(value); })
      .catch(failure => { if (!controller.signal.aborted) setMessage(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [termId, attempt]);
  const term = terms.find(item => item.id === termId);
  const deadline = term?.[user.role === 'NORMAL_STUDENT' ? 'swapDeadline' : 'advisingDeadline'];
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const deadlineField = user.role === 'NORMAL_STUDENT' ? 'swapDeadline' : 'advisingDeadline';
  const upcoming = terms.filter(item => item[deadlineField] && item[deadlineField].slice(0,10) >= today)
    .sort((a,b) => a[deadlineField].localeCompare(b[deadlineField])).slice(0,3);
  const dateStamp = value => <time className="deadline-stamp" dateTime={value}><b>{new Date(value).toLocaleDateString('en-GB', { day: '2-digit' })}</b><span>{new Date(value).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</span></time>;
  return <main className="student-dashboard">
    <CampusBanner student name={user.fullName}/>
    <section className="portal-content student-shortcuts">
      <nav className="dashboard-shortcuts" aria-label="Student shortcuts">
        <button className="dashboard-shortcut shortcut-schedule" onClick={() => onNavigate('Scheduling')}><span className="shortcut-symbol"><CalendarDays size={21}/></span>My schedule</button>
        <button className="dashboard-shortcut" onClick={() => onNavigate('history')}><span className="shortcut-symbol"><BookOpen size={21}/></span>Academic history</button>
        <button className="dashboard-shortcut" onClick={() => onNavigate(user.role === 'ADVISING_STUDENT' ? 'preferences' : 'transcript')}><span className="shortcut-symbol"><ClipboardList size={21}/></span>{user.role === 'ADVISING_STUDENT' ? 'Scheduling preferences' : 'Transcript'}</button>
        {user.role === 'ADVISING_STUDENT' && <button className="dashboard-shortcut" onClick={() => onNavigate('recovery-planner')}><span className="shortcut-symbol"><Sparkles size={21}/></span>Recovery planner</button>}
      </nav>
    </section>
    <section className="portal-content dashboard-content" aria-label="Student overview">
      <section className="dashboard-term" aria-labelledby="term-overview-title">
        <h2 id="term-overview-title"><CalendarDays size={20}/>Term overview</h2>
        <label className="dashboard-term-selector">Academic term
          <select aria-label="Academic term" value={termId} onChange={event => setTermId(event.target.value)} disabled={termsLoading || Boolean(error)}><option value="">{termsLoading ? 'Loading terms...' : 'Choose term'}</option>{terms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        </label>
        {loading && termId && <p role="status">Loading your schedule status...</p>}
        {message && <p role="status">{message} <button className="text-button" onClick={() => onNavigate('Scheduling')}>Open scheduling</button></p>}
        {schedule && <dl className="dashboard-registration">
          <div><dt>Schedule</dt><dd>{schedule.status}</dd></div><div><dt>Group</dt><dd>{schedule.group?.name || 'Not assigned'}</dd></div>
          <div><dt>Registered courses</dt><dd>{schedule.registeredCourses?.length ?? 0}</dd></div><div><dt>Credit hours</dt><dd>{schedule.totalCreditHours ?? 'Not available'}</dd></div>
        </dl>}
        <div className="dashboard-deadline-section">
          <h3 id="upcoming-deadlines-title"><Clock3 size={16}/>{termId ? 'Term deadline' : 'Upcoming deadlines'}</h3>
          {termsLoading ? <p role="status">Loading deadlines...</p> : error ? <p role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>
            : termId ? deadline ? <div className="selected-deadline">{dateStamp(deadline)}<div><b>{term.name}</b><span>{user.role === 'NORMAL_STUDENT' ? 'Whole-schedule swaps' : 'Advising'}</span>{today > deadline.slice(0,10) && <strong>Closed</strong>}</div></div> : <p className="table-muted">No deadline is listed for this term.</p>
              : upcoming.length ? <ul className="dashboard-deadlines">{upcoming.map(item => <li key={item.id}>{dateStamp(item[deadlineField])}<div><b>{item.name}</b><span>{user.role === 'NORMAL_STUDENT' ? 'Whole-schedule swaps' : 'Advising'}</span></div></li>)}</ul>
                : <p className="table-muted">No upcoming {user.role === 'NORMAL_STUDENT' ? 'swap' : 'advising'} deadlines are listed.</p>}
        </div>
      </section>
      <section className="dashboard-academic" aria-labelledby="academic-snapshot-title">
        <h2 id="academic-snapshot-title"><GraduationCap size={21}/>Academic overview</h2>
        {recordLoading && <p role="status">Loading your academic record...</p>}
        {recordError && <p role="alert">{recordError} <button className="text-button" onClick={() => onNavigate('history')}>Open academic history</button></p>}
        {record && <dl className="academic-facts">
          <div className="academic-id"><dt>Student ID</dt><dd>{record.studentId || 'Not available'}</dd></div>
          <div className="academic-programme"><dt>Programme</dt><dd>{record.major || 'Not available'}<span className="academic-semester">Semester {record.semester ?? 'not available'}</span></dd></div>
          <div className="academic-credits"><dt>Completed credit hours</dt><dd>{record.completedHours ?? 'Not available'}</dd></div>
          <div className="academic-standing"><dt>Academic standing</dt><dd><span className={`standing-indicator${/probation/i.test(record.standing || '') ? ' is-probation' : /good academic standing/i.test(record.standing || '') ? '' : ' is-neutral'}`}>{record.standing || 'Not available'}</span></dd></div>
          {user.role === 'ADVISING_STUDENT' && <div className="academic-advisor"><dt>Assigned advisor</dt><dd>{record.advisor?.fullName || 'Not yet assigned'}</dd></div>}
        </dl>}
      </section>
    </section>
  </main>;
}
