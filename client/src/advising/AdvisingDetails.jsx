import FilterToolbar from '../components/FilterToolbar.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import React, { useEffect, useRef, useState } from 'react';
import GraduationDrafts from './GraduationDrafts.jsx';
import ExitExamReview from './ExitExamReview.jsx';
import SubmittedGraduationPlans from './SubmittedGraduationPlans.jsx';
import AcceptedGraduationPlans from './AcceptedGraduationPlans.jsx';
import StudentExitExamRequests from './StudentExitExamRequests.jsx';
import ExtraHoursFinancialHistory from './ExtraHoursFinancialHistory.jsx';
import './academic-record-term.css';
import RegisteredCourses from '../scheduling/RegisteredCourses.jsx';
import ProcessedSchedule from '../scheduling/ProcessedSchedule.jsx';
import { StudentWeeklySchedule } from '../scheduling/StudentWeeklySchedule.jsx';
import { getAcademicTerms } from '../api.js';
import { useAuth } from '../hooks/useAuth.js';
import DraftScheduleBuilder from './DraftScheduleBuilder.jsx';
import AdvisingSummaryCard from './AdvisingSummaryCard.jsx';
import ScheduleHistory from './ScheduleHistory.jsx';
import { MandatoryCourseRemovalModal } from './AdvisingRequests.jsx';
import { defaultTermId } from '../scheduling/ProcessedSchedule.jsx';
import { dateLabel, initials, timeLabel, workflowTone } from './format.js';
import { ArrowDown, ArrowLeft, ArrowUp, BookOpen, Clock3, LoaderCircle, TriangleAlert, ChevronDown, Download, Plus, Trash2, Save, WalletCards } from 'lucide-react';
import { getAdvisingRequestsStaff, getAdvisingStudent, getMandatoryCandidates, getMyWallet, getTranscript, updateMyPreferences } from './api.js';

// Tabs of the advising details page. "overview" is FR53 + FR61.
// The other tabs are reserved for FR54-58 (Sho3eib): to plug a view in, render the
// component for that tab id in <TabContent/> below. It receives the loaded `student`.
const tabs = [
  { id: 'overview', label: 'Advising overview' },
  { id: 'history', label: 'Academic history' },          // FR54
  { id: 'transcript', label: 'Transcript' },             // FR55-56
  { id: 'preferences', label: 'Scheduling preferences' }, // FR57-58
  { id: 'weekly-schedule', label: 'Weekly schedule' },    // FR31 (staff view)
  { id: 'draft-schedule', label: 'Draft schedule' },      // FR75, FR76, FR78 (Advisor, Coordinator)
];
// An advising student sees their own record (FR54-57), not the advisor overview (FR53, FR61).
const selfTabs = [...tabs.filter((tab) => !['overview', 'weekly-schedule', 'draft-schedule'].includes(tab.id)),
  { id: 'scheduling', label: 'Scheduling' },
  { id: 'wallet', label: 'Wallet' },
];

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

