import React, { useEffect, useState } from 'react';
import { Calendar, ChevronDown, LoaderCircle, Printer, RotateCw, TriangleAlert } from 'lucide-react';
import { getAcademicTerms } from '../api.js';
import { useAuth } from '../hooks/useAuth.js';
import BrandMark from '../components/BrandMark.jsx';
import { getMyProcessedSchedule } from './api.js';
import './schedule.css';

const today = () => new Date().toISOString().slice(0, 10);
// Open on the term that is running today; otherwise the newest one (the list arrives newest first).
const defaultTermId = (terms) => (terms.find((term) => term.termStart <= today() && today() <= term.termEnd) || terms[0])?.id || '';
const timeRange = (slot) => (slot.startTime && slot.endTime ? `${slot.startTime} – ${slot.endTime}` : slot.startTime || slot.endTime || '—');

function StatePanel({ icon, title, text, onRetry }) {
  return <div className="directory-panel print-hide"><div className="empty-state">{icon}<b>{title}</b><span>{text}</span>
    {onRetry && <button className="subtle-button" onClick={onRetry}><RotateCw size={14}/>Try again</button>}
  </div></div>;
}

// FR49: Download/Print Processed Schedule
export default function ProcessedSchedule() {
  const { user } = useAuth();
  const [terms, setTerms] = useState([]);
  const [termsError, setTermsError] = useState('');
  const [termsLoading, setTermsLoading] = useState(true);
  const [termId, setTermId] = useState('');
  const [result, setResult] = useState({ status: 'idle', data: null, message: '' });
  // Bumping an attempt counter re-runs the matching load below; that is all "Try again" does.
  const [termsAttempt, setTermsAttempt] = useState(0);
  const [scheduleAttempt, setScheduleAttempt] = useState(0);

  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('projectx-theme') === 'dark' ? 'dark' : 'light';
    // Lets schedule.css whiten the sheet behind this page when printing, without touching other pages.
    document.documentElement.classList.add('schedule-print-root');
    return () => document.documentElement.classList.remove('schedule-print-root');
  }, []);

  useEffect(() => {
    let cancelled = false;
    setTermsLoading(true);
    setTermsError('');
    getAcademicTerms()
      .then((list) => { if (!cancelled) { setTerms(list); setTermId(defaultTermId(list)); } })
      .catch((failure) => { if (!cancelled) setTermsError(failure.message); })
      .finally(() => { if (!cancelled) setTermsLoading(false); });
    return () => { cancelled = true; };
  }, [termsAttempt]);

  useEffect(() => {
    if (!termId) return undefined;
    const controller = new AbortController();
    // Once a newer term or retry has started, nothing from this request may touch the page.
    let current = true;
    setResult({ status: 'loading', data: null, message: '' });
    getMyProcessedSchedule(termId, controller.signal)
      .then((data) => { if (current) setResult({ status: 'ready', data, message: '' }); })
      .catch((failure) => {
        if (!current || failure.name === 'AbortError') return;
        // 404 means the student has nothing assigned for this term; anything else is a real failure.
        setResult({ status: failure.status === 404 ? 'none' : 'error', data: null, message: failure.message });
      });
    return () => { current = false; controller.abort(); };
  }, [termId, scheduleAttempt]);

  const schedule = result.data;
  const hasCourses = Boolean(schedule && schedule.registeredCourses.length);

  return <div className="app schedule-page">
    <header className="topbar">
      <div className="brand"><BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>GERMAN UNIVERSITY IN CAIRO</small></span></div>
      <div className="header-actions"><div className="user-menu"><span>{user.fullName}</span></div></div>
    </header>

    <main className="portal-content">
      <section className="directory-section" aria-labelledby="schedule-title">
        <div className="section-heading">
          <div>
            <div className="eyebrow">NORMAL STUDENT <span className="eyebrow-dot">·</span> FR-49</div>
            <h2 id="schedule-title">My schedule<span className="title-period">.</span></h2>
            <p>Your processed schedule for the selected academic term.</p>
          </div>
          <div className="heading-actions print-hide">
            {terms.length > 0 && <label className="filter-select-wrap">
              <span className="sr-only">Academic term</span>
              <select className="filter-select" value={termId} onChange={(event) => setTermId(event.target.value)}>
                {terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
              </select>
              <ChevronDown size={12}/>
            </label>}
            {hasCourses && <button className="btn-primary" onClick={() => window.print()}><Printer size={15}/>Print / Download PDF</button>}
          </div>
        </div>

        {termsLoading && <StatePanel icon={<LoaderCircle size={22}/>} title="Loading academic terms" text="Fetching the terms you can choose from."/>}
        {!termsLoading && termsError && <StatePanel icon={<TriangleAlert size={22}/>} title="We could not load the academic terms" text={termsError} onRetry={() => setTermsAttempt((attempt) => attempt + 1)}/>}
        {!termsLoading && !termsError && terms.length === 0 && <StatePanel icon={<Calendar size={22}/>} title="No academic terms yet" text="Your schedule will appear here once an academic term has been set up."/>}

        {result.status === 'loading' && <StatePanel icon={<LoaderCircle size={22}/>} title="Loading your schedule" text="Fetching your assigned schedule for this term."/>}
        {result.status === 'error' && <StatePanel icon={<TriangleAlert size={22}/>} title="We could not load your schedule" text={`${result.message} Please try again, or choose another term.`} onRetry={() => setScheduleAttempt((attempt) => attempt + 1)}/>}
        {result.status === 'none' && <StatePanel icon={<Calendar size={22}/>} title="No schedule for this term" text={`${result.message} Choose another term, or contact the scheduling office.`}/>}

        {schedule && <>
          <div className="directory-panel schedule-summary">
            <div className="detail-grid">
              <div><small>STUDENT</small><b>{schedule.student.fullName}</b></div>
              <div><small>STUDENT ID</small><b>{schedule.student.studentId}</b></div>
              <div><small>MAJOR · SEMESTER</small><b>{schedule.student.major} · {schedule.student.semester}</b></div>
              <div><small>ACADEMIC TERM</small><b>{schedule.academicTerm.name}</b></div>
              <div><small>GROUP</small><b>{schedule.group.name}</b></div>
              <div><small>TOTAL CREDIT HOURS</small><b>{schedule.totalCreditHours}</b></div>
            </div>
          </div>

          {!hasCourses && <StatePanel icon={<Calendar size={22}/>} title="Your schedule has no courses yet" text="A group is assigned to you for this term, but it does not contain any courses. Contact the scheduling office."/>}

          {hasCourses && <div className="directory-panel schedule-block">
            <div className="academic-panel-head"><div><h3>Registered courses</h3><p>Each course is counted once towards your credit hours.</p></div><span className="member-count">{schedule.registeredCourses.length} {schedule.registeredCourses.length === 1 ? 'COURSE' : 'COURSES'}</span></div>
            <div className="student-table-wrap"><table className="student-table schedule-table">
              <thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>CREDIT HOURS</th></tr></thead>
              <tbody>{schedule.registeredCourses.map((course) => <tr key={course.courseCode}><td><b>{course.courseCode}</b></td><td className="schedule-wrap">{course.courseName}</td><td>{course.creditHours}</td></tr>)}</tbody>
              <tfoot><tr><td colSpan="2"><b>Total credit hours</b></td><td><b>{schedule.totalCreditHours}</b></td></tr></tfoot>
            </table></div>
          </div>}

          {hasCourses && <div className="directory-panel schedule-block">
            <div className="academic-panel-head"><div><h3>Weekly timetable</h3><p>Ordered by day, then period.</p></div><span className="member-count">{schedule.schedule.length} {schedule.schedule.length === 1 ? 'SLOT' : 'SLOTS'}</span></div>
            {schedule.schedule.length === 0
              ? <div className="empty-state"><Calendar size={22}/><b>No timetable slots yet</b><span>Your courses have no scheduled slots for this term.</span></div>
              : <div className="student-table-wrap"><table className="student-table schedule-table">
                <thead><tr><th>DAY</th><th>PERIOD</th><th>TIME</th><th>COURSE</th><th>TYPE</th><th>LOCATION</th></tr></thead>
                <tbody>{schedule.schedule.map((slot, index) => <tr key={`${slot.offeringId}-${slot.day}-${slot.period}-${slot.type}-${index}`}>
                  <td><b>{slot.day}</b></td><td>{slot.period}</td><td>{timeRange(slot)}</td>
                  <td className="schedule-wrap"><b>{slot.courseCode}</b> <span className="table-muted">{slot.courseName}</span></td>
                  <td>{slot.type}</td><td>{slot.location}</td>
                </tr>)}</tbody>
              </table></div>}
          </div>}

          <p className="schedule-print-note">Printed from Project-X on {new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.</p>
        </>}
      </section>
    </main>
  </div>;
}
