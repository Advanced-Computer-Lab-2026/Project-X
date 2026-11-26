import React, { useEffect, useState } from 'react';
import { Users, BookOpen, GraduationCap, CalendarDays, ClipboardList, UserRound, Clock3 } from 'lucide-react';
import { request } from '../api.js';

const configuration = {
  ADMINISTRATOR: {
    metrics: [['students', 'Student records'], ['activeStudents', 'Active student accounts'], ['staff', 'Staff accounts'], ['draftOfferings', 'Draft offerings · all terms']],
    shortcuts: [['Students', 'Students', Users], ['Offerings', 'Course offerings', BookOpen], ['Academic', 'Academic configuration', CalendarDays]],
  },
  COORDINATOR: {
    metrics: [['normalStudents', 'Normal students'], ['advisingStudents', 'Advising students'], ['unassignedAdvising', 'Active advising students without an advisor'], ['activeAdvisors', 'Active advisors']],
    shortcuts: [['Advising', 'Advising students', GraduationCap], ['Advising', 'Course removal requests', ClipboardList, 'requests'], ['Scheduling', 'Standard schedules', BookOpen], ['Advisors', 'Advisor membership', UserRound]],
  },
  ADVISOR: {
    metrics: [['assignedStudents', 'Assigned advising students'], ['activeAssigned', 'Active assigned students'], ['pendingSlots', 'Pending slot changes · all terms'], ['pendingExceptions', 'Pending removal requests · all terms']],
    shortcuts: [['Advising', 'Advising students', GraduationCap], ['Advising', 'Slot-change requests', CalendarDays, 'slots'], ['Advising', 'Course removal requests', ClipboardList, 'requests']],
  },
};

export default function StaffDashboard({ user, terms, termsLoading, termsError, onNavigate, onOpenStudent }) {
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    request('/dashboard/staff', { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(failure => { if (!controller.signal.aborted) setError(`${failure.message} ${failure.hint || ''}`); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [user.id, user.role, attempt]);
  const config = configuration[user.role];
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const deadlines = terms.flatMap(term => ['advisingDeadline', ...(user.role === 'ADVISOR' ? [] : ['swapDeadline'])].map(field => ({ term, field, date: term[field] })))
    .filter(item => item.date && item.date.slice(0,10) >= today).sort((a,b) => a.date.localeCompare(b.date)).slice(0,3);
  return <div className="staff-dashboard">
    <nav className="dashboard-shortcuts staff-shortcuts" aria-label="Workspace shortcuts">{config.shortcuts.map(([section,label,Icon,tab]) => <button className="dashboard-shortcut" type="button" key={label} onClick={() => onNavigate(section, tab)}><span className="shortcut-symbol"><Icon size={21}/></span>{label}</button>)}</nav>
    {loading && <p role="status">Loading your workspace overview...</p>}
    {error && <p className="api-error" role="alert">{error}<button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry overview</button></p>}
    {data && !error && <dl className="staff-dashboard-metrics" aria-label="Workspace totals">{config.metrics.map(([key,label]) => <div key={key}><dt>{label}</dt><dd>{data.counts[key] ?? 'Not available'}</dd></div>)}</dl>}
    <div className="dashboard-content staff-dashboard-content">
      <section className="dashboard-term" aria-labelledby="staff-deadlines-title"><h2 id="staff-deadlines-title"><Clock3 size={20}/>Upcoming deadlines</h2>
        {termsLoading ? <p role="status">Loading deadlines...</p> : termsError ? <p role="alert">{termsError}</p> : deadlines.length ? <ul className="dashboard-deadlines">{deadlines.map(item => <li key={`${item.term.id}:${item.field}`}>
          <time className="deadline-stamp" dateTime={item.date}><b>{new Date(item.date).toLocaleDateString('en-GB', { day: '2-digit' })}</b><span>{new Date(item.date).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</span></time>
          <div><b>{item.term.name}</b><span>{item.field === 'swapDeadline' ? 'Whole-schedule swaps' : 'Advising'}</span></div>
        </li>)}</ul> : <p className="table-muted">No upcoming deadlines are listed.</p>}
      </section>
      <section className="dashboard-academic" aria-labelledby="staff-students-title"><h2 id="staff-students-title"><Users size={21}/>{user.role === 'ADVISOR' ? 'Your assigned students' : 'Student records'}</h2>
        {data && !error && (data.students.length ? <div className="staff-student-preview" role="list">{data.students.map(student => <div className="staff-student-row" role="listitem" key={student.id}>
          <button className="text-button" type="button" onClick={() => onOpenStudent(student)}><b>{student.fullName}</b><span>{student.studentId} · {student.major} · Semester {student.semester}</span></button>
          <span className={`account-label ${student.accountStatus === 'ACTIVE' ? 'active' : 'inactive'}`}><i/>{student.accountStatus === 'ACTIVE' ? 'Active' : 'Inactive'}</span>
        </div>)}</div> : <p className="table-muted">{user.role === 'ADVISOR' ? 'No advising students are assigned to you yet.' : 'No student records are available.'}</p>)}
        <button className="text-button dashboard-directory-link" onClick={() => onNavigate(user.role === 'ADVISOR' ? 'Advising' : 'Students')}>{user.role === 'ADVISOR' ? 'Open advising workspace' : 'Open student directory'}</button>
      </section>
    </div>
  </div>;
}
