import React, { useEffect, useState, useMemo, useRef } from 'react';
import { CalendarClock, LoaderCircle, TriangleAlert, Plus, X, Check, AlertCircle, ShieldCheck, Search, Info } from 'lucide-react';
import { getAdvisingSummary, createExtraHoursRequest, getExtraHoursCourseOptions } from './api.js';
import { dateLabel, timeLabel, workflowTone } from './format.js';
import { useAuth } from '../hooks/useAuth.js';
import './extraHoursRequests.css';
import './extra-hours-course-picker.css';

const normalizeCourseCode = code => String(code || '').replace(/\s+/g, '').toUpperCase();

// Req 59: read-only advising summary of one student for one academic term.

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

function CourseCombobox({
  courseCode,
  courseName,
  availableCourses = [],
  coursesLoading = false,
  onSelectCourse,
}) {
  const [query, setQuery] = useState(courseCode ? `${courseCode}${courseName ? ` — ${courseName}` : ''}` : '');
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);
  const editingSelection = useRef(false);

  useEffect(() => {
    if (editingSelection.current) { editingSelection.current = false; return; }
    if (courseCode) {
      setQuery(`${courseCode}${courseName ? ` — ${courseName}` : ''}`);
    } else {
      setQuery('');
    }
  }, [courseCode, courseName]);
  useEffect(() => {
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || query === `${courseCode} — ${courseName}`) return availableCourses.slice(0, 60);
    return availableCourses
      .filter((c) => {
        const codeMatch = c.code && normalizeCourseCode(c.code).includes(normalizeCourseCode(q));
        const nameMatch = c.name && c.name.toLowerCase().includes(q);
        return codeMatch || nameMatch;
      })
      .slice(0, 60);
  }, [availableCourses, query, courseCode, courseName]);

  return (
    <div ref={containerRef} className="course-combobox-wrap">
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <input
          type="text"
          className="course-combobox-input"
          placeholder={coursesLoading ? 'Loading available courses…' : 'Search by course code or title (e.g. CSEN 301)...'}
          value={query}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            if (courseCode) {
              editingSelection.current = true;
              onSelectCourse({ code: '', name: '', creditHours: null });
            }
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          required={!courseCode}
          style={{ paddingRight: 28 }}
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              onSelectCourse({ code: '', name: '', creditHours: 3 });
              setIsOpen(true);
            }}
            style={{
              position: 'absolute',
              right: 6,
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--muted)',
              display: 'flex',
              alignItems: 'center',
              padding: 2,
            }}
            title="Clear selection"
          >
            <X size={14} />
          </button>
        ) : (
          <Search size={14} style={{ position: 'absolute', right: 8, color: 'var(--muted)', pointerEvents: 'none' }} />
        )}
      </div>

      {isOpen && (
        <div className="course-combobox-menu">
          {coursesLoading ? (
            <div style={{ padding: '10px 12px', fontSize: 11, color: 'var(--muted)' }}>Loading this student's remaining courses…</div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: '10px 12px', fontSize: 11, color: 'var(--muted)' }}>
              {availableCourses.length ? <>No remaining courses matching &ldquo;{query}&rdquo;</> : 'No remaining curriculum courses are available for this student.'}
            </div>
          ) : (
            filtered.map((course) => (
              <button
                type="button"
                key={course.id || course.code}
                className="course-combobox-item"
                disabled={!course.eligible}
                title={course.blockedReason || ''}
                onClick={() => {
                  onSelectCourse(course);
                  setQuery(`${course.code} — ${course.name}`);
                  setIsOpen(false);
                }}
              >
                <div>
                  <b style={{ color: 'var(--ink)' }}>{course.code}</b>
                  <span style={{ color: 'var(--muted)', marginLeft: 8 }}>{course.name}</span>
                  {course.blockedReason && <small className="extra-hours-course-reason">{course.blockedReason}</small>}
                </div>
                {course.creditHours ? (
                  <span className="extra-hours-course-price">{course.creditHours}h · {course.isRepeated ? 'Repeated' : 'New'} · EGP {course.pricePerHour}/h</span>
                ) : null}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function AdvisingSummaryCard({ studentId, termId, onStatus, compactHeader = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  // Extra hours modal state (Req 83)
  const [extraModalOpen, setExtraModalOpen] = useState(false);
  const [availableCourses, setAvailableCourses] = useState([]);
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [coursesError, setCoursesError] = useState('');
  const [coursesAttempt, setCoursesAttempt] = useState(0);
  const [graduatingWithinOneYear, setGraduatingWithinOneYear] = useState(false);
  const [requestCourses, setRequestCourses] = useState([{ courseCode: '', courseName: '', creditHours: 3, maxCreditHours: null }]);
  const [requestReason, setRequestReason] = useState('');
  const [requestSubmitting, setRequestSubmitting] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestSuccess, setRequestSuccess] = useState('');

  const { user } = useAuth();
  const isAdvisorOrCoord = ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR'].includes(user?.role);

  useEffect(() => {
    if (!extraModalOpen) return;
    const controller = new AbortController();
    setCoursesLoading(true);
    setCoursesError(''); setAvailableCourses([]); setRequestError(''); setRequestSuccess('');
    setRequestCourses([{ courseCode: '', courseName: '', creditHours: 3, maxCreditHours: null }]);
    getExtraHoursCourseOptions(studentId, termId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setAvailableCourses(data.courses || []);
      })
      .catch((failure) => { if (!controller.signal.aborted) setCoursesError(failure.message || 'Could not load the student’s remaining courses. Retry loading the course list.'); })
      .finally(() => {
        if (!controller.signal.aborted) setCoursesLoading(false);
      });
    return () => controller.abort();
  }, [extraModalOpen, studentId, termId, coursesAttempt]);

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

  const handleAddCourseRow = () => {
    setRequestCourses([...requestCourses, { courseCode: '', courseName: '', creditHours: 3, maxCreditHours: null }]);
  };

  const handleRemoveCourseRow = (idx) => {
    setRequestCourses(requestCourses.filter((_, i) => i !== idx));
  };

  const handleCourseField = (idx, field, val) => {
    const updated = [...requestCourses];
    updated[idx][field] = val;
    setRequestCourses(updated);
  };

  const handleExtraHoursSubmit = async (e) => {
    e.preventDefault();
    setRequestError('');
    setRequestSuccess('');
    if (coursesLoading || coursesError) { setRequestError('Wait for the remaining courses to load, or retry the course list.'); return; }

    const validCourses = requestCourses
      .map((c) => ({
        courseCode: c.courseCode.trim().toUpperCase(),
        courseName: c.courseName.trim(),
        creditHours: Number(c.creditHours),
      }))
      .filter((c) => c.courseCode);

    if (validCourses.length === 0) {
      setRequestError('Add at least one course with its course code and credit hours.');
      return;
    }
    const selectedCodes = validCourses.map(c => normalizeCourseCode(c.courseCode));
    if (new Set(selectedCodes).size !== selectedCodes.length) { setRequestError('Select each course only once in the request.'); return; }
    if (validCourses.some(c => !availableCourses.find(option => normalizeCourseCode(option.code) === normalizeCourseCode(c.courseCode))?.eligible)) {
      setRequestError('Choose eligible courses from this student’s remaining-course list.'); return;
    }

    const totalRequested = validCourses.reduce((sum, c) => sum + (Number(c.creditHours) || 0), 0);
    const standardAllowance = Number(allowance?.allowedHours) || 0;

    const overCourse = requestCourses.find(
      (c) => c.maxCreditHours && Number(c.creditHours) > c.maxCreditHours
    );
    if (overCourse) {
      setRequestError(
        `Requested hours for ${overCourse.courseCode} (${overCourse.creditHours}h) cannot exceed the course's official credit hours (${overCourse.maxCreditHours}h).`
      );
      return;
    }

    if (!graduatingWithinOneYear && totalRequested > 3) {
      setRequestError(`A student not graduating within one year may add at most 3 credit hours (requested: ${totalRequested}h). Either reduce requested courses or check "Student is graduating within one year".`);
      return;
    }

    if (standardAllowance + totalRequested > 34) {
      setRequestError(`Total workload may not exceed 34 hours. Standard allowance is ${standardAllowance}h, requested extra is ${totalRequested}h (${standardAllowance + totalRequested}h total).`);
      return;
    }

    try {
      setRequestSubmitting(true);
      await createExtraHoursRequest({
        studentId,
        academicTermId: termId,
        courses: validCourses,
        graduatingWithinOneYear,
        reason: requestReason.trim(),
      });
      setRequestSuccess('Extra credit hours request submitted for Coordinator review!');
      window.setTimeout(() => {
        setExtraModalOpen(false);
        setRequestSuccess('');
        setAttempt((v) => v + 1);
      }, 1500);
    } catch (err) {
      setRequestError(err.message || 'Failed to submit extra hours request.');
    } finally {
      setRequestSubmitting(false);
    }
  };

  return (
    <div className={`advisor-panel advising-summary-card${compactHeader ? ' compact-header' : ''}`} style={{ marginTop: compactHeader ? 0 : 19 }}>
      {!compactHeader && <div className="advisor-panel-head">
        <div>
          <h3>Advising summary</h3>
          <p>Reasons, credit hours, schedule status and project eligibility.</p>
        </div>
        {data && <span className="member-count">{data.academicTerm?.name || 'TERM'}</span>}
      </div>}
      {!termId ? (
        <StatePanel icon={<CalendarClock size={22} />} title="Choose an academic term to see the allowance" text="Pick a term in the Draft schedule tab." />
      ) : error ? (
        <StatePanel role="alert" icon={<TriangleAlert size={22} />} title={error.message} text={error.hint} action={<button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>} />
      ) : !data ? (
        <StatePanel icon={<LoaderCircle size={22} />} title="Loading advising summary" text="Collecting reasons, allowance and eligibility." />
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
          {isAdvisorOrCoord && (
            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                className="subtle-button"
                style={{ fontSize: 10, padding: '5px 12px' }}
                onClick={() => setExtraModalOpen(true)}
              >
                <Plus size={13} /> Request extra credit hours
              </button>
            </div>
          )}
          {allowance.probation && (
            <p className="schedule-help"><span className="workflow-label gold"><i />Probation: the base {allowance.baseHours} h is reduced by {allowance.probationReductionPercent}%.</span></p>
          )}

          <div className="drawer-section-title spaced">SCHEDULE STATUS <span>03</span></div>
          <div className="workflow-card">
            <div className="workflow-card-head">
              <span className={`workflow-label ${workflowTone(status.workflowStatus)}`}><i />{status.workflowStatus}</span>
              {status.updatedAt && <span className="table-muted">Updated {dateLabel(status.updatedAt)}, {timeLabel(status.updatedAt)}</span>}
            </div>
            <div className="workflow-detail"><span>Draft</span><b>{status.hasDraft ? `${status.draftStatus} · ${status.courseCount} ${status.courseCount === 1 ? 'course' : 'courses'} · ${status.validationIssueCount} ${status.validationIssueCount === 1 ? 'issue' : 'issues'}` : 'No draft yet'}</b></div>
            <div className="workflow-detail"><span>Current blocking step</span><b>{status.blockingStep || 'None'}</b></div>
          </div>

          <div className="drawer-section-title spaced">BACHELOR PROJECT <span>04</span></div>
          <div className="workflow-card">
            <div className="workflow-card-head">
              <span className={`workflow-label ${project.eligible ? 'green' : 'gold'}`}><i />{project.eligible ? 'Eligible' : 'Not eligible'}</span>
            </div>
            <div className="workflow-detail"><span>Reason</span><b>{project.reason}</b></div>
            {project.outstandingSemester1to6?.length > 0 && <div className="workflow-detail"><span>Outstanding courses (semesters 1-6)</span><b>{project.outstandingSemester1to6.join(', ')}</b></div>}
            {project.englishOutstanding?.length > 0 && <div className="workflow-detail"><span>Outstanding English courses</span><b>{project.englishOutstanding.join(', ')}</b></div>}
          </div>

          <div className="drawer-section-title spaced">EXTRA CREDIT HOURS REQUESTS <span>05</span></div>
          {(!data.extraHoursRequests || data.extraHoursRequests.length === 0) ? (
            <p className="table-muted" style={{ margin: '8px 0' }}>No extra credit hours requests on record for this student.</p>
          ) : (
            <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
              {data.extraHoursRequests.map((req) => (
                <div key={req._id} className="workflow-card" style={{ padding: 12 }}>
                  <div className="workflow-card-head" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span className={`workflow-label ${req.withdrawnAt ? 'gray' : req.coordinatorDecision === 'Approved' ? 'green' : req.coordinatorDecision === 'Rejected' ? 'red' : 'gold'}`}>
                        <i />{req.withdrawnAt ? 'Withdrawn' : req.coordinatorDecision}
                      </span>
                      {req.coordinatorDecision === 'Approved' && (
                        <span className="extra-hours-badge" style={{ fontSize: 9 }}>
                          {req.settlementStatus}
                        </span>
                      )}
                    </div>
                    <span className="table-muted" style={{ fontSize: 9 }}>
                      {dateLabel(req.createdAt)}
                    </span>
                  </div>

                  <div className="workflow-detail">
                    <span>Requested extra</span>
                    <b>+{req.requestedHours}h (Total: {req.totalHours}h / 34h max)</b>
                  </div>
                  <div className="workflow-detail">
                    <span>Itemized cost</span>
                    <b style={{ color: '#c39a58' }}>EGP {req.totalCost?.toLocaleString()}</b>
                  </div>
                  <div className="workflow-detail">
                    <span>Courses</span>
                    <b>
                      {(req.courses || []).map((c) => `${c.courseCode} (${c.creditHours}h${c.isRepeated ? ' · Repeated' : ''})`).join(', ')}
                    </b>
                  </div>
                  {req.reason && (
                    <div className="workflow-detail" style={{ marginTop: 4 }}>
                      <span>Advisor note</span>
                      <b style={{ fontWeight: 400, fontSize: 10 }}>{req.reason}</b>
                    </div>
                  )}
                  {req.responseNote && (
                    <div className="workflow-detail" style={{ marginTop: 4, background: 'var(--paper)', padding: '6px 8px', borderRadius: 4 }}>
                      <span style={{ fontSize: 9 }}>Coordinator note</span>
                      <b style={{ fontWeight: 400, fontSize: 10 }}>{req.responseNote}</b>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Advisor Extra Hours Request Modal (Req 83) */}
      {extraModalOpen && (
        <div className="extra-hours-modal-overlay" onClick={() => setExtraModalOpen(false)}>
          <div className="extra-hours-modal" onClick={(e) => e.stopPropagation()}>
            <div className="extra-hours-modal-head">
              <div>
                <div className="eyebrow">ACADEMIC ADVISOR ACTION · FR83</div>
                <h3>Request extra credit hours</h3>
                <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 11 }}>
                  Specify the courses and requested hours for this student. Repeated courses cost EGP 1,000/hr; new courses cost EGP 800/hr.
                </p>
              </div>
              <button
                type="button"
                className="extra-hours-modal-close"
                onClick={() => setExtraModalOpen(false)}
                aria-label="Close dialog"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleExtraHoursSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <div className="extra-hours-modal-body">
                {coursesError && <div className="api-error" role="alert"><span>{coursesError}</span><button type="button" className="text-button" onClick={() => setCoursesAttempt(value => value + 1)}>Retry courses</button></div>}
                {allowance?.probation ? (
                  <div className="slot-change-error" role="alert">
                    <AlertCircle size={16} />
                    <div>
                      <b>Probation student cannot receive extra credit hours</b>
                      <span>Students on probation must focus on their reduced allowance ({allowance?.allowedHours}h) and cannot be assigned extra hours.</span>
                    </div>
                  </div>
                ) : (allowance?.allowedHours || 0) >= 34 ? (
                  <div
                    className="slot-change-error"
                    role="alert"
                    style={{
                      background: 'color-mix(in srgb, #c39a58 10%, var(--surface))',
                      borderColor: 'color-mix(in srgb, #c39a58 35%, var(--line))',
                      color: '#c39a58',
                    }}
                  >
                    <Info size={16} color="#c39a58" />
                    <div>
                      <b>Student is already at the maximum allowed allowance (34h)</b>
                      <span style={{ color: 'var(--muted)', display: 'block', marginTop: 4 }}>
                        Under university regulations (Requirement 83), no student may exceed 34 total hours per semester.
                        Because this student already has a standard allowance of 34 hours, no additional credit hours can be requested.
                      </span>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="extra-hours-eligibility-box">
                      <b><ShieldCheck size={14} color="var(--teal)" /> Student Credit Status</b>
                      <span>
                        Standard Allowance: <b>{allowance?.allowedHours}h</b> · Maximum Allowed Total: <b>34h</b>
                      </span>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, cursor: 'pointer', fontSize: 11, color: 'var(--ink)' }}>
                        <input
                          type="checkbox"
                          checked={graduatingWithinOneYear}
                          onChange={(e) => setGraduatingWithinOneYear(e.target.checked)}
                        />
                        <span>Student is graduating within one year (may add hours up to the 34-hour maximum)</span>
                      </label>
                      <span style={{ color: 'var(--muted)', fontSize: 9 }}>
                        {graduatingWithinOneYear
                          ? `Eligible to request up to ${Math.max(0, 34 - (allowance?.allowedHours || 0))} extra hours.`
                          : 'Students not graduating within one year may add at most 3 credit hours.'}
                      </span>
                    </div>

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <div className="drawer-section-title" style={{ margin: 0 }}>REQUESTED COURSES</div>
                        <button
                          type="button"
                          className="subtle-button"
                          style={{ fontSize: 9, padding: '3px 8px' }}
                          onClick={handleAddCourseRow}
                        >
                          <Plus size={11} /> Add another course
                        </button>
                      </div>

                      {requestCourses.map((c, idx) => (
                        <div
                          key={idx}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 110px auto',
                            gap: 10,
                            alignItems: 'start',
                            marginBottom: 10,
                            padding: '10px 12px',
                            background: 'color-mix(in srgb, var(--paper) 45%, var(--surface))',
                            borderRadius: 6,
                            border: '1px solid var(--line)',
                          }}
                        >
                          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 10, fontWeight: 600 }}>
                            Select Course
                            <CourseCombobox
                              courseCode={c.courseCode}
                              courseName={c.courseName}
                              availableCourses={availableCourses.map(option => {
                                const duplicate = requestCourses.some((item, otherIndex) => otherIndex !== idx && normalizeCourseCode(item.courseCode) === normalizeCourseCode(option.code));
                                return duplicate ? { ...option, eligible: false, blockedReason: 'Already selected in this request.' } : option;
                              })}
                              coursesLoading={coursesLoading}
                              onSelectCourse={(selected) => {
                                const updated = [...requestCourses];
                                updated[idx].courseCode = selected.code || '';
                                updated[idx].courseName = selected.name || '';
                                const courseHours = selected.creditHours && Number(selected.creditHours) > 0 ? Number(selected.creditHours) : 3;
                                updated[idx].creditHours = courseHours;
                                updated[idx].maxCreditHours = selected.creditHours && Number(selected.creditHours) > 0 ? Number(selected.creditHours) : null;
                                setRequestCourses(updated);
                              }}
                            />
                            {c.courseName && (
                              <span style={{ fontSize: 9, color: 'var(--muted)', fontWeight: 400, marginTop: 2 }}>
                                {c.courseName}
                              </span>
                            )}
                          </label>

                          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 10, fontWeight: 600 }}>
                            Requested Hours
                            <input
                              type="number"
                              min="1"
                              max={c.maxCreditHours || 12}
                              value={c.creditHours}
                              onChange={(e) => handleCourseField(idx, 'creditHours', e.target.value)}
                              required
                              title={c.maxCreditHours ? `Credit hours for ${c.courseCode || 'course'} (max ${c.maxCreditHours}h)` : 'Credit hours requested for this course'}
                              style={{
                                height: 36,
                                padding: '6px 8px',
                                fontSize: 11,
                                background: 'var(--surface)',
                                color: 'var(--ink)',
                                border: `1px solid ${c.maxCreditHours && Number(c.creditHours) > c.maxCreditHours ? 'var(--red)' : 'var(--line)'}`,
                                borderRadius: 4,
                                boxSizing: 'border-box',
                              }}
                            />
                            {c.maxCreditHours && Number(c.creditHours) > c.maxCreditHours ? (
                              <span style={{ fontSize: 9, color: 'var(--red)', fontWeight: 600 }}>
                                Exceeds {c.maxCreditHours}h max
                              </span>
                            ) : (
                              <span style={{ fontSize: 9, color: 'var(--muted)', fontWeight: 400 }}>
                                {c.maxCreditHours ? `Course weight: ${c.maxCreditHours}h` : 'Hours for course'}
                              </span>
                            )}
                          </label>

                          {requestCourses.length > 1 && (
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => handleRemoveCourseRow(idx)}
                              style={{ height: 36, color: 'var(--red)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px', marginTop: 18 }}
                              title="Remove course"
                            >
                              <X size={16} />
                            </button>
                          )}
                        </div>
                      ))}

                      <div
                        style={{
                          padding: '10px 12px',
                          background: 'color-mix(in srgb, var(--paper) 60%, var(--surface))',
                          borderRadius: 5,
                          border: `1px solid ${(!graduatingWithinOneYear &&
                            requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) > 3) ||
                            (allowance?.allowedHours || 0) +
                            requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) >
                            34
                            ? 'var(--red)'
                            : 'var(--line)'
                            }`,
                          fontSize: 10,
                          color: 'var(--muted)',
                          marginBottom: 10,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span>
                            Total requested:{' '}
                            <b
                              style={{
                                color:
                                  !graduatingWithinOneYear &&
                                    requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) > 3
                                    ? 'var(--red)'
                                    : 'var(--ink)',
                              }}
                            >
                              {requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0)} extra credit hour(s)
                            </b>
                            {!graduatingWithinOneYear &&
                              requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) > 3 && (
                                <span style={{ color: 'var(--red)', fontWeight: 600, marginLeft: 6 }}>
                                  (Max 3h for non-graduating)
                                </span>
                              )}
                          </span>
                          <span>
                            New total:{' '}
                            <b
                              style={{
                                color:
                                  (allowance?.allowedHours || 0) +
                                    requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) >
                                    34
                                    ? 'var(--red)'
                                    : 'var(--teal)',
                              }}
                            >
                              {(allowance?.allowedHours || 0) +
                                requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0)}
                              h
                            </b>{' '}
                            / 34h max
                          </span>
                        </div>

                        {!graduatingWithinOneYear &&
                          requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) > 3 && (
                            <div style={{ marginTop: 6, color: 'var(--red)', fontSize: 9.5, display: 'flex', alignItems: 'center', gap: 5 }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>
                                Non-graduating students may add at most 3 credit hours. Check &ldquo;Student is graduating within one year&rdquo; above if graduating, or reduce requested hours.
                              </span>
                            </div>
                          )}

                        {(allowance?.allowedHours || 0) +
                          requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) >
                          34 && (
                            <div style={{ marginTop: 6, color: 'var(--red)', fontSize: 9.5, display: 'flex', alignItems: 'center', gap: 5 }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>
                                Combined total ({Number(allowance?.allowedHours || 0) + requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0)}h) exceeds the 34h maximum allowed by university policy.
                              </span>
                            </div>
                          )}
                      </div>
                    </div>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 10, fontWeight: 600, color: 'var(--ink)' }}>
                      Advisor Rationale Note
                      <textarea
                        placeholder="Provide details on why this advising student requires extra credit hours..."
                        value={requestReason}
                        onChange={(e) => setRequestReason(e.target.value)}
                        style={{ minHeight: 50, padding: 8, fontSize: 10, borderRadius: 4, border: '1px solid var(--line)' }}
                      />
                    </label>

                    {requestError && (
                      <div className="slot-change-error" role="alert" style={{ margin: 0 }}>
                        <AlertCircle size={15} />
                        <div><b>Unable to submit</b><span>{requestError}</span></div>
                      </div>
                    )}

                    {requestSuccess && (
                      <div className="slot-change-success" role="status" style={{ margin: 0 }}>
                        <Check size={15} />
                        <div><b>Success</b><span>{requestSuccess}</span></div>
                      </div>
                    )}

                  </>
                )}
              </div>

              <div className="extra-hours-modal-footer">
                <button
                  type="button"
                  className="subtle-button"
                  onClick={() => setExtraModalOpen(false)}
                >
                  Cancel
                </button>
                {!allowance?.probation && (allowance?.allowedHours || 0) < 34 && (
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={
                      requestSubmitting || coursesLoading || Boolean(coursesError) || !requestCourses.some(item => item.courseCode) ||
                      (allowance?.allowedHours || 0) +
                      requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) >
                      34 ||
                      (!graduatingWithinOneYear &&
                        requestCourses.reduce((sum, item) => sum + (Number(item.creditHours) || 0), 0) > 3)
                    }
                  >
                    {requestSubmitting ? 'Submitting…' : 'Submit request for Coordinator review'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default AdvisingSummaryCard;
