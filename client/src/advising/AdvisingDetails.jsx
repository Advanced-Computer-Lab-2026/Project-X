import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Clock3, LoaderCircle, TriangleAlert } from 'lucide-react';
import { getAdvisingStudent, getMandatoryCandidates } from './api.js';
import { dateLabel, initials, timeLabel, workflowTone } from './format.js';
import { ArrowLeft, BookOpen, Clock3, LoaderCircle, TriangleAlert, ChevronDown } from 'lucide-react';
import { getAdvisingStudent, getMandatoryCandidates, getTranscript } from './api.js';
import { ArrowLeft, BookOpen, Clock3, LoaderCircle, TriangleAlert, ChevronDown, Download } from 'lucide-react';
import { ArrowLeft, BookOpen, Clock3, LoaderCircle, TriangleAlert, ChevronDown, Download, Plus, Trash2, GripVertical, Save } from 'lucide-react';
import { getAdvisingStudent, getMandatoryCandidates, getTranscript, updatePreferences } from './api.js';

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
      <div className="directory-panel print-hide-panel" style={{ marginBottom: 19, padding: '15px 20px' }}>
         <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
             <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--muted)' }}>ATTENDED ACADEMIC YEAR</span>
                <label className="assignment-select" style={{ marginTop: 0, width: 220 }}>
                    <select value={selectedYear} onChange={(e) => setSelectedYear(e.target.value)}>
                        {data.years.map(year => <option key={year} value={year}>{year} Academic Year</option>)}
                    </select>
                    <ChevronDown size={13}/>
                </label>
             </div>
             <button className="subtle-button print-hide" onClick={() => window.print()}>
                <Download size={14}/> Download PDF
             </button>
         </div>
      </div>
      
      {sortedTerms.map(([term, termRecords]) => (
          <div className="advisor-panel" style={{ marginBottom: 19, breakInside: 'avoid' }} key={term}>
             <div className="advisor-panel-head">
                <div><h3>{term} Term</h3></div>
                <span className="member-count">{termRecords.length} {termRecords.length === 1 ? 'COURSE' : 'COURSES'}</span>
             </div>
             <div className="student-table-wrap">
                <table className="student-table">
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
                </table>
             </div>
          </div>
      ))}
    </>
  );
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

