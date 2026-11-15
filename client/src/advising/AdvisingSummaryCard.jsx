import React, { useEffect, useState } from 'react';
import { CalendarClock, LoaderCircle, TriangleAlert } from 'lucide-react';
import { getAdvisingSummary } from './api.js';
import { dateLabel, timeLabel, workflowTone } from './format.js';

// Req 59: read-only advising summary of one student for one academic term.

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

function AdvisingSummaryCard({ studentId, termId, onStatus }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!termId) { setData(null); setError(null); onStatus?.(null); return undefined; }
    const controller = new AbortController();
    setData(null);
    setError(null);
    onStatus?.(null);
    getAdvisingSummary(studentId, termId, controller.signal)
      .then((result) => { setData(result); onStatus?.(result.scheduleStatus); })
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [studentId, termId, attempt]);

  const allowance = data?.allowance;
  const status = data?.scheduleStatus;
  const project = data?.bachelorProject;

  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>Advising summary</h3>
          <p>Reasons for advising, allowed credit hours, schedule progress and bachelor project eligibility.</p>
        </div>
        {data && <span className="member-count">{data.academicTerm?.name || 'TERM'}</span>}
      </div>
      {!termId ? (
        <StatePanel icon={<CalendarClock size={22}/>} title="Choose an academic term to see the allowance" text="Pick a term in the Draft schedule tab."/>
      ) : error ? (
        <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}/>
      ) : !data ? (
        <StatePanel icon={<LoaderCircle size={22}/>} title="Loading advising summary" text="Collecting reasons, allowance and eligibility."/>
      ) : (
        <div className="drawer-body">
          <div className="drawer-section-title">ADVISING REASONS <span>01</span></div>
          {data.advisingReasons.length === 0 ? <p className="table-muted">No advising reasons on record.</p> : (
            <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              {data.advisingReasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
          )}

          <div className="drawer-section-title spaced">CREDIT HOUR ALLOWANCE <span>02</span></div>
          <div className="detail-grid">
            <div><small>ALLOWED HOURS</small><b>{allowance.allowedHours}</b></div>
            <div><small>APPROVED EXTRA HOURS</small><b>{allowance.approvedExtraHours}</b></div>
            <div><small>SELECTED HOURS</small><b>{allowance.selectedHours}</b></div>
            <div><small>REMAINING HOURS</small><b>{allowance.remainingHours}</b></div>
          </div>
          {allowance.probation && (
            <p className="schedule-help"><span className="workflow-label gold"><i/>Probation: the base {allowance.baseHours} h is reduced by {allowance.probationReductionPercent}%.</span></p>
          )}

          <div className="drawer-section-title spaced">SCHEDULE STATUS <span>03</span></div>
          <div className="workflow-card">
            <div className="workflow-card-head">
              <span className={`workflow-label ${workflowTone(status.workflowStatus)}`}><i/>{status.workflowStatus}</span>
              {status.updatedAt && <span className="table-muted">Updated {dateLabel(status.updatedAt)}, {timeLabel(status.updatedAt)}</span>}
            </div>
            <div className="workflow-detail"><span>Draft</span><b>{status.hasDraft ? `${status.draftStatus} · ${status.courseCount} ${status.courseCount === 1 ? 'course' : 'courses'} · ${status.validationIssueCount} ${status.validationIssueCount === 1 ? 'issue' : 'issues'}` : 'No draft yet'}</b></div>
            <div className="workflow-detail"><span>Current blocking step</span><b>{status.blockingStep || 'None'}</b></div>
          </div>

          <div className="drawer-section-title spaced">BACHELOR PROJECT <span>04</span></div>
          <div className="workflow-card">
            <div className="workflow-card-head">
              <span className={`workflow-label ${project.eligible ? 'green' : 'gold'}`}><i/>{project.eligible ? 'Eligible' : 'Not eligible'}</span>
            </div>
            <div className="workflow-detail"><span>Reason</span><b>{project.reason}</b></div>
            {project.outstandingSemester1to6?.length > 0 && <div className="workflow-detail"><span>Outstanding courses (semesters 1-6)</span><b>{project.outstandingSemester1to6.join(', ')}</b></div>}
            {project.englishOutstanding?.length > 0 && <div className="workflow-detail"><span>Outstanding English courses</span><b>{project.englishOutstanding.join(', ')}</b></div>}
          </div>
        </div>
      )}
    </div>
  );
}

export default AdvisingSummaryCard;
