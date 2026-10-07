import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Clock3, LoaderCircle, TriangleAlert } from 'lucide-react';
import { getAdvisingStudent, getMandatoryCandidates } from './api.js';
import { dateLabel, initials, timeLabel, workflowTone } from './format.js';

// Tabs of the advising details page. "overview" is FR53 + FR61.
// The other tabs are reserved for FR54-58 (Sho3eib): to plug a view in, render the
// component for that tab id in <TabContent/> below. It receives the loaded `student`.
const tabs = [
  { id: 'overview', label: 'Advising overview' },
  { id: 'history', label: 'Academic history' },          // FR54
  { id: 'transcript', label: 'Transcript' },             // FR55-56
  { id: 'preferences', label: 'Scheduling preferences' }, // FR57-58
];

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

function MandatoryCandidates({ studentId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    getMandatoryCandidates(studentId, controller.signal)
      .then(setData)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [studentId, attempt]);

  return (
    <div className="advisor-panel" style={{ marginTop: 19 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>Mandatory course candidates</h3>
          <p>Failed and unattended courses are mandatory unless an approved removal applies.</p>
        </div>
        {data && <span className="member-count">{data.count} {data.count === 1 ? 'COURSE' : 'COURSES'} · {data.totalCreditHours} CREDIT HOURS</span>}
      </div>
      <div className="student-table-wrap">
        {error ? (
          <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>}/>
        ) : !data ? (
          <StatePanel icon={<LoaderCircle size={22}/>} title="Loading mandatory course candidates" text="Checking failed and unattended courses."/>
        ) : data.count === 0 ? (
          <StatePanel icon={<BookOpen size={22}/>} title="No mandatory course candidates" text="This student has no failed or unattended courses."/>
        ) : (
          <table className="student-table">
            <thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>CREDIT HOURS</th><th>STATUS</th><th>LAST ATTEMPT</th></tr></thead>
            <tbody>
              {data.candidates.map((course) => (
                <tr key={course._id} style={{ cursor: 'default' }}>
                  <td><span className="date-label">{course.courseCode}</span></td>
                  <td><b>{course.courseName}</b></td>
                  <td>{course.creditHours}</td>
                  <td>{course.status === 'failed' ? <span className="account-label inactive"><i/>Failed</span> : <span className="workflow-label"><i/>Unattended</span>}</td>
                  <td><span className="table-muted">{course.term} {course.academicYear}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Overview({ student }) {
  return (
    <>
      <div className="directory-panel">
        <div className="drawer-body">
          <div className="drawer-section-title">STUDENT PROFILE <span>01</span></div>
          <div className="detail-grid">
            <div><small>STUDENT ID</small><b>{student.studentId}</b></div>
            <div><small>GUC EMAIL</small><b>{student.email}</b></div>
            <div><small>MAJOR</small><b>{student.major}</b></div>
            <div><small>CURRENT SEMESTER</small><b>{student.semester}</b></div>
            <div><small>ACADEMIC STANDING</small><b>{student.standing}</b></div>
            <div><small>GPA</small><b>{student.gpa?.toFixed(2) ?? '—'}</b></div>
          </div>

          <div className="drawer-section-title spaced">ADVISING <span>02</span></div>
          <div className="detail-grid">
            <div><small>ADVISING REASON</small><b>{student.advisingReason || '—'}</b></div>
            <div><small>PENDING REQUEST</small><b>{student.pendingRequestType === 'None' ? 'No pending request' : student.pendingRequestType}</b></div>
          </div>
          <div className="assignment-control">
            <div className="assignment-current">
              <span className="advisor-avatar small">{student.advisor ? initials(student.advisor.name) : '?'}</span>
              <span>
                <small>ASSIGNED ADVISOR</small>
                <b>{student.advisor ? student.advisor.name : 'No advisor assigned'}</b>
                {student.advisor && <small>{student.advisor.email}</small>}
              </span>
            </div>
          </div>

          <div className="drawer-section-title spaced">SCHEDULING WORKFLOW <span>03</span></div>
          <div className="workflow-card">
            <div className="workflow-card-head">
              <span className={`workflow-label ${workflowTone(student.workflowStatus)}`}><i/>{student.workflowStatus}</span>
              <span className="table-muted"><Clock3 size={13}/>Updated {dateLabel(student.updatedAt)}, {timeLabel(student.updatedAt)}</span>
            </div>
            <div className="workflow-detail"><span>Current blocking step</span><b>{student.blockingStep || 'None'}</b></div>
          </div>
        </div>
      </div>
      <MandatoryCandidates studentId={student._id}/>
    </>
  );
}

// FR54: Academic History
function AcademicHistory({ student }) {
  const { completed = [], current = [], remaining = [] } = student.courseRecord || {};

  return (
    <>
      <div className="directory-panel" style={{ marginBottom: 19 }}>
        <div className="drawer-body">
          <div className="drawer-section-title">ACADEMIC SUMMARY <span>01</span></div>
          <div className="detail-grid">
            <div><small>ASSIGNED ADVISOR</small><b>{student.advisor ? student.advisor.name : 'Unassigned'}</b></div>
            <div><small>MAJOR</small><b>{student.major}</b></div>
            <div><small>GPA</small><b>{student.gpa?.toFixed(2) ?? '—'}</b></div>
            <div><small>COMPLETED HOURS</small><b>{student.completedHours ?? '—'}</b></div>
            <div><small>CURRENT SEMESTER</small><b>{student.semester}</b></div>
          </div>
        </div>
      </div>

      <div className="advisor-panel" style={{ marginBottom: 19 }}>
        <div className="advisor-panel-head">
          <div>
            <h3>Completed courses</h3>
          </div>
          <span className="member-count">{completed.length} {completed.length === 1 ? 'COURSE' : 'COURSES'}</span>
        </div>
        <div className="student-table-wrap">
          {completed.length === 0 ? (
            <StatePanel icon={<BookOpen size={22}/>} title="No completed courses" text="This student has no completed courses on record."/>
          ) : (
            <table className="student-table">
              <thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>CREDIT HOURS</th><th>GRADE</th></tr></thead>
              <tbody>
                {completed.map((course, idx) => (
                  <tr key={course._id || idx} style={{ cursor: 'default' }}>
                    <td><span className="date-label">{course.courseCode}</span></td>
                    <td><b>{course.courseName}</b></td>
                    <td>{course.creditHours}</td>
                    <td>{course.grade}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="advisor-panel" style={{ marginBottom: 19 }}>
        <div className="advisor-panel-head">
          <div>
            <h3>Current courses</h3>
          </div>
          <span className="member-count">{current.length} {current.length === 1 ? 'COURSE' : 'COURSES'}</span>
        </div>
        <div className="student-table-wrap">
          {current.length === 0 ? (
            <StatePanel icon={<BookOpen size={22}/>} title="No current courses" text="This student is not currently enrolled in any courses."/>
          ) : (
            <table className="student-table">
              <thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>CREDIT HOURS</th></tr></thead>
              <tbody>
                {current.map((course, idx) => (
                  <tr key={course._id || idx} style={{ cursor: 'default' }}>
                    <td><span className="date-label">{course.courseCode}</span></td>
                    <td><b>{course.courseName}</b></td>
                    <td>{course.creditHours}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="advisor-panel">
        <div className="advisor-panel-head">
          <div>
            <h3>Remaining courses</h3>
          </div>
          <span className="member-count">{remaining.length} {remaining.length === 1 ? 'COURSE' : 'COURSES'}</span>
        </div>
        <div className="student-table-wrap">
          {remaining.length === 0 ? (
            <StatePanel icon={<BookOpen size={22}/>} title="No remaining courses" text="This student has no remaining required courses."/>
          ) : (
            <table className="student-table">
              <thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>CREDIT HOURS</th><th>PREREQUISITES</th><th>OFFERING SEASON</th></tr></thead>
              <tbody>
                {remaining.map((course, idx) => (
                  <tr key={course._id || idx} style={{ cursor: 'default' }}>
                    <td><span className="date-label">{course.courseCode}</span></td>
                    <td><b>{course.courseName}</b></td>
                    <td>{course.creditHours}</td>
                    <td>{course.prerequisites?.length ? course.prerequisites.join(', ') : <span className="table-muted">None</span>}</td>
                    <td><span className="workflow-label"><i/>{course.offeringSeason}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}

function TabContent({ tab, student }) {
  if (tab.id === 'overview') return <Overview student={student}/>;
  if (tab.id === 'history') return <AcademicHistory student={student}/>;
  
  // FR55-58 views go here, one per tab id ('transcript', 'preferences').
  return (
    <div className="directory-panel">
      <StatePanel icon={<BookOpen size={22}/>} title={tab.label} text={`${tab.label} for ${student.name} is not available yet.`}/>
    </div>
  );
}

function AdvisingDetails({ studentId, onBack }) {
  const [student, setStudent] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [tabId, setTabId] = useState('overview');
  const top = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setStudent(null);
    setError(null);
    getAdvisingStudent(studentId, controller.signal)
      .then((data) => setStudent(data.student))
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [studentId, attempt]);

  useEffect(() => { top.current?.scrollIntoView({ block: 'start' }); }, [studentId]);

  const tab = tabs.find((item) => item.id === tabId);

  return (
    <section className="directory-section" aria-labelledby="advising-details-title" ref={top}>
      <button className="back-button" onClick={onBack}><ArrowLeft size={15}/>Advising students</button>
      <div className="section-heading" style={{ marginTop: 14 }}>
        <div>
          <div className="eyebrow">ADVISING DETAILS <span className="eyebrow-dot">·</span> FR-53 · FR-61</div>
          <h2 id="advising-details-title">{student ? student.name : 'Advising student'}<span className="title-period">.</span></h2>
          <p>{student ? `${student.studentId} · ${student.email}` : 'Advising details for the selected student.'}</p>
        </div>
        {student && <div className="heading-actions"><span className={`account-label ${student.active ? 'active' : 'inactive'}`}><i/>{student.active ? 'Active account' : 'Inactive account'}</span></div>}
      </div>

      {error ? (
        <div className="directory-panel">
          <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>}/>
        </div>
      ) : !student ? (
        <div className="directory-panel">
          <StatePanel icon={<LoaderCircle size={22}/>} title="Loading advising details" text="Fetching the student's record."/>
        </div>
      ) : (
        <>
          <div role="tablist" aria-label="Advising details sections" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {tabs.map((item) => (
              <button key={item.id} role="tab" aria-selected={item.id === tabId} className={item.id === tabId ? 'btn-primary' : 'subtle-button'} onClick={() => setTabId(item.id)}>{item.label}</button>
            ))}
          </div>
          <TabContent tab={tab} student={student}/>
        </>
      )}
    </section>
  );
}

export default AdvisingDetails;