import React from 'react';
import { ArrowLeft, X } from 'lucide-react';
import StudentAvatar from '../../components/shared/StudentAvatar';

export default function StudentDrawer({
  selected,
  setSelectedId,
  role,
  setAssignment,
  activeAdvisors,
  changeAccount,
  dateLabel,
  timeLabel,
  workflowTone
}) {
  if (!selected) return null;

  return (
    <div className="drawer-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSelectedId(null)}>
      <aside className="student-drawer" aria-label={`${selected.name} student record`}>
        <div className="drawer-top">
          <button className="back-button" onClick={() => setSelectedId(null)}><ArrowLeft size={15}/>Directory</button>
          <button className="icon-button" aria-label="Close student record" onClick={() => setSelectedId(null)}><X size={17}/></button>
        </div>
        <div className="drawer-profile">
          <div className="profile-cover"><span className="profile-coordinate">GUC · STUDENT FILE</span><div className="profile-watermark">{selected.major}</div></div>
          <div className="profile-main">
            <StudentAvatar name={selected.name} major={selected.major} size="lg" />
            <div className="profile-heading">
              <div className="eyebrow">{selected.type.toUpperCase()} STUDENT</div>
              <h2>{selected.name}</h2>
              <a href={`mailto:${selected.email}`}>{selected.email}</a>
            </div>
          </div>
          <div className="profile-id-row">
            <span>STUDENT ID <b>{selected.studentId}</b></span>
            <span className={`account-label ${selected.active ? 'active' : 'inactive'}`}><i/>{selected.active ? 'Active account' : 'Inactive account'}</span>
          </div>
        </div>
        <div className="drawer-body">
          <div className="drawer-section-title">ACADEMIC PROFILE <span>01</span></div>
          <div className="detail-grid">
            <div><small>MAJOR</small><b>{selected.major}</b></div>
            <div><small>CURRENT SEMESTER</small><b>{selected.semester}</b></div>
            <div><small>ACADEMIC STANDING</small><b>{selected.standing}</b></div>
            <div><small>GPA</small><b>{selected.gpa}</b></div>
          </div>
          <div className="drawer-section-title spaced">SCHEDULING WORKFLOW <span>02</span></div>
          <div className="workflow-card">
            <div className="workflow-card-head">
              <span className={`workflow-label ${workflowTone(selected.workflow)}`}><i/>{selected.workflow}</span>
              <span className="table-muted"><span className="clock-icon">🕒</span>{dateLabel(selected.updated)}</span>
            </div>
            <div className="workflow-detail"><span>Current blocking step</span><b>{selected.blocker}</b></div>
          </div>
          <div className="drawer-section-title spaced">ADVISOR ASSIGNMENT <span>03</span></div>
          <div className="assignment-control">
            <div className="assignment-current">
              <StudentAvatar name={selected.advisor === '—' ? '?' : selected.advisor} major="" size="sm" />
              <span><small>ASSIGNED ADVISOR</small><b>{selected.advisor === '—' ? 'No advisor assigned' : selected.advisor}</b>{selected.advisor !== '—' && <small>{selected.advisor}</small>}</span>
            </div>
            <label className="assignment-select">
              <span className="sr-only">Assign or reassign advisor</span>
              <select value={selected.advisor} onChange={(event) => setAssignment(selected.id,event.target.value)}>
                <option>—</option>
                {activeAdvisors.map((advisor) => <option key={advisor.id}>{advisor.name}</option>)}
              </select>
            </label>
            <p>Reassignment preserves the schedule, requests, plans, and advisor history.</p>
          </div>
          <div className="drawer-section-title spaced">RECENT ACTIVITY <span>04</span></div>
          <div className="timeline">
            {selected.history.slice(0,4).map((item,index) => (
              <div className="timeline-item" key={`${selected.id}-${item}`}>
                <span className={`timeline-dot ${index === 0 ? 'current' : ''}`}/>
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="drawer-actions">
          {role === 'Administrator' ? (
            <button className={selected.active ? 'deactivate-action' : 'activate-action'} onClick={() => changeAccount(selected)}>
              <span>{selected.active ? 'Deactivate account' : 'Activate account'}</span>
              <span className="arrow-icon">→</span>
            </button>
          ) : (
            <p className="permission-note"><span className="shield-icon">🛡️</span>Account changes are restricted to Administrators.</p>
          )}
        </div>
      </aside>
    </div>
  );
}