function Transcript({ studentId }) {
  const [data, setData] = useState(null);
  const [selectedYear, setSelectedYear] = useState('');
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    getTranscript(studentId, controller.signal)
      .then((res) => {
        setData(res);
        if (res.years && res.years.length > 0) {
          setSelectedYear(res.years[0]); // Default to the most recent academic year
        }
      })
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [studentId, attempt]);

  if (error) {
    return (
      <div className="directory-panel">
        <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>}/>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="directory-panel">
        <StatePanel icon={<LoaderCircle size={22}/>} title="Loading transcript" text="Fetching academic records."/>
      </div>
    );
  }

  if (data.years.length === 0) {
    return (
      <div className="directory-panel">
        <StatePanel icon={<BookOpen size={22}/>} title="No transcript available" text="This student has no course records yet."/>
      </div>
    );
  }

  const currentRecords = data.records.filter(r => r.academicYear === selectedYear);
  const recordsByTerm = currentRecords.reduce((acc, record) => {
      if (!acc[record.term]) acc[record.term] = [];
      acc[record.term].push(record);
      return acc;
  }, {});

  // Force chronological ordering of terms according to FR55 requirements
  const termOrder = { 'Winter': 1, 'Spring': 2, 'Summer': 3, 'First-Makeup': 4, 'Second-Makeup': 5 };
  const sortedTerms = Object.entries(recordsByTerm).sort(([a], [b]) => (termOrder[a] || 99) - (termOrder[b] || 99));

  return (
    <>
      <div className="directory-panel print-hide-panel" style={{ marginBottom: 19 }}>
        <FilterToolbar label="Filter transcript"
          definitions={[{ key: 'year', label: 'Academic year', emptyValue: String(data.years[0]), emptyLabel: data.years[0] + ' Academic Year', options: data.years.slice(1).map(year => ({ value: year, label: year + ' Academic Year' })) }]}
          filters={{ year: selectedYear }} onChange={(key, value) => setSelectedYear(value)} onClear={() => setSelectedYear(String(data.years[0]))}
          count={currentRecords.length} countLabel="courses"
          context={<span className="table-muted">Academic year: {selectedYear}</span>}
          actions={<button className="subtle-button print-hide" onClick={() => window.print()}><Download size={14}/>Download PDF</button>}/>
      </div>
      <div className="transcript-heading" style={{ marginBottom: 15 }}>
        <div className="eyebrow">OFFICIAL TRANSCRIPT <span className="eyebrow-dot">·</span> {selectedYear}</div>
        <h3 style={{ margin: '4px 0 0' }}>{data.student?.fullName} <span className="table-muted">{data.student?.studentId}</span></h3>
      </div>

      {sortedTerms.map(([term, termRecords]) => (
          <div className="advisor-panel" style={{ marginBottom: 19, breakInside: 'avoid' }} key={term}>
             <div className="advisor-panel-head">
                <div><h3>{term} Term</h3></div>
                <span className="member-count">{termRecords.length} {termRecords.length === 1 ? 'COURSE' : 'COURSES'}</span>
             </div>
             <div className="student-table-wrap">
                <DataTable className="student-table">
                    <thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>CREDIT HOURS</th><th>STATUS</th><th>GRADE</th></tr></thead>
                    <tbody>
                        {termRecords.map(course => (
                            <tr key={course._id} style={{ cursor: 'default' }}>
                                <td><span className="date-label">{course.courseCode}</span></td>
                                <td><b>{course.courseName}</b></td>
                                <td>{course.creditHours}</td>
                                <td>
                                    <span className={course.status === 'failed' || course.status === 'unattended' ? 'account-label inactive' : 'workflow-label green'}>
                                        <i/>{course.status.charAt(0).toUpperCase() + course.status.slice(1)}
                                    </span>
                                </td>
                                <td>{course.grade ? <b>{course.grade}</b> : <span className="table-muted">—</span>}</td>
                            </tr>
                        ))}
                    </tbody>
                </DataTable>
             </div>
          </div>
      ))}
    </>
  );
}

const normalizeCode = (code) => String(code || '').replace(/\s+/g, '').toUpperCase();

