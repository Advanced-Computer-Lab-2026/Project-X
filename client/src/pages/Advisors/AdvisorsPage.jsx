import React from 'react';
import { Plus, X, UserRound, Mail } from 'lucide-react';
import Modal from '../../components/ui/Modal';
import StudentAvatar from '../../components/shared/StudentAvatar';

export default function AdvisorsPage({
  advisors,
  students,
  activeAdvisors,
  setAdvisorDialog,
  setAdvisorEmail,
  setMatchedAdvisor,
  confirmRemove,
  setConfirmRemove,
  removeAdvisor,
  setSection,
  setSelectedId,
  submitAdvisor,
  searchAdvisor,
  matchedAdvisor,
  advisorEmail
}) {
  return (
    <section className="directory-section" aria-labelledby="advisor-title">
      <div className="section-heading">
        <div>
          <div className="eyebrow">PEOPLE &amp; ADVISING <span className="eyebrow-dot">·</span> FR-11—15</div>
          <h2 id="advisor-title">Advisor directory<span className="title-period">.</span></h2>
          <p>Manage advising membership and review student assignments.</p>
        </div>
        <div className="heading-actions">
          <button className="btn-primary" onClick={() => setAdvisorDialog(true)}><Plus size={16}/>Add advisor</button>
        </div>
      </div>
      <div className="advisor-panel">
        <div className="advisor-panel-head">
          <div>
            <h3>Advising system members</h3>
            <p>Removing a member keeps their historical actions and student records intact.</p>
          </div>
          <span className="member-count">{activeAdvisors.length} ACTIVE ADVISORS</span>
        </div>
        <div className="advisor-list">
          {advisors.filter((advisor) => advisor.active).map((advisor) => (
            <article className="advisor-row" key={advisor.id}>
              <div className="advisor-identity">
                <StudentAvatar name={advisor.name} major="" size="sm" />
                <span><b>{advisor.name}</b><small>{advisor.email}</small></span>
              </div>
              <div className="advisor-assigned">
                <span className="assigned-number">{students.filter((student) => student.advisor === advisor.name).length.toString().padStart(2,'0')}</span>
                <span>ASSIGNED<br/>STUDENTS</span>
              </div>
              <div className="advisor-students">
                {students.filter((student) => student.advisor === advisor.name).slice(0,3).map((student) => (
                  <button key={student.id} className="assigned-student" onClick={() => {setSection('Students');setSelectedId(student.id);}} title={`View ${student.name}`}>
                    <StudentAvatar name={student.name} major={student.major} size="xs" />
                    {student.name.split(' ')[0]}
                  </button>
                ))}
                {students.filter((student) => student.advisor === advisor.name).length === 0 && <span className="table-muted">No current assignments</span>}
              </div>
              <button className="remove-button" onClick={() => setConfirmRemove(advisor)}><X size={14}/>Remove</button>
            </article>
          ))}
        </div>
      </div>
      <p className="status-disclaimer"><Mail size={14}/> Advisor email notices are queued in this demo only; delivery needs the agreed backend notification service.</p>

      <Modal isOpen={setAdvisorDialog === true} onClose={() => setAdvisorDialog(false)}>
        <form className="modal" onSubmit={submitAdvisor}>
          <button type="button" className="modal-close" aria-label="Close" onClick={() => setAdvisorDialog(false)}><X size={17}/></button>
          <div className="modal-icon"><UserRound size={18}/></div>
          <div className="eyebrow">ADVISOR MANAGEMENT · FR-11</div>
          <h2>Add an advisor</h2>
          <p>Enter their GUC email. We’ll show the matching directory record before adding them to advising.</p>
          <label className="field-label" htmlFor="advisor-email">GUC email address</label>
          <div className="email-input">
            <Mail size={16}/>
            <input id="advisor-email" type="email" placeholder="name@guc.edu.eg" value={advisorEmail} onChange={(event) => searchAdvisor(event.target.value)} autoFocus required/>
            <button type="button" aria-label="Clear advisor email" onClick={() => {setAdvisorEmail('');setMatchedAdvisor(null);}}><X size={14}/></button>
          </div>
          {matchedAdvisor ? (
            <div className="match-card">
              <StudentAvatar name={matchedAdvisor.name} major="" size="sm" />
              <span><b>{matchedAdvisor.name}</b><small>{matchedAdvisor.email}</small></span>
              <span className="check-icon">✓</span>
            </div>
          ) : advisorEmail && (
            <div className="field-hint">No exact GUC directory match found. Check the email address.</div>
          )}
          <div className="modal-note"><span className="shield-icon">🛡️</span><span>Advisor membership is separate from account access. The existing User record is retained.</span></div>
          <button className="btn-primary modal-submit" disabled={!matchedAdvisor} type="submit">Add to advising system <span className="arrow-icon">→</span></button>
        </form>
      </Modal>

      <Modal isOpen={!!confirmRemove} onClose={() => setConfirmRemove(null)}>
        <div className="modal confirm-modal">
          <button className="modal-close" aria-label="Close" onClick={() => setConfirmRemove(null)}><X size={17}/></button>
          <div className="modal-icon warning"><X size={18}/></div>
          <div className="eyebrow">ADVISOR MANAGEMENT · FR-12</div>
          <h2>Remove from advising?</h2>
          <p><b>{confirmRemove?.name}</b> will be removed from the active advising roster. Their previous schedule activity and history remain available.</p>
          <div className="modal-note"><span className="mail-icon">✉️</span><span>An advisor removal email will be queued when the notification backend is connected.</span></div>
          <div className="modal-buttons">
            <button className="subtle-button" onClick={() => setConfirmRemove(null)}>Keep advisor</button>
            <button className="danger-button" onClick={() => removeAdvisor(confirmRemove)}>Remove advisor</button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
