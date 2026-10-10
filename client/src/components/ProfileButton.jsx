import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { UserRound, X } from 'lucide-react';
import { api } from '../api.js';
import { readTargetAcademicTermId, saveTargetAcademicTermId } from '../academicTermSelection.js';

const roleLabels = {
  ADMINISTRATOR: 'Administrator', COORDINATOR: 'Coordinator', ADVISOR: 'Advisor',
  NORMAL_STUDENT: 'Normal Student', ADVISING_STUDENT: 'Advising Student',
};
const display = (value) => value === undefined || value === null || value === '' ? 'Not available' : value;

function ProfileDialog({ onClose }) {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [terms, setTerms] = useState([]);
  const [termId, setTermId] = useState('');
  const [termsLoading, setTermsLoading] = useState(false);
  const [termsError, setTermsError] = useState('');
  const [termsAttempt, setTermsAttempt] = useState(0);
  const [schedule, setSchedule] = useState(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleAttempt, setScheduleAttempt] = useState(0);
  const student = profile && ['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(profile.role);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeRef.current?.focus();
    return () => previousFocus?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.get('/auth/profile', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setProfile(data.user); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (!student) return undefined;
    const controller = new AbortController();
    setTermsLoading(true); setTermsError('');
    setTermId(''); setSchedule(null);
    api.get('/academic-terms', { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setTerms(data);
        setTermId(readTargetAcademicTermId(data));
      })
      .catch((failure) => { if (!controller.signal.aborted) setTermsError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setTermsLoading(false); });
    return () => controller.abort();
  }, [student, termsAttempt]);

  useEffect(() => {
    setSchedule(null); setScheduleError('');
    if (!termId) { setScheduleLoading(false); return undefined; }
    const controller = new AbortController();
    setScheduleLoading(true);
    api.get(`/auth/profile?academicTermId=${encodeURIComponent(termId)}`, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setSchedule(data.user); })
      .catch((failure) => { if (!controller.signal.aborted) setScheduleError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setScheduleLoading(false); });
    return () => controller.abort();
  }, [termId, scheduleAttempt]);

  function selectTerm(value) {
    setSchedule(null); setScheduleError('');
    setTermId(saveTargetAcademicTermId(terms, value));
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    if (event.key !== 'Tab') return;
    const controls = dialogRef.current.querySelectorAll('button:not(:disabled), select:not(:disabled), a[href]');
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  return createPortal(<div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} className="modal identity-profile" role="dialog" aria-modal="true" aria-labelledby="my-profile-title" onKeyDown={handleKeyDown}>
      <button ref={closeRef} type="button" className="modal-close" aria-label="Close my profile" onClick={onClose}><X size={17}/></button>
      <div className="modal-icon"><UserRound size={18}/></div>
      <div className="eyebrow">YOUR ACCOUNT</div><h2 id="my-profile-title">My profile</h2>
      {loading ? <p role="status">Loading your profile…</p> : error ? <>
        <p className="identity-error" role="alert">{error}</p>
        <button type="button" className="subtle-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
      </> : profile && <>
        <dl className="identity-profile-grid">
          <div><dt>Full name</dt><dd>{display(profile.fullName)}</dd></div>
          <div><dt>GUC email</dt><dd>{display(profile.email)}</dd></div>
          <div><dt>Role</dt><dd>{roleLabels[profile.role] || display(profile.role)}</dd></div>
          {student && <>
            <div><dt>Student ID</dt><dd>{display(profile.studentId)}</dd></div>
            <div><dt>Student type</dt><dd>{display(profile.type)}</dd></div>
            <div><dt>Major</dt><dd>{display(profile.major)}</dd></div>
            <div><dt>Current semester</dt><dd>{display(profile.semester)}</dd></div>
            <div><dt>Academic standing</dt><dd>{display(profile.standing)}</dd></div>
            <div><dt>Assigned advisor</dt><dd>{profile.advisor ? <>{profile.advisor.fullName}<br/>{profile.advisor.email}</> : profile.type === 'Normal' ? 'Not applicable' : 'No advisor assigned'}</dd></div>
          </>}
        </dl>
        {student && <section className="identity-profile-schedule" aria-label="Schedule status">
          <label htmlFor="profile-academic-term">Academic term</label>
          <select id="profile-academic-term" value={termId} onChange={(event) => selectTerm(event.target.value)} disabled={termsLoading || Boolean(termsError) || terms.length === 0}>
            <option value="">Select an academic term</option>
            {terms.map((term) => <option key={term.id || term._id} value={term.id || term._id}>{term.name}</option>)}
          </select>
          {termsLoading ? <p role="status">Loading academic terms…</p> : termsError ? <>
            <p className="identity-error" role="alert">{termsError}</p>
            <button type="button" className="subtle-button" onClick={() => setTermsAttempt((value) => value + 1)}>Retry academic terms</button>
          </> : terms.length === 0 ? <p>No academic terms are available. Contact university staff to check term availability.</p> : !termId ?
            <p>Select an academic term to view schedule status.</p> : scheduleLoading ?
            <p role="status">Loading schedule status…</p> : scheduleError ? <>
              <p className="identity-error" role="alert">{scheduleError}</p>
              <button type="button" className="subtle-button" onClick={() => setScheduleAttempt((value) => value + 1)}>Retry schedule status</button>
              <button type="button" className="subtle-button" onClick={() => setTermsAttempt((value) => value + 1)}>Refresh academic terms</button>
            </> : schedule?.academicTerm?.id === termId && <>
              <p><strong>Schedule workflow status — {schedule.academicTerm.name}</strong><br/>{schedule.workflowStatus || 'No verified schedule status is available for this term.'}</p>
              {profile.type === 'Advising' && <p className="modal-note">Advising status reflects the existing student workflow record; term-specific advising status is not yet available.</p>}
            </>}
        </section>}
        {profile.role !== 'ADMINISTRATOR' && <p className="modal-note">These details are read-only. Contact an Administrator if your account information needs correction.</p>}
      </>}
    </section>
  </div>, document.body);
}

export default function ProfileButton() {
  const [open, setOpen] = useState(false);
  return <>
    <button className="subtle-button identity-profile-trigger" type="button" aria-label="My profile" title="My profile" onClick={() => setOpen(true)}><UserRound size={15}/><span>My profile</span></button>
    {open && <ProfileDialog onClose={() => setOpen(false)}/>}
  </>;
}