function MandatoryCandidates({ student, termId }) {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [requests, setRequests] = useState([]);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [requestingCourse, setRequestingCourse] = useState(null);

  const studentId = student?._id;
  const advisorId = student?.advisor?._id || student?.advisor;
  const isStaff = ['ADVISOR', 'COORDINATOR'].includes(user?.role);
  const isAssignedAdvisor = user?.role === 'ADVISOR' && Boolean(advisorId) && String(advisorId) === String(user.id);

  useEffect(() => {
    if (!studentId) return undefined;
    const controller = new AbortController();
    setData(null);
    setError(null);
    Promise.all([
      getMandatoryCandidates(studentId, controller.signal),
      isStaff
        ? getAdvisingRequestsStaff({ studentId }, controller.signal).catch((failure) => {
            if (failure.name === 'AbortError') throw failure;
            return [];
          })
        : Promise.resolve([]),
    ])
      .then(([candidatesRes, requestsRes]) => {
        setData(candidatesRes);
        setRequests(Array.isArray(requestsRes) ? requestsRes : []);
      })
      .catch((failure) => {
        if (failure.name !== 'AbortError') setError(failure);
      });
    return () => controller.abort();
  }, [studentId, isStaff, attempt]);

  const requestByCode = new Map();
  for (const item of requests) {
    const key = normalizeCode(item.courseCode);
    const existing = requestByCode.get(key);
    if (!existing || (existing.status !== 'Pending' && item.status === 'Pending')) {
      requestByCode.set(key, item);
    }
  }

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
          <StatePanel icon={<BookOpen size={22}/>} title="No mandatory course candidates" text="No mandatory candidates remain. Completed courses and approved scheduling removals are excluded."/>
        ) : (
          <DataTable className="student-table">
            <thead>
              <tr>
                <th>COURSE CODE</th>
                <th>COURSE NAME</th>
                <th>CREDIT HOURS</th>
                <th>STATUS</th>
                <th>LAST ATTEMPT</th>
                {isStaff && <th>REMOVAL REQUEST</th>}
              </tr>
            </thead>
            <tbody>
              {data.candidates.map((course) => {
                const reqItem = requestByCode.get(normalizeCode(course.courseCode));
                const isPending = reqItem?.status === 'Pending';
                return (
                  <tr key={course._id} style={{ cursor: 'default' }}>
                    <td><span className="date-label">{course.courseCode}</span></td>
                    <td><b>{course.courseName}</b></td>
                    <td>{course.creditHours}</td>
                    <td>{course.status === 'failed' ? <span className="account-label inactive"><i/>Failed</span> : <span className="workflow-label"><i/>Unattended</span>}</td>
                    <td><span className="table-muted">{course.term} {course.academicYear}</span></td>
                    {isStaff && (
                      <td>
                        {isPending ? (
                          <span className="workflow-label gold"><i/>Pending review</span>
                        ) : isAssignedAdvisor ? (
                          <button
                            type="button"
                            className="subtle-button"
                            style={{ padding: '8px 12px', fontSize: 14, whiteSpace: 'nowrap' }}
                            onClick={() => setRequestingCourse(course)}
                          >
                            Request removal
                          </button>
                        ) : reqItem?.status === 'Rejected' ? (
                          <span className="table-muted">Last request rejected</span>
                        ) : (
                          <span className="table-muted">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        )}
      </div>
      {requestingCourse && (
        <MandatoryCourseRemovalModal
          student={student}
          course={requestingCourse}
          termId={termId}
          onClose={() => setRequestingCourse(null)}
          onSubmitted={() => setAttempt((count) => count + 1)}
        />
      )}
    </div>
  );
}

function Overview({ student, termId }) {
  // The workflow card shows the same calculated status as the advising summary once that has loaded.
  // With a term selected the stored copy may belong to another term, so it is never shown while the summary loads.
  const [live, setLive] = useState(null);
  const checking = Boolean(termId) && !live;
  const workflowStatus = live?.workflowStatus ?? student.workflowStatus;
  const blockingStep = live ? live.blockingStep : student.blockingStep;
  const updatedAt = live ? live.updatedAt : student.updatedAt;
  return (
    <>
      <div className="directory-panel">
        <div className="drawer-body">
          <div className="drawer-section-title">Student profile <span>01</span></div>
          <div className="detail-grid">
            <div><small>STUDENT ID</small><b>{student.studentId}</b></div>
            <div><small>GUC EMAIL</small><b>{student.email}</b></div>
            <div><small>MAJOR</small><b>{student.major}</b></div>
            <div><small>CURRENT SEMESTER</small><b>{student.semester}</b></div>
            <div><small>ACADEMIC STANDING</small><b>{student.standing}</b></div>
            <div><small>GPA</small><b>{student.gpa?.toFixed(2) ?? '—'}</b></div>
          </div>

          <div className="drawer-section-title spaced">Advising <span>02</span></div>
          <div className="detail-grid">
            <div><small>ADVISING REASON</small><b>{student.advisingReason || '—'}</b></div>
            <div><small>PENDING REQUEST</small><b>{student.pendingRequestType === 'None' ? 'No pending request' : student.pendingRequestType}</b></div>
          </div>
          <div className="assignment-control">
            <div className="assignment-current">
              <span className="advisor-avatar small">{student.advisor ? initials(student.advisor.fullName) : '?'}</span>
              <span>
                <small>ASSIGNED ADVISOR</small>
                <b>{student.advisor ? student.advisor.fullName : 'No advisor assigned'}</b>
                {student.advisor && <small>{student.advisor.email}</small>}
              </span>
            </div>
          </div>

          <div className="drawer-section-title spaced">Schedule workflow <span>03</span></div>
          <div className="workflow-card">
            <div className="workflow-card-head">
              {checking
                ? <span className="workflow-label gray"><i/>Checking status…</span>
                : <span className={`workflow-label ${workflowTone(workflowStatus)}`}><i/>{workflowStatus}</span>}
              {!checking && updatedAt && <span className="table-muted"><Clock3 size={13}/>Updated {dateLabel(updatedAt)}, {timeLabel(updatedAt)}</span>}
            </div>
            <div className="workflow-detail"><span>Current blocking step</span><b>{checking ? 'Shown once the advising summary below has loaded' : blockingStep || 'None'}</b></div>
          </div>
        </div>
      </div>
      <AdvisingSummaryCard studentId={student._id} termId={termId} onStatus={setLive}/>
      <MandatoryCandidates student={student} termId={termId}/>
    </>
  );
}

// FR54: Academic History
function AcademicHistory({ student }) {
  const [courseView, setCourseView] = useState('registered');
  const { completed = [], current = [], remaining = [] } = student.courseRecord || {};

  return (
    <>
      <div className="directory-panel" style={{ marginBottom: 19 }}>
        <div className="drawer-body">
          <div className="drawer-section-title">ACADEMIC SUMMARY <span>01</span></div>
          <div className="detail-grid">
            <div><small>ASSIGNED ADVISOR</small><b>{student.advisor ? student.advisor.fullName : 'Unassigned'}</b></div>
            <div><small>MAJOR</small><b>{student.major}</b></div>
            <div><small>GPA</small><b>{student.gpa?.toFixed(2) ?? '—'}</b></div>
            <div><small>COMPLETED HOURS</small><b>{student.completedHours ?? '—'}</b></div>
            <div><small>CURRENT SEMESTER</small><b>{student.semester}</b></div>
          </div>
        </div>
      </div>

      <nav className="content-tabs" aria-label="Course history">
        {['registered', 'completed', 'remaining'].map(id => <button type="button" key={id} aria-pressed={courseView === id} onClick={() => setCourseView(id)}>{id === 'registered' ? 'Registered courses' : id === 'completed' ? 'Completed courses' : 'Remaining courses'} <span>{({registered:current, completed, remaining})[id].length}</span></button>)}
      </nav>
      {courseView === 'completed' && <div className="advisor-panel" style={{ marginBottom: 19 }}>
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
            <DataTable className="student-table">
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
            </DataTable>
          )}
        </div>
      </div>}

      {courseView === 'registered' && <RegisteredCourses courses={current}/>}

      {courseView === 'remaining' && <div className="advisor-panel">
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
            <DataTable className="student-table">
              <thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>CREDIT HOURS</th><th>PREREQUISITES</th><th>OFFERING SEASON</th></tr></thead>
              <tbody>
                {remaining.map((course, idx) => (
                  <tr key={course._id || idx} style={{ cursor: 'default' }}>
                    <td><span className="date-label">{course.courseCode}</span></td>
                    <td><b>{course.courseName}</b>{course.mandatoryRemoval && <details className="removal-approval-context">
                      <summary>Mandatory removal approved</summary>
                      <p>{course.mandatoryRemoval.reasonCategory || 'Approved scheduling exception'}{course.mandatoryRemoval.respondedAt ? ` · ${dateLabel(course.mandatoryRemoval.respondedAt)}` : ''}</p>
                      {course.mandatoryRemoval.academicTerm?.name && <p>Request term: {course.mandatoryRemoval.academicTerm.name}</p>}
                      <p>Coordinator response: {course.mandatoryRemoval.responseNote || 'Not recorded'}</p>
                      <p>The course remains a graduation requirement until completed.</p>
                    </details>}</td>
                    <td>{course.creditHours ?? <span className="table-muted">Not provided</span>}</td>
                    <td>{course.prerequisites?.length ? course.prerequisites.join(', ') : <span className="table-muted">None</span>}</td>
                    <td>{course.offeringSeason ? <span className="workflow-label"><i/>{course.offeringSeason}</span> : <span className="table-muted">Not provided</span>}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </div>
      </div>}
    </>
  );
}

const CAMPUS_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];

const GUC_TIME_SLOTS = [
  { label: '08:15 (1st Period Start)', value: '08:15' },
  { label: '09:45 (1st Period End)', value: '09:45' },
  { label: '10:00 (2nd Period Start)', value: '10:00' },
  { label: '11:30 (2nd Period End)', value: '11:30' },
  { label: '11:45 (3rd Period Start)', value: '11:45' },
  { label: '13:15 (3rd Period End)', value: '13:15' },
  { label: '13:45 (4th Period Start)', value: '13:45' },
  { label: '15:15 (4th Period End)', value: '15:15' },
  { label: '15:45 (5th Period Start)', value: '15:45' },
  { label: '17:15 (5th Period End)', value: '17:15' },
];

function PreferenceValueInput({ category, value, onChange, availableGroups = [] }) {
  // 1. Days of the week dropdown
  if (['Preferred Day', 'Avoided Day', 'Day Off'].includes(category)) {
    return (
      <select
        className="filter-select"
        style={{ flex: 1 }}
        value={CAMPUS_DAYS.includes(value) ? value : ''}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="" disabled>Select a day...</option>
        {CAMPUS_DAYS.map((day) => (
          <option key={day} value={day}>{day}</option>
        ))}
      </select>
    );
  }

  // 2. Tutorial Groups dropdown
  if (category === 'Preferred Group') {
    const groups = availableGroups.length > 0
      ? availableGroups
      : ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];
    return (
      <select
        className="filter-select"
        style={{ flex: 1 }}
        value={groups.includes(value) ? value : ''}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="" disabled>Select tutorial group...</option>
        {groups.map((group) => (
          <option key={group} value={group}>{group}</option>
        ))}
      </select>
    );
  }

  // 3. From Time -> To Time range selector
  if (['Preferred Time Range', 'Avoided Time Range'].includes(category)) {
    const parts = String(value || '').split(' - ');
    const fromTime = parts[0] || '08:15';
    const toTime = parts[1] || '11:30';

    const handleTimeChange = (newFrom, newTo) => {
      onChange(`${newFrom} - ${newTo}`);
    };

    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1 }}>
        <span style={{ fontSize: '0.85rem', opacity: 0.75 }}>From</span>
        <input
          type="time"
          className="login-field"
          style={{ margin: 0, padding: '6px 10px', flex: 1 }}
          value={fromTime}
          onChange={(e) => handleTimeChange(e.target.value, toTime)}
        />
        <span style={{ fontSize: '0.85rem', opacity: 0.75 }}>To</span>
        <input
          type="time"
          className="login-field"
          style={{ margin: 0, padding: '6px 10px', flex: 1 }}
          value={toTime}
          onChange={(e) => handleTimeChange(fromTime, e.target.value)}
        />
      </div>
    );
  }

  // 4. Default: Free-text input for 'Note'
  return (
    <input
      type="text"
      className="login-field"
      style={{ margin: 0, flex: 1 }}
      placeholder="Add a note for your advisor..."
      value={value}
      onChange={(e) => onChange(e.target.value)}
      maxLength={200}
    />
  );
}

function walletAmount(amount) {
  return Number(amount || 0).toLocaleString();
}

function Wallet() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    getMyWallet(controller.signal)
      .then(setData)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [attempt]);

  if (error) {
    return <div className="directory-panel"><StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}/></div>;
  }
  if (!data) {
    return <div className="directory-panel"><StatePanel icon={<LoaderCircle size={22}/>} title="Loading wallet" text="Fetching your current balance and transaction history."/></div>;
  }

  return (
    <>
      <div className="directory-panel" style={{ marginBottom: 19 }}>
        <div className="drawer-body">
          <div className="drawer-section-title">WALLET BALANCE <span>01</span></div>
          <div className="detail-grid">
            <div><small>CURRENT BALANCE</small><b>{walletAmount(data.balance)}</b></div>
            <div><small>TRANSACTIONS</small><b>{data.transactions.length}</b></div>
          </div>
        </div>
      </div>
      <div className="advisor-panel">
        <div className="advisor-panel-head">
          <div><h3>Transaction history</h3><p>Payments appear as debits and refunds appear as credits.</p></div>
          <span className="member-count">{data.transactions.length} {data.transactions.length === 1 ? 'ENTRY' : 'ENTRIES'}</span>
        </div>
        <div className="student-table-wrap">
          {data.transactions.length === 0 ? (
            <StatePanel icon={<WalletCards size={22}/>} title="No wallet transactions" text="Your wallet has no payment or refund transactions yet."/>
          ) : (
            <DataTable className="student-table">
              <thead><tr><th>TYPE</th><th>AMOUNT</th><th>DATE</th><th>RELATED REQUEST / PAYMENT</th><th>RESULTING BALANCE</th></tr></thead>
              <tbody>{data.transactions.map((transaction) => (
                <tr key={transaction.id} style={{ cursor: 'default' }}>
                  <td><span className={transaction.direction === 'CREDIT' ? 'workflow-label green' : 'account-label inactive'}><i/>{transaction.direction === 'CREDIT' ? 'Credit' : 'Debit'}</span></td>
                  <td><b>{transaction.direction === 'CREDIT' ? '+' : '−'}{walletAmount(transaction.amount)}</b></td>
                  <td><span className="table-muted">{dateLabel(transaction.date)}</span></td>
                  <td><b>{transaction.related.type}</b><br/><span className="table-muted">{transaction.related.reference}</span></td>
                  <td>{walletAmount(transaction.balanceAfter)}</td>
                </tr>
              ))}</tbody>
            </DataTable>
          )}
        </div>
      </div>
    </>
  );
}

