import React, { useEffect, useRef, useState } from 'react';
import WorkspacePage from './ui/WorkspacePage.jsx';
import LogoutButton from './LogoutButton.jsx';
import { Mail, ShieldCheck, UserRound, Wallet } from 'lucide-react';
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

  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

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

  const initials = (profile?.fullName || '').split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

  return <WorkspacePage title="My profile" pageClassName="profile-workspace-page" onBack={onClose}><section className="identity-profile page-form profile-page-card" aria-labelledby="my-profile-title">
    <div className="profile-page-heading"><div className="eyebrow">YOUR ACCOUNT</div><h1 id="my-profile-title">My profile</h1></div>
    {loading ? <div className="profile-state" role="status"><span className="profile-loading-mark"><UserRound size={20}/></span><p>Loading your profile…</p></div> : error ? <div className="profile-state profile-error-state" role="alert"><p className="identity-error">{error}</p><button type="button" className="subtle-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></div> : profile && <>
      <header className="profile-page-identity"><span className="profile-page-avatar" aria-hidden="true">{initials || <UserRound size={22}/>}</span><div className="profile-page-identity-copy"><h2>{display(profile.fullName)}</h2><span className="profile-role-pill"><ShieldCheck size={14}/>{roleLabels[profile.role] || display(profile.role)}</span><a className="profile-page-email" href={`mailto:${profile.email}`}><Mail size={15}/>{display(profile.email)}</a></div></header>
      {student && <section className="profile-details-section" aria-labelledby="profile-details-title"><h2 id="profile-details-title">Student details</h2><dl className="identity-profile-grid">
        {student && <>
          <div><dt>Student ID</dt><dd>{display(profile.studentId)}</dd></div>
          <div><dt>Student type</dt><dd>{display(profile.type)}</dd></div>
          <div><dt>Major</dt><dd>{display(profile.major)}</dd></div>
          <div><dt>Current semester</dt><dd>{display(profile.semester)}</dd></div>
          <div><dt>Academic standing</dt><dd>{display(profile.standing)}</dd></div>
          <div className="profile-advisor-detail"><dt>Assigned advisor</dt><dd>{profile.advisor ? <>{profile.advisor.fullName}<br/><span>{profile.advisor.email}</span></> : profile.type === 'Normal' ? 'Not applicable' : 'No advisor assigned'}</dd></div>
        </>}
      </dl></section>}
      {student && <section className="identity-profile-schedule profile-schedule-section" aria-labelledby="profile-schedule-title">
        <div className="profile-schedule-heading"><div><h2 id="profile-schedule-title">Schedule status</h2><p>Choose a term to see the current status.</p></div><label htmlFor="profile-academic-term">Academic term<select id="profile-academic-term" value={termId} onChange={(event) => selectTerm(event.target.value)} disabled={termsLoading || Boolean(termsError) || terms.length === 0}>
          <option value="">Select a term</option>{terms.map((term) => <option key={term.id || term._id} value={term.id || term._id}>{term.name}</option>)}
        </select></label></div>
        {termsLoading ? <p role="status">Loading terms…</p> : termsError ? <div className="profile-inline-error" role="alert"><p>{termsError}</p><button type="button" className="text-button" onClick={() => setTermsAttempt((value) => value + 1)}>Retry</button></div> : terms.length === 0 ? <p>No academic terms are available.</p> : !termId ?
          <p>Select a term to view its schedule status.</p> : scheduleLoading ? <p role="status">Loading schedule…</p> : scheduleError ? <div className="profile-inline-error" role="alert"><p>{scheduleError}</p><button type="button" className="text-button" onClick={() => setScheduleAttempt((value) => value + 1)}>Retry</button></div> : schedule?.academicTerm?.id === termId && <div className="profile-schedule-status"><span className={`workflow-label ${schedule.workflowStatus === 'Not Started' ? 'gray' : 'green'}`}><i/>{schedule.workflowStatus || 'Status unavailable'}</span><span>{schedule.academicTerm.name}</span></div>}
      </section>}
      {profile.role !== 'ADMINISTRATOR' && <p className="profile-readonly-note">Profile details are read-only. Contact an Administrator if something needs correction.</p>}
    </>}
  </section></WorkspacePage>;
}

export default function ProfileButton({ user, onOpenWallet }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const anchor = useRef(null);
  useEffect(() => {
    if (!menu) return;
    const close = event => { if (!anchor.current?.contains(event.target)) setMenu(false); };
    const key = event => { if (event.key === 'Escape') { setMenu(false); anchor.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [menu]);
  const initials = (user?.fullName || 'My profile').split(' ').filter(Boolean).slice(0,2).map(part => part[0]).join('');
  return <div className="account-menu" ref={anchor}>
    <button className="user-avatar account-avatar" type="button" aria-label="Account menu" title="Account menu" aria-expanded={menu} onClick={() => setMenu(value => !value)}>{initials}</button>
    {menu && <div className="account-popover">
      <b>{user?.fullName}</b><small>{roleLabels[user?.role]}</small>
      <button className="subtle-button account-action" type="button" onClick={() => { setMenu(false); setOpen(true); }}><UserRound size={16} aria-hidden="true"/>My profile</button>
      {['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(user?.role) && onOpenWallet && <button className="subtle-button account-action" type="button" onClick={() => { setMenu(false); setOpen(false); onOpenWallet(); }}><Wallet size={16} aria-hidden="true"/>Wallet</button>}
      <LogoutButton/>
    </div>}
    {open && <ProfileDialog onClose={() => setOpen(false)}/>}
  </div>;
}
