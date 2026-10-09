import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { UserRound, X } from 'lucide-react';
import { api } from '../api.js';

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

  function handleKeyDown(event) {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    if (event.key !== 'Tab') return;
    const controls = dialogRef.current.querySelectorAll('button:not(:disabled), a[href]');
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  const student = profile && ['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(profile.role);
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
            <div><dt>Schedule workflow status</dt><dd>{display(profile.workflowStatus)}</dd></div>
          </>}
        </dl>
        <p className="modal-note">These details are read-only. Contact an Administrator if your account information needs correction.</p>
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