// FR57: the advising student's own scheduling preferences (add, rank, save).
// Only rendered on the student's own page; advisors get the read-only FR58 view below.
function SchedulingPreferencesEditor({ student, setStudent, onSaved }) {
  const [prefs, setPrefs] = useState(() =>
    [...(student.preferences || [])]
      .sort((a, b) => a.priority - b.priority)
      .map(({ category, value }) => ({ category, value }))
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  const categories = [
    'Preferred Day',
    'Avoided Day',
    'Preferred Time Range',
    'Avoided Time Range',
    'Preferred Group',
    'Day Off',
    'Note',
  ];

  const getDefaultValueForCategory = (category) => {
    if (['Preferred Day', 'Avoided Day', 'Day Off'].includes(category)) return 'Saturday';
    if (category === 'Preferred Group') return student?.availableGroups?.[0] || 'T1';
    if (['Preferred Time Range', 'Avoided Time Range'].includes(category)) return '08:15 - 11:30';
    return '';
  };

  const change = (next) => {
    setPrefs(next);
    setSaved(false);
    setError(null);
  };

  const handleAdd = () =>
    change([...prefs, { category: 'Preferred Day', value: getDefaultValueForCategory('Preferred Day') }]);

  const handleRemove = (index) => change(prefs.filter((_, i) => i !== index));

  const handleChange = (index, field, val) =>
    change(
      prefs.map((pref, i) => {
        if (i !== index) return pref;
        if (field === 'category') {
          return { ...pref, category: val, value: getDefaultValueForCategory(val) };
        }
        return { ...pref, [field]: val };
      })
    );

  const handleMove = (index, direction) => {
    if ((direction === -1 && index === 0) || (direction === 1 && index === prefs.length - 1)) return;
    const newPrefs = [...prefs];
    [newPrefs[index], newPrefs[index + direction]] = [newPrefs[index + direction], newPrefs[index]];
    change(newPrefs);
  };

  const handleSave = async () => {
    const empty = prefs.findIndex((pref) => !pref.value.trim());
    if (empty !== -1) {
      setError({
        message: `Preference ${empty + 1} (${prefs[empty].category}) has no detail.`,
        hint: 'Fill in the detail, or remove that preference, then save again.',
      });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await updateMyPreferences(prefs);
      if (onSaved) onSaved(res);
      else if (setStudent) {
        setStudent((prev) =>
          res?.student || {
            ...prev,
            preferences: res?.preferences ?? prefs,
            preferencesUpdatedAt: res?.preferencesUpdatedAt ?? new Date().toISOString(),
          }
        );
      }
      setSaved(true);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="advisor-panel" style={{ marginBottom: 19 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>Scheduling Preferences</h3>
          <p>Add and rank your preferences by priority. Preferences are not guaranteed and cannot override rules.</p>
        </div>
        {student.preferencesUpdatedAt && (
          <span className="member-count">
            UPDATED {dateLabel(student.preferencesUpdatedAt).toUpperCase()} · {timeLabel(student.preferencesUpdatedAt)}
          </span>
        )}
      </div>

      <div style={{ padding: '15px 20px' }}>
        {prefs.map((pref, index) => (
          <div key={index} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
            <button
              className="icon-button"
              aria-label={`Move preference ${index + 1} up`}
              disabled={index === 0}
              onClick={() => handleMove(index, -1)}
            >
              <ArrowUp size={14}/>
            </button>
            <button
              className="icon-button"
              aria-label={`Move preference ${index + 1} down`}
              disabled={index === prefs.length - 1}
              onClick={() => handleMove(index, 1)}
            >
              <ArrowDown size={14}/>
            </button>
            <span className="member-count" style={{ width: '25px', textAlign: 'center' }}>{index + 1}</span>
            <label className="filter-select-wrap" style={{ flex: '0 0 170px' }}>
              <span className="sr-only">Category of preference {index + 1}</span>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={pref.category}
                onChange={(e) => handleChange(index, 'category', e.target.value)}
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
              <ChevronDown size={12}/>
            </label>

            <PreferenceValueInput
              index={index}
              category={pref.category}
              value={pref.value}
              availableGroups={student?.availableGroups}
              onChange={(newVal) => handleChange(index, 'value', newVal)}
            />

            <button
              className="remove-button"
              aria-label={`Remove preference ${index + 1}`}
              onClick={() => handleRemove(index)}
            >
              <Trash2 size={14}/>
            </button>
          </div>
        ))}

        {prefs.length === 0 && (
          <p className="table-muted" style={{ fontSize: 11, marginBottom: 15 }}>
            No preferences added yet. You can still receive a schedule without any.
          </p>
        )}

        {error && (
          <div className="form-error" role="alert">
            <b>{error.message}</b>
            <span>{error.hint}</span>
          </div>
        )}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            marginTop: '15px',
            paddingTop: '15px',
            borderTop: '1px solid var(--line)',
          }}
        >
          <button className="subtle-button" onClick={handleAdd} disabled={prefs.length >= 20}>
            <Plus size={14}/> Add Preference
          </button>
          <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {saved && <span className="table-muted" role="status">Preferences saved.</span>}
            <button className="btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? <LoaderCircle size={14}/> : <Save size={14}/>}
              {saving ? 'Saving...' : 'Save Preferences'}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}

// FR58: Advisor/Coordinator Read-Only View of Scheduling Preferences
function SchedulingPreferences({ student }) {
  const prefs = student.preferences || [];

  return (
    <div className="advisor-panel" style={{ marginBottom: 19 }}>
        <div className="advisor-panel-head">
            <div>
                <h3>Scheduling Preferences</h3>
                <p>Submitted by the student. You may satisfy these when feasible, but must preserve all academic rules.</p>
            </div>
            {student.preferencesUpdatedAt && (
                <span className="member-count">
                    UPDATED {dateLabel(student.preferencesUpdatedAt).toUpperCase()} · {timeLabel(student.preferencesUpdatedAt)}
                </span>
            )}
        </div>
        
        <div className="student-table-wrap">
            {prefs.length === 0 ? (
                <StatePanel 
                    icon={<BookOpen size={22}/>} 
                    title="No preferences submitted" 
                    text="A student who submitted no preferences may still receive a schedule." 
                />
            ) : (
                <DataTable className="student-table">
                    <thead>
                        <tr>
                            <th>PRIORITY</th>
                            <th>CATEGORY</th>
                            <th>PREFERENCE DETAIL</th>
                        </tr>
                    </thead>
                    <tbody>
                        {[...prefs].sort((a, b) => a.priority - b.priority).map((pref) => (
                            <tr key={pref._id || pref.priority} style={{ cursor: 'default' }}>
                                <td><span className="member-count" style={{ width: 24, textAlign: 'center', display: 'inline-block' }}>{pref.priority}</span></td>
                                <td><span className="workflow-label"><i/>{pref.category}</span></td>
                                <td><b>{pref.value}</b></td>
                            </tr>
                        ))}
                    </tbody>
                </DataTable>
            )}
        </div>
    </div>
  );
}

function TabContent({ tab, student, self, termId, initialRecordId, onPreferencesSaved }) {
  if (tab.id === 'my-exit-exams' && self) return <StudentExitExamRequests key={student._id} initialRecordId={initialRecordId}/>;
  if (tab.id === 'accepted-plans' && self) return <AcceptedGraduationPlans key={student._id} initialRecordId={initialRecordId}/>;
  if (tab.id === 'submitted-plans') return <SubmittedGraduationPlans key={student._id} studentId={student._id}/>;
  if (tab.id === 'exit-exams') return <ExitExamReview key={student._id} student={student} initialRecordId={initialRecordId}/>;
  if (tab.id === 'graduation') return <GraduationDrafts key={student._id} student={student}/>;
  if (tab.id === 'scheduling') return <ProcessedSchedule/>;
  // The calendar styles in schedule.css only apply inside .scheduling-workspace, which this tab did not have.
  if (tab.id === 'weekly-schedule' && !self) return <div className="scheduling-workspace"><StudentWeeklySchedule key={student.studentId} studentId={student.studentId}/></div>;
  if (tab.id === 'overview') return <Overview student={student} termId={self ? '' : termId}/>;
  if (tab.id === 'history') return <AcademicHistory student={student}/>;
  if (tab.id === 'transcript') return <Transcript studentId={self ? 'me' : student._id}/>;
  if (tab.id === 'preferences') return self
    ? <SchedulingPreferencesEditor student={student} onSaved={onPreferencesSaved}/>
    : <SchedulingPreferences student={student}/>;
  if (tab.id === 'wallet' && self) return <Wallet/>;
  if (tab.id === 'schedule-history' && !self) return <ScheduleHistory studentId={student._id}/>;
  if (tab.id === 'draft-schedule' && !self) return <DraftScheduleBuilder key={student._id} student={student}/>;

  return (
    <div className="directory-panel">
      <StatePanel icon={<BookOpen size={22}/>} title={tab.label} text={`${tab.label} for ${student.fullName} is not available yet.`}/>
    </div>
  );
}

// Advisors and coordinators open a student from the list (`studentId` + `onBack`).
// With `self`, the signed-in advising student sees their own record instead.
function AdvisingDetails({ studentId, onBack, self = false, initialTermId = '', initialRecordId = null, initialTab = '', activeTab, hideTabs = false, backLabel = 'Advising students' }) {
  const [financialHistoryOpen, setFinancialHistoryOpen] = useState(false);
  const [student, setStudent] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [tabId, setTabId] = useState(initialTab || (self ? 'history' : 'overview'));
  const [terms, setTerms] = useState([]), [termId, setTermId] = useState(initialTermId || ''), [termsError, setTermsError] = useState('');
  const top = useRef(null);
  const recordId = self ? 'me' : studentId;
  const { user } = useAuth();
  const scheduleStaff = ['ADVISOR', 'COORDINATOR'].includes(user?.role);
  const staffTabs = tabs.filter((item) => item.id !== 'draft-schedule' || scheduleStaff);
  const submittedTab = { id: 'submitted-plans', label: 'Submitted graduation plans' };
  const pageTabs = self
    ? user?.role === 'ADVISING_STUDENT'
      ? [...selfTabs, { id: 'accepted-plans', label: 'Accepted graduation plan' }, { id: 'my-exit-exams', label: 'Exit-exam requests' }]
      : selfTabs
    : user?.role === 'ADVISOR'
      ? [...staffTabs, { id: 'graduation', label: 'Graduation drafts' }, submittedTab]
      : user?.role === 'COORDINATOR'
        ? [...staffTabs, { id: 'schedule-history', label: 'Schedule history' }, { id: 'exit-exams', label: 'Exit-exam requests' }, submittedTab]
        : user?.role === 'ADMINISTRATOR'
          ? [...staffTabs, { id: 'schedule-history', label: 'Schedule history' }]
          : staffTabs;
  useEffect(() => {
    let current = true;
    getAcademicTerms().then(value => { if (current) { setTerms(value); setTermsError(''); if (!self) setTermId(previous => previous || defaultTermId(value)); } }).catch(failure => { if (current) setTermsError(failure.message); });
    return () => { current = false; };
  }, [self, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    setStudent(null);
    setError(null);
    getAdvisingStudent(recordId, controller.signal, self ? termId : undefined)
      .then((data) => setStudent(data.student))
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [recordId, attempt, self, termId]);

  useEffect(() => { if (!self) top.current?.scrollIntoView({ block: 'start' }); }, [self, studentId]);

  const currentTab = activeTab || tabId;
  const tab = pageTabs.find((item) => item.id === currentTab) || pageTabs[0];

  return (
    <section className="directory-section academic-record-page" aria-labelledby="advising-details-title" ref={top}>
      {onBack && <button className="back-button" onClick={onBack}><ArrowLeft size={15}/>{backLabel}</button>}
      <div className="academic-record-identity">
        <div className="academic-record-avatar" aria-hidden="true">{student ? initials(student.fullName) : '—'}</div>
        <div className="academic-record-person">
          {!self && <div className="eyebrow">STUDENT ACADEMIC RECORD <span className="eyebrow-dot">·</span> ADVISING</div>}
          <h2 id="advising-details-title">{student ? student.fullName : self ? 'My academic record' : 'Advising student'}</h2>
          <p>{student ? <><span>{student.studentId}</span><span className="academic-record-separator" aria-hidden="true">·</span><span>{student.email}</span></> : self ? 'Your academic history, transcript and scheduling preferences.' : 'Advising details for the selected student.'}</p>
        </div>
        {student && <div className="academic-record-actions">{self && user?.role === 'ADVISING_STUDENT' && currentTab === 'history' && <button type="button" className="subtle-button" onClick={() => setFinancialHistoryOpen(true)}>Extra-hours financial history</button>}<span className={`account-label ${student.active ? 'active' : 'inactive'}`}><i/>{student.active ? 'Active account' : 'Inactive account'}</span></div>}
      </div>

      {error ? (
        <div className="directory-panel">
          <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>}/>
        </div>
      ) : !student ? (
        <div className="directory-panel">
          <StatePanel icon={<LoaderCircle size={22}/>} title={self ? 'Loading your record' : 'Loading advising details'} text={self ? 'Fetching your academic record.' : "Fetching the student's record."}/>
        </div>
      ) : (
        <>
          {!hideTabs && <div className="academic-record-tabs" role="tablist" aria-label={self ? 'My academic record sections' : 'Advising details sections'} onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const tabButtons = [...event.currentTarget.querySelectorAll('[role="tab"]')];
            const selectedIndex = tabButtons.findIndex((button) => button.getAttribute('aria-selected') === 'true');
            const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabButtons.length - 1 : (selectedIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length;
            tabButtons[nextIndex]?.focus();
            const nextId = tabButtons[nextIndex]?.dataset.tabId;
            if (nextId) setTabId(nextId);
          }}>
            {pageTabs.map((item) => (
              <button key={item.id} id={`academic-record-tab-${item.id}`} data-tab-id={item.id} role="tab" aria-controls="academic-record-panel" aria-selected={item.id === currentTab} tabIndex={item.id === currentTab ? 0 : -1} className={item.id === currentTab ? 'btn-primary' : 'subtle-button'} onClick={() => setTabId(item.id)}>{item.label}</button>
            ))}
          </div>}
          {self && currentTab === 'history' && <label className="academic-record-term">
            <span className="academic-record-term-label">Academic term</span>
            <span className="academic-record-term-select"><select aria-label="Academic term" value={termId} onChange={event => setTermId(event.target.value)}><option value="">Current / latest assigned term</option>{terms.map(term => <option key={term.id} value={term.id}>{term.name}</option>)}</select><ChevronDown size={20} aria-hidden="true"/></span>
          </label>}
          {self && tabId === 'history' && termsError && <p className="api-error" role="alert">{termsError} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry terms</button></p>}
          <div className="academic-record-panel" role="tabpanel" id="academic-record-panel" aria-labelledby={`academic-record-tab-${currentTab}`} tabIndex={0}>
            <TabContent tab={tab} student={student} self={self} termId={termId} initialRecordId={initialRecordId} onPreferencesSaved={(saved) => setStudent((current) => ({ ...current, ...saved }))}/>
          </div>
          {financialHistoryOpen && self && user?.role === 'ADVISING_STUDENT' && <ExtraHoursFinancialHistory onBack={() => setFinancialHistoryOpen(false)}/>}
        </>
      )}
    </section>
  );
}

export default AdvisingDetails;