// FR57: Scheduling Preferences View
function SchedulingPreferences({ student, setStudent }) {
  const [prefs, setPrefs] = useState(student.preferences || []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const categories = ['Preferred Day', 'Avoided Day', 'Preferred Time Range', 'Avoided Time Range', 'Preferred Group', 'Day Off', 'Note'];

  const handleAdd = () => setPrefs([...prefs, { category: 'Preferred Day', value: '' }]);
  const handleRemove = (index) => setPrefs(prefs.filter((_, i) => i !== index));
  const handleChange = (index, field, val) => {
      const newPrefs = [...prefs];
      newPrefs[index][field] = val;
      setPrefs(newPrefs);
  };

  const handleMove = (index, direction) => {
      if ((direction === -1 && index === 0) || (direction === 1 && index === prefs.length - 1)) return;
      const newPrefs = [...prefs];
      [newPrefs[index], newPrefs[index + direction]] = [newPrefs[index + direction], newPrefs[index]];
      setPrefs(newPrefs);
  };

  const handleSave = async () => {
      setSaving(true);
      setError(null);
      try {
          const res = await updatePreferences(student._id, prefs);
          setStudent(res.student);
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
            {student.preferencesUpdatedAt && <span className="table-muted">Updated: {dateLabel(student.preferencesUpdatedAt)}</span>}
        </div>
        
        <div style={{ padding: '15px 20px' }}>
            {error && (
                <div className="empty-state" role="alert" style={{ minHeight: 'auto', padding: '10px', marginBottom: '15px', border: '1px solid var(--red)' }}>
                    <b style={{ color: 'var(--red)' }}>{error.message}</b>
                    <span>{error.hint}</span>
                </div>
            )}
            
            {prefs.map((pref, index) => (
                <div key={index} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', color: 'var(--muted)' }}>
                        <button className="icon-button" style={{ width: 20, height: 20 }} disabled={index === 0} onClick={() => handleMove(index, -1)}>↑</button>
                        <button className="icon-button" style={{ width: 20, height: 20 }} disabled={index === prefs.length - 1} onClick={() => handleMove(index, 1)}>↓</button>
                    </div>
                    <span className="member-count" style={{ width: '25px', textAlign: 'center' }}>{index + 1}</span>
                    <label className="filter-select-wrap" style={{ flex: '0 0 160px', height: '35px' }}>
                        <select className="filter-select" style={{ fontSize: '11px', width: '100%' }} value={pref.category} onChange={(e) => handleChange(index, 'category', e.target.value)}>
                            {categories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                        </select>
                        <ChevronDown size={12}/>
                    </label>
                    <input 
                        className="search-input" 
                        style={{ flex: 1, height: '35px' }} 
                        placeholder="Detail (e.g. 'Monday', 'T20', 'After 12 PM')"
                        value={pref.value} 
                        onChange={(e) => handleChange(index, 'value', e.target.value)} 
                    />
                    <button className="remove-button" style={{ height: '35px' }} onClick={() => handleRemove(index)}><Trash2 size={14}/></button>
                </div>
            ))}

            {prefs.length === 0 && <p className="table-muted" style={{ fontSize: 11, marginBottom: 15 }}>No preferences added yet.</p>}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '15px', paddingTop: '15px', borderTop: '1px solid var(--line)' }}>
                <button className="subtle-button" onClick={handleAdd}><Plus size={14}/> Add Preference</button>
                <button className="btn-primary" onClick={handleSave} disabled={saving}>
                    {saving ? <LoaderCircle size={14} className="spin" /> : <Save size={14}/>} 
                    {saving ? 'Saving...' : 'Save Preferences'}
                </button>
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
                <table className="student-table">
                    <thead>
                        <tr>
                            <th>PRIORITY</th>
                            <th>CATEGORY</th>
                            <th>PREFERENCE DETAIL</th>
                        </tr>
                    </thead>
                    <tbody>
                        {prefs.sort((a, b) => a.priority - b.priority).map((pref) => (
                            <tr key={pref._id || pref.priority} style={{ cursor: 'default' }}>
                                <td><span className="member-count" style={{ width: 24, textAlign: 'center', display: 'inline-block' }}>{pref.priority}</span></td>
                                <td><span className="workflow-label"><i/>{pref.category}</span></td>
                                <td><b>{pref.value}</b></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    </div>
  );
}

// Ensure your TabContent does not pass setStudent down anymore, as it's read-only here
function TabContent({ tab, student }) {
  if (tab.id === 'overview') return <Overview student={student}/>;
  if (tab.id === 'history') return <AcademicHistory student={student}/>;
  if (tab.id === 'transcript') return <Transcript studentId={student._id}/>;
  if (tab.id === 'preferences') return <SchedulingPreferences student={student}/>;
  
  return (
    <div className="directory-panel">
      <StatePanel icon={<BookOpen size={22}/>} title={tab.label} text={`${tab.label} for ${student.name} is not available yet.`}/>
    </div>
  );
}

function TabContent({ tab, student, setStudent }) {
  if (tab.id === 'overview') return <Overview student={student}/>;
  if (tab.id === 'history') return <AcademicHistory student={student}/>;
  if (tab.id === 'transcript') return <Transcript studentId={student._id}/>;
  if (tab.id === 'preferences') return <SchedulingPreferences student={student} setStudent={setStudent}/>;
  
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
          <TabContent tab={tab} student={student} setStudent={setStudent}/>
        </>
      )}
    </section>
  );
}

export default AdvisingDetails;