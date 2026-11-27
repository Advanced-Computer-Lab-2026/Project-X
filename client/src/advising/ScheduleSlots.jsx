import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, BookOpen, CalendarClock, LoaderCircle, Plus, Trash2, TriangleAlert, X } from 'lucide-react';
import { getAcademicTerms } from '../api.js';
import { defaultTermId } from '../scheduling/ProcessedSchedule.jsx';
import { assignCourseSlots, changeCourseSlot, getAdvisingSchedule, getCourseSlotOptions, removeCourseSlot } from './api.js';
import { dateLabel, timeLabel } from './format.js';

// FR75-78: lecture, tutorial and lab slots of the courses in an advising student's draft schedule.
// The draft and its courses come from the planning FRs (62, 71); this view assigns, changes and removes slots.

function StatePanel({ icon, title, text, action, role = 'status' }) {
  return <div className="empty-state" role={role}>{icon}<b>{title}</b><span>{text}</span>{action}</div>;
}

const slotName = (slot) => `${slot.type} ${slot.meetingNumber ?? 1}`;
const slotTime = (slot) => `${slot.day} ${slot.startTime}–${slot.endTime}`;
// Assigned slots are listed in the order of the week (Saturday first), then by start time.
const WEEK_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const byWeekOrder = (a, b) => WEEK_DAYS.indexOf(a.day) - WEEK_DAYS.indexOf(b.day) || String(a.startTime).localeCompare(String(b.startTime));

