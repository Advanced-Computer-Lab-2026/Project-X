import React, { useEffect, useRef, useState } from 'react';
import { getAcademicTerms, request } from '../api.js';

const message = (error) => `${error.message} ${error.hint || ''}`.trim();
function Slots({ slots = [] }) {
  return slots.length ? <div className="student-table-wrap"><table className="student-table"><thead><tr><th>COURSE</th><th>TYPE</th><th>DAY</th><th>TIME / PERIOD</th><th>ROOM</th></tr></thead><tbody>{slots.map((slot, index) => <tr key={index}><td>{slot.courseCode || '—'} {slot.courseName}</td><td>{slot.type || slot.slotType || '—'}</td><td>{slot.day || '—'}</td><td>{slot.startTime ? `${slot.startTime}–${slot.endTime}` : slot.period ?? '—'}</td><td>{slot.room || '—'}</td></tr>)}</tbody></table></div> : <p>No slots are available.</p>;
}

export default function SchedulingWorkspace({ user }) {
  const staff = ['ADMINISTRATOR', 'COORDINATOR'].includes(user.role);
  const [terms, setTerms] = useState([]), [termId, setTermId] = useState(''), [offerings, setOfferings] = useState([]);
  const [templateId, setTemplateId] = useState(''), [name, setName] = useState(''), [description, setDescription] = useState(''), [chosen, setChosen] = useState([]);
  const [studentId, setStudentId] = useState(user.studentId || ''), [view, setView] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0), [course, setCourse] = useState(null);
  const pending = useRef(false), reads = useRef(null);
  useEffect(() => {
    let active = true;
    getAcademicTerms().then((data) => { if (active) setTerms(data); }).catch((failure) => { if (active) setError(message(failure)); });
    return () => { active = false; reads.current?.abort(); };
  }, [staff, attempt]);
  useEffect(() => {
    setChosen([]); setOfferings([]); setView(null); setCourse(null);
    if (!staff || !termId) return undefined;
    const controller = new AbortController();
    request(`/offerings?termId=${encodeURIComponent(termId)}`, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setOfferings(Array.isArray(data) ? data : data.offerings || []); })
      .catch((failure) => { if (!controller.signal.aborted) setError(message(failure)); });
    return () => controller.abort();
  }, [staff, termId]);

  async function perform(action) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (failure) { if (failure.name !== 'AbortError') setError(message(failure)); }
    finally { pending.current = false; setBusy(false); }
  }
  const createOrUpdate = (update) => perform(async () => {
    const data = await request(update ? `/scheduling/templates/${encodeURIComponent(templateId)}` : '/scheduling/templates', { method: update ? 'PUT' : 'POST', body: { name, description, ...(update ? {} : { academicTerm: termId }), offerings: chosen } });
    setTemplateId(data.template._id); setNotice(`${data.message} Template reference: ${data.template._id}`);
  });
  const assign = (reassign) => perform(async () => {
    const data = await request('/scheduling/assign', { method: reassign ? 'PUT' : 'POST', body: { studentId, templateId, academicTermId: termId } });
    setView(null); setNotice(data.message);
  });
  const loadSchedule = () => perform(async () => {
    reads.current?.abort(); const controller = new AbortController(); reads.current = controller;
    const base = `/scheduling/student/${encodeURIComponent(studentId)}`;
    const [weekly, registered, destinations] = await Promise.all([
      request(`${base}/weekly-schedule?termId=${termId}`, { signal: controller.signal }),
      request(`${base}/registered-courses?termId=${termId}`, { signal: controller.signal }),
      request(`${base}/swap-destinations?termId=${termId}`, { signal: controller.signal }),
    ]);
    setView({ weekly, registered, destinations }); setCourse(null);
  });
  const loadCourse = (code) => perform(async () => setCourse(await request(`/scheduling/student/${encodeURIComponent(studentId)}/course/${encodeURIComponent(code)}?termId=${termId}`)));
  return <section className="directory-section"><div className="section-heading"><div><h2>{staff ? 'Schedule management' : 'Schedule details'}<span className="title-period">.</span></h2><p>{staff ? 'Create or update normal-student templates and manage assignments.' : 'View your registered courses, slots, and eligible destination groups.'}</p></div></div>
    {error && <div className="api-error" role="alert"><span>{error}</span><button className="text-button" disabled={busy} onClick={() => setAttempt((value) => value + 1)}>Reload available data</button></div>}{notice && <p className="modal-note" role="status">{notice}</p>}
    <div className="directory-panel" style={{ padding: 20 }}><label className="field-label" htmlFor="schedule-term">Academic term</label><select id="schedule-term" className="form-input" value={termId} disabled={busy} onChange={(event) => { setTermId(event.target.value); setError(''); }}>{<option value="">Select term</option>}{terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}</select>
      {staff && <><h3>Schedule template</h3><p>After creating a template, keep its reference for updates and student assignments.</p><label className="field-label">Template reference<input className="form-input" value={templateId} onChange={(event) => setTemplateId(event.target.value.trim())}/></label><label className="field-label">Template name<input className="form-input" value={name} onChange={(event) => setName(event.target.value)}/></label><label className="field-label">Description<input className="form-input" value={description} onChange={(event) => setDescription(event.target.value)}/></label><fieldset disabled={busy || !termId}><legend>Course offerings</legend>{offerings.map((offering) => <label key={offering._id}><input type="checkbox" checked={chosen.includes(offering._id)} onChange={(event) => setChosen((current) => event.target.checked ? [...current, offering._id] : current.filter((id) => id !== offering._id))}/>{offering.course?.code} {offering.course?.name}</label>)}{termId && !offerings.length && <p>No offerings available for this term.</p>}</fieldset><div className="heading-actions"><button className="btn-primary" disabled={busy || !termId || !name.trim() || !chosen.length} onClick={() => createOrUpdate(false)}>Create template</button><button className="subtle-button" disabled={busy || !templateId || !name.trim() || !chosen.length} onClick={() => createOrUpdate(true)}>Update template</button></div></>}
      <h3>{staff ? 'Student assignment and schedule' : 'Your schedule'}</h3><label className="field-label">Student ID<input className="form-input" value={studentId} disabled={busy} readOnly={!staff} onChange={(event) => { setStudentId(event.target.value); setView(null); }}/></label><div className="heading-actions">{staff && <><button className="subtle-button" disabled={busy || !studentId || !termId || !templateId} onClick={() => assign(false)}>Assign schedule</button><button className="subtle-button" disabled={busy || !studentId || !termId || !templateId} onClick={() => assign(true)}>Reassign schedule</button></>}<button className="btn-primary" disabled={busy || !studentId || !termId} onClick={loadSchedule}>{busy ? 'Working…' : 'View schedule details'}</button></div>
      {view && <><h3>Weekly schedule</h3><Slots slots={view.weekly.schedule}/><h3>Registered courses · {view.registered.creditHoursKnown ? `${view.registered.totalCreditHours} credit hours` : 'credit hours not fully provided'}</h3>{view.registered.registeredCourses.map((item) => <p key={item.courseCode}><button className="text-button" disabled={busy} onClick={() => loadCourse(item.courseCode)}>{item.courseCode} · {item.courseName}</button> · {item.creditHours == null ? 'credit hours not provided' : `${item.creditHours} credit hours`}</p>)}{course && <><h3>{course.course.code} · {course.course.name}</h3><Slots slots={course.offering.scheduleSlots}/></>}<h3>Eligible destination groups</h3>{view.destinations.eligibleDestinationGroups.length ? view.destinations.eligibleDestinationGroups.map((group) => <p key={group.templateId}><b>{group.name}</b> · {group.description} · {group.courseCodes.join(', ')}</p>) : <p>No eligible groups available.</p>}</>}
    </div>
  </section>;
}
