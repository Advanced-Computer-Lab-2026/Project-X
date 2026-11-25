import CampusBanner from './CampusBanner.jsx';
import React, { useEffect, useState } from 'react';
import { BookOpen, CalendarDays, ClipboardList } from 'lucide-react';
import { getAcademicTerms, request } from '../api.js';

export default function StudentDashboard({ user, onNavigate }) {
  const [terms, setTerms] = useState([]), [termId, setTermId] = useState('');
  const [schedule, setSchedule] = useState(null), [loading, setLoading] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    getAcademicTerms().then(value => { if (current) { setTerms(value); setError(''); } }).catch(failure => { if (current) setError(failure.message); });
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
  return <main className="student-dashboard">
    <CampusBanner student name={user.fullName}/>
    <section className="portal-content student-shortcuts">
      <nav className="dashboard-shortcuts" aria-label="Student shortcuts">
        <button className="subtle-button" onClick={() => onNavigate('Scheduling')}><CalendarDays size={19}/>My schedule</button>
        <button className="subtle-button" onClick={() => onNavigate('history')}><BookOpen size={19}/>Academic history</button>
        <button className="subtle-button" onClick={() => onNavigate(user.role === 'ADVISING_STUDENT' ? 'preferences' : 'transcript')}><ClipboardList size={19}/>{user.role === 'ADVISING_STUDENT' ? 'Scheduling preferences' : 'Transcript'}</button>
      </nav>
    </section>
    <section className="portal-content"><div className="section-heading"><h2>This term</h2><label>Academic term<select aria-label="Academic term" value={termId} onChange={event => setTermId(event.target.value)}><option value="">Choose term</option>{terms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      {error && <p role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
      {!termId && <p className="table-muted">Choose an academic term to see your schedule status and deadline.</p>}
      {loading && termId && <p role="status">Loading your schedule status...</p>}
      {message && <p role="status">{message} <button className="text-button" onClick={() => onNavigate('Scheduling')}>Open scheduling</button></p>}
      {schedule && <dl className="dashboard-facts"><div><dt>Schedule</dt><dd>{schedule.status}</dd></div><div><dt>Group</dt><dd>{schedule.group?.name || 'Not assigned'}</dd></div><div><dt>Registered courses</dt><dd>{schedule.registeredCourses?.length ?? 0}</dd></div><div><dt>Credit hours</dt><dd>{schedule.totalCreditHours ?? 'Not available'}</dd></div></dl>}
      {deadline && <p className="deadline-note">{user.role === 'NORMAL_STUDENT' ? 'Whole-schedule swap' : 'Advising'} deadline: <strong>{new Date(deadline).toLocaleDateString('en-GB')}</strong>{Date.now() > new Date(deadline).getTime() ? ' · Closed' : ''}</p>}
    </section>
  </main>;
}