function SlotOptions({ studentId, termId, course, version, onChanged, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [busyId, setBusyId] = useState('');
  const [actionError, setActionError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    getCourseSlotOptions(studentId, termId, course.courseCode, controller.signal)
      .then(setData)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [studentId, termId, course.courseCode, version, attempt]);

  const assign = async (slot) => {
    setBusyId(slot._id);
    setActionError(null);
    try {
      const schedule = slot.replacesSlotId
        ? await changeCourseSlot(studentId, termId, course.courseCode, slot.replacesSlotId, slot._id)
        : await assignCourseSlots(studentId, termId, course.courseCode, [slot._id]);
      onChanged(schedule, `${slotName(slot)} of ${course.courseCode} ${slot.replacesSlotId ? 'changed to' : 'assigned to'} group ${slot.group}.`);
    } catch (failure) {
      setActionError(failure);
      setAttempt((value) => value + 1);
    } finally {
      setBusyId('');
    }
  };

  // Same removal as the trash icon of the course table (FR78), offered next to the assigned slot.
  const unassign = async (slot) => {
    if (!window.confirm(`Remove ${slotName(slot)} group ${slot.group} from ${course.courseCode}? Its seat is released.`)) return;
    setBusyId(slot._id);
    setActionError(null);
    try {
      const schedule = await removeCourseSlot(studentId, termId, course.courseCode, slot._id);
      onChanged(schedule, `${slotName(slot)} group ${slot.group} removed from ${course.courseCode}.`);
    } catch (failure) {
      setActionError(failure);
      setAttempt((value) => value + 1);
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="advisor-panel" style={{ marginTop: 12 }}>
      <div className="advisor-panel-head">
        <div>
          <h3>{course.courseCode} slots</h3>
          <p>{course.courseName}. Pick one slot for each lecture, tutorial and lab meeting; each slot takes one seat. Switching moves the seat to the new slot.</p>
        </div>
        <button className="subtle-button" onClick={onClose}><X size={13}/>Close</button>
      </div>
      {actionError && <p className="api-error" role="alert"><b>{actionError.message}</b><span>{actionError.hint}</span></p>}
      <div className="student-table-wrap">
        {error ? (
          <StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={<button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}/>
        ) : !data ? (
          <StatePanel icon={<LoaderCircle size={22}/>} title="Loading slots" text="Checking the offering timetable and remaining seats."/>
        ) : data.slots.length === 0 ? (
          <StatePanel icon={<CalendarClock size={22}/>} title="No slots in this offering" text="Ask the Administrator to add lecture, tutorial and lab slots to the offering."/>
        ) : (
          <table className="student-table">
            <thead><tr><th>SLOT</th><th>GROUP</th><th>DAY AND TIME</th><th>LOCATION</th><th>REMAINING SEATS</th><th></th></tr></thead>
            <tbody>
              {data.slots.map((slot) => (
                <tr key={slot._id} style={{ cursor: 'default' }}>
                  <td><b>{slotName(slot)}</b></td>
                  <td>{slot.group}</td>
                  <td><span className="date-label">{slotTime(slot)}</span></td>
                  <td><span className="table-muted">{slot.location}</span></td>
                  <td>{slot.remainingCapacity} / {slot.capacity}</td>
                  <td>
                    {slot.assigned ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span className="workflow-label green"><i/>Assigned</span>
                        {data.editable && (
                          <button className="danger-button" disabled={Boolean(busyId)} aria-label={`Remove ${slotName(slot)} group ${slot.group}`} onClick={() => unassign(slot)}>
                            {busyId === slot._id ? <LoaderCircle size={13}/> : <Trash2 size={13}/>} Remove
                          </button>
                        )}
                      </span>
                    )
                      : slot.blockedReason ? <span className="table-muted">{slot.blockedReason}</span>
                        : data.editable && <button className="btn-primary" disabled={Boolean(busyId)} onClick={() => assign(slot)}>
                          {busyId === slot._id ? <LoaderCircle size={13}/> : slot.replacesSlotId ? <ArrowLeftRight size={13}/> : <Plus size={13}/>}
                          {slot.replacesSlotId ? 'Switch to this' : 'Assign'}
                        </button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function ScheduleSlots({ student, termId: controlledTermId, reloadKey, onScheduleChanged }) {
  const controlled = controlledTermId !== undefined;
  const [terms, setTerms] = useState([]);
  const [ownTermId, setTermId] = useState('');
  const termId = controlled ? controlledTermId : ownTermId;
  const [termsError, setTermsError] = useState(null);
  const [termAttempt, setTermAttempt] = useState(0);
  const [schedule, setSchedule] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [openCourse, setOpenCourse] = useState('');
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState(null);

  useEffect(() => {
    if (controlled) return undefined;
    let current = true;
    setTermsError(null);
    getAcademicTerms()
      .then((list) => { if (current) { setTerms(list); setTermId((previous) => previous || defaultTermId(list)); } })
      .catch((failure) => { if (current) setTermsError(failure); });
    return () => { current = false; };
  }, [termAttempt, controlled]);

  useEffect(() => {
    if (!termId) return undefined;
    const controller = new AbortController();
    setSchedule(null);
    setError(null);
    getAdvisingSchedule(student._id, termId, controller.signal)
      .then(setSchedule)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [student._id, termId, attempt, reloadKey]);

  const changeTerm = (value) => {
    setTermId(value);
    setOpenCourse('');
    setNotice('');
    setActionError(null);
  };

  const changed = (updated, message) => {
    setSchedule(updated);
    setNotice(message);
    setActionError(null);
    if (onScheduleChanged) onScheduleChanged(updated);
  };

  const remove = async (course, slot) => {
    if (!window.confirm(`Remove ${slotName(slot)} group ${slot.group} from ${course.courseCode}? Its seat is released.`)) return;
    setBusyId(slot.slotId);
    setNotice('');
    setActionError(null);
    try {
      changed(await removeCourseSlot(student._id, termId, course.courseCode, slot.slotId), `${slotName(slot)} group ${slot.group} removed from ${course.courseCode}.`);
    } catch (failure) {
      setActionError(failure);
    } finally {
      setBusyId('');
    }
  };

  const selected = schedule?.courses.find((course) => course.courseCode === openCourse);

  return (
    <>
      {!controlled && <label className="assignment-select">Academic term
        <select value={termId} onChange={(event) => changeTerm(event.target.value)} disabled={!terms.length}>
          <option value="">Choose term</option>
          {terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
        </select>
      </label>}
      {!controlled && termsError && <p className="api-error" role="alert"><b>{termsError.message}</b><span>{termsError.hint}</span><button className="text-button" onClick={() => setTermAttempt((value) => value + 1)}>Retry terms</button></p>}

      {!termId ? (
        <div className="directory-panel"><StatePanel icon={<CalendarClock size={22}/>} title="Choose an academic term" text="Pick the term of the draft schedule to manage its slots."/></div>
      ) : error ? (
        <div className="directory-panel"><StatePanel role="alert" icon={<TriangleAlert size={22}/>} title={error.message} text={error.hint} action={error.status === 404 ? null : <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}/></div>
      ) : !schedule ? (
        <div className="directory-panel"><StatePanel icon={<LoaderCircle size={22}/>} title="Loading draft schedule" text="Fetching the courses and assigned slots."/></div>
      ) : (
        <>
          <div className="advisor-panel" style={{ marginTop: 12 }}>
            <div className="advisor-panel-head">
              <div>
                <h3>Draft schedule · {schedule.term.name}</h3>
                <p>{schedule.editable ? 'Assign or remove lecture, tutorial and lab slots for each course.' : `This schedule is ${schedule.status}. Only a Draft schedule can be edited.`} Last updated {dateLabel(schedule.updatedAt)} {timeLabel(schedule.updatedAt)}.</p>
              </div>
              <span className="workflow-label"><i/>{schedule.status}</span>
            </div>
            {notice && <p className="schedule-help" role="status" style={{ padding: '0 15px 10px' }}><span className="workflow-label green"><i/>{notice}</span></p>}
            {actionError && <p className="api-error" role="alert"><b>{actionError.message}</b><span>{actionError.hint}</span></p>}
            <div className="student-table-wrap">
              {schedule.courses.length === 0 ? (
                <StatePanel icon={<BookOpen size={22}/>} title="No courses in this draft" text="Add courses to the draft first, then assign their slots."/>
              ) : (
                <table className="student-table">
                  <thead><tr><th>COURSE</th><th>ASSIGNED SLOTS</th><th>STILL MISSING</th><th></th></tr></thead>
                  <tbody>
                    {schedule.courses.map((course) => (
                      <tr key={course.courseCode} style={{ cursor: 'default' }}>
                        <td><span className="date-label">{course.courseCode}</span><br/><b>{course.courseName}</b></td>
                        <td>
                          {course.slots.length === 0 ? <span className="table-muted">None yet</span> : [...course.slots].sort(byWeekOrder).map((slot) => (
                            <div key={slot.slotId} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                              <span><b>{slotName(slot)}</b> · G{slot.group} · <span className="table-muted">{slotTime(slot)} · {slot.location}</span></span>
                              {schedule.editable && (
                                <button className="text-button" aria-label={`Remove ${slotName(slot)} of ${course.courseCode}`} disabled={Boolean(busyId)} onClick={() => remove(course, slot)}>
                                  {busyId === slot.slotId ? <LoaderCircle size={13}/> : <Trash2 size={13}/>}
                                </button>
                              )}
                            </div>
                          ))}
                        </td>
                        <td>{course.missingComponents.length === 0 ? <span className="workflow-label green"><i/>Complete</span>
                          : <span className="account-label inactive"><i/>{course.missingComponents.join(', ')}</span>}</td>
                        <td>
                          <button className={openCourse === course.courseCode ? 'btn-primary' : 'subtle-button'} onClick={() => setOpenCourse(openCourse === course.courseCode ? '' : course.courseCode)}>
                            <CalendarClock size={13}/>{schedule.editable ? 'Choose slots' : 'View slots'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
          {selected && (
            <SlotOptions key={`${termId}:${selected.courseCode}`} studentId={student._id} termId={termId} course={selected} version={schedule.updatedAt}
              onChanged={changed} onClose={() => setOpenCourse('')}/>
          )}
        </>
      )}
    </>
  );
}

export default ScheduleSlots;
