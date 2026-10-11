import React, { useEffect, useState } from 'react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';

const COMPONENT_ORDER = ['Lecture', 'Tutorial', 'Lab'];
const SEMESTERS = Array.from({ length: 12 }, (_, index) => index + 1);

const emptyForm = (major = '') => ({ name: '', description: '', major, semester: 1, groupNumber: '', published: false, offerings: [] });
const failureText = (error) => `${error.message} ${error.hint || ''}`.trim();
const groupOf = (slot) => slot.group || 'All';
const componentTypes = (offering) => COMPONENT_ORDER.filter((type) => offering.scheduleSlots.some((slot) => slot.type === type));
const meetingLabel = (slot) => `${slot.day} ${slot.startTime || '?'}–${slot.endTime || '?'} · ${slot.location}`;
const isEligible = (offering, major, semester) =>
  (!offering.eligibleMajors?.length || offering.eligibleMajors.includes(major)) &&
  (!offering.eligibleSemesters?.length || offering.eligibleSemesters.includes(semester));

export default function TemplateManager({ termId, onAssigned }) {
  const [templates, setTemplates] = useState([]), [options, setOptions] = useState([]), [majors, setMajors] = useState([]), [form, setForm] = useState(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [attempt, setAttempt] = useState(0);
  const [studentId, setStudentId] = useState(''), [templateId, setTemplateId] = useState(''), [reassign, setReassign] = useState(false);
  const [studentQuery, setStudentQuery] = useState(''), [studentMatches, setStudentMatches] = useState([]), [studentLoading, setStudentLoading] = useState(false), [studentError, setStudentError] = useState('');

  useEffect(() => {
    let current = true; const controller = new AbortController(); setLoading(true); setError('');
    Promise.all([
      request(`/scheduling/templates?termId=${termId}`, { signal: controller.signal }),
      request(`/scheduling/options?termId=${termId}`, { signal: controller.signal }),
      request('/scheduling/majors', { signal: controller.signal }),
    ])
      .then(([loadedTemplates, loadedOptions, loadedMajors]) => { if (current) { setTemplates(loadedTemplates); setOptions(loadedOptions); setMajors(loadedMajors); } })
      .catch((failure) => { if (current && failure.name !== 'AbortError') setError(failureText(failure)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, attempt]);

  useEffect(() => {
    if (!templateId || !studentQuery.trim()) { setStudentMatches([]); setStudentError(''); setStudentLoading(false); return undefined; }
    let current = true; const controller = new AbortController(); setStudentLoading(true); setStudentError('');
    const params = new URLSearchParams({ termId, templateId, type: 'Normal' });
    params.set('q', studentQuery.trim());
    request(`/scheduling/students?${params}`, { signal: controller.signal })
      .then((value) => { if (current) setStudentMatches(value.students || []); })
      .catch((failure) => { if (current && failure.name !== 'AbortError') setStudentError(failureText(failure)); })
      .finally(() => { if (current) setStudentLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, templateId, studentQuery]);

  const act = async (work, message) => {
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(message); setAttempt((value) => value + 1); }
    catch (failure) { setError(failureText(failure)); }
    finally { setBusy(false); }
  };

  const openEditor = (template) => {
    setError(''); setNotice('');
    setForm(template ? { ...emptyForm(majors[0] || ''), ...template, revision: template.revision || 0 } : emptyForm(majors[0] || ''));
  };
  const closeEditor = () => { setForm(null); setError(''); };

  const offerings = options.filter((offering) => offering.course);
  const entryFor = (offering) => form.offerings.find((entry) => String(entry.courseOffering) === offering._id);
  const selectedGroup = (offering, type) => {
    const ids = entryFor(offering)?.slotIds || [];
    const slot = offering.scheduleSlots.find((candidate) => candidate.type === type && ids.includes(candidate._id));
    return slot ? groupOf(slot) : '';
  };

  // Changing the major or semester drops courses that are no longer eligible, so the server never rejects the save for them.
  const change = (field, value) => setForm((previous) => {
    const next = { ...previous, [field]: value };
    if (field === 'major' || field === 'semester') {
      next.offerings = previous.offerings.filter((entry) => {
        const offering = offerings.find((candidate) => candidate._id === String(entry.courseOffering));
        return !offering || isEligible(offering, next.major, next.semester);
      });
    }
    return next;
  });
  const selectSlots = (offering, type, group) => setForm((previous) => {
    const prior = previous.offerings.find((entry) => String(entry.courseOffering) === offering._id)?.slotIds || [];
    const otherTypes = prior.filter((id) => offering.scheduleSlots.find((slot) => slot._id === id)?.type !== type);
    const ids = [...otherTypes, ...offering.scheduleSlots.filter((slot) => slot.type === type && groupOf(slot) === group).map((slot) => slot._id)];
    const entries = previous.offerings.filter((entry) => String(entry.courseOffering) !== offering._id);
    if (ids.length) entries.push({ courseOffering: offering._id, slotIds: ids });
    return { ...previous, offerings: entries };
  });
  const removeCourse = (offeringId) => setForm((previous) => ({ ...previous, offerings: previous.offerings.filter((entry) => String(entry.courseOffering) !== offeringId) }));

  const save = (event) => {
    event.preventDefault();
    act(async () => {
      await request(`/scheduling/templates${form._id ? `/${form._id}` : ''}`, { method: form._id ? 'PUT' : 'POST', body: { ...form, academicTerm: termId } });
      setForm(null);
    }, 'Group saved.');
  };
  const assign = (event) => {
    event.preventDefault();
    act(async () => {
      await request('/scheduling/assign', { method: reassign ? 'PUT' : 'POST', body: { studentId: studentId.trim(), templateId, academicTermId: termId } });
      onAssigned(studentId.trim());
    }, reassign ? 'Student reassigned.' : 'Student assigned.');
  };

  if (loading) return <section className="schedule-manager print-hide"><p role="status" className="schedule-help">Loading groups and offerings…</p></section>;

  if (form) {
    const eligible = offerings.filter((offering) => isEligible(offering, form.major, form.semester));
    const included = eligible.filter((offering) => entryFor(offering));
    const incomplete = included.filter((offering) => componentTypes(offering).some((type) => !selectedGroup(offering, type)));
    // Courses saved on this group whose offering is no longer open for the term.
    const closed = form.offerings.filter((entry) => !offerings.some((offering) => offering._id === String(entry.courseOffering)));
    const creditHours = included.reduce((sum, offering) => sum + (offering.course.creditHours || 0), 0);
    const preview = included.flatMap((offering) => offering.scheduleSlots
      .filter((slot) => entryFor(offering).slotIds.includes(slot._id))
      .map((slot) => ({ ...slot, slotId: slot._id, courseCode: offering.course.code, courseName: offering.course.name })));
    const blocker = !form.name.trim() ? 'Enter a group name.'
      : !form.major ? 'Choose a major.'
      : !form.groupNumber.trim() ? 'Enter a group number.'
      : closed.length ? 'Remove the courses that are no longer open.'
      : incomplete.length ? `Finish choosing groups for ${incomplete.map((offering) => offering.course.code).join(', ')}.`
      : !included.length ? 'Include at least one course.'
      : '';

    return <section className="schedule-manager print-hide">
      <form className="directory-panel schedule-panel" onSubmit={save}>
        <div className="schedule-panel-head">
          <div><h3>{form._id ? 'Edit group' : 'Create group'}</h3><p className="schedule-help">Describe the group, choose one lecture, tutorial and lab group for each course, then check the weekly preview.</p></div>
          <button type="button" className="subtle-button" disabled={busy} onClick={closeEditor}>Back to groups</button>
        </div>
        <fieldset disabled={busy}>
          <div className="schedule-step">
            <div className="schedule-step-title"><span className="schedule-step-index">01</span><h4>Group details</h4></div>
            <div className="schedule-fields">
              <label>Group name<input required maxLength={100} value={form.name} onChange={(e) => change('name', e.target.value)} placeholder="e.g. CS Semester 3 · Group 1"/></label>
              <label>Group number<input required maxLength={30} value={form.groupNumber} onChange={(e) => change('groupNumber', e.target.value)} placeholder="e.g. 1"/></label>
              <label>Major<select value={form.major} onChange={(e) => change('major', e.target.value)}><option value="">Select major</option>{majors.map((major) => <option key={major} value={major}>{major}</option>)}</select></label>
              <label>Semester<select value={form.semester} onChange={(e) => change('semester', Number(e.target.value))}>{SEMESTERS.map((semester) => <option key={semester} value={semester}>{semester}</option>)}</select></label>
              <label className="schedule-field-wide">Description (optional)<input value={form.description || ''} onChange={(e) => change('description', e.target.value)}/></label>
              <label className="schedule-check schedule-field-wide"><input type="checkbox" checked={form.published} onChange={(e) => change('published', e.target.checked)}/>Publish this group so students can be assigned to it</label>
            </div>
          </div>

          <div className="schedule-step">
            <div className="schedule-step-title"><span className="schedule-step-index">02</span><h4>Courses and groups</h4><span className="member-count">{included.length} INCLUDED · {creditHours} CREDIT HOURS</span></div>
            {closed.length > 0 && <p className="schedule-alert" role="alert">{closed.length} saved course{closed.length > 1 ? 's are' : ' is'} no longer open in this term. {closed.map((entry) => <button type="button" className="text-button" key={String(entry.courseOffering)} onClick={() => removeCourse(String(entry.courseOffering))}>Remove</button>)}</p>}
            {!offerings.length && <div className="empty-state"><b>This term has no open course offerings.</b><span>Open the Offerings tab, add offerings with lecture, tutorial and lab slots for this term and set them to Open, or choose another term.</span></div>}
            {offerings.length > 0 && !eligible.length && <div className="empty-state"><b>No open offerings are eligible for {form.major} semester {form.semester}.</b><span>Change the major or semester above, or ask the administrator to update the offerings' eligible groups.</span></div>}
            {eligible.map((offering) => {
              const types = componentTypes(offering), entry = entryFor(offering);
              const missing = types.filter((type) => !selectedGroup(offering, type));
              const state = !entry ? 'Not included' : missing.length ? `Choose ${missing.join(', ')}` : 'Included';
              return <div className={`schedule-offering ${entry && !missing.length ? 'is-included' : ''}`} key={offering._id}>
                <div className="schedule-offering-head">
                  <div><b>{offering.course.code}</b> · {offering.course.name}<small> · {offering.course.creditHours} credit hours</small></div>
                  <span className={`workflow-label ${state === 'Included' ? 'green' : entry ? '' : 'gray'}`}><i/>{state}</span>
                </div>
                {!types.length ? <p className="schedule-help">This offering has no timetable slots yet, so it cannot be added.</p> : <div className="schedule-fields">
                  {types.map((type) => {
                    const groups = [...new Set(offering.scheduleSlots.filter((slot) => slot.type === type).map(groupOf))];
                    return <label key={type}>{type}
                      <select aria-label={`${offering.course.code} ${type} group`} value={selectedGroup(offering, type)} onChange={(e) => selectSlots(offering, type, e.target.value)}>
                        <option value="">Not selected</option>
                        {groups.map((group) => <option key={group} value={group}>Group {group} · {offering.scheduleSlots.filter((slot) => slot.type === type && groupOf(slot) === group).map(meetingLabel).join(', ')}</option>)}
                      </select>
                    </label>;
                  })}
                </div>}
                {entry && <button type="button" className="text-button" onClick={() => removeCourse(offering._id)}>Remove course</button>}
              </div>;
            })}
          </div>

          <div className="schedule-step">
            <div className="schedule-step-title"><span className="schedule-step-index">03</span><h4>Weekly preview</h4></div>
            {preview.length ? <WeeklyCalendar slots={preview}/> : <p className="schedule-help">Choose course groups above to see the week.</p>}
          </div>

          {error && <p className="schedule-alert" role="alert">{error}</p>}
          <div className="schedule-actions">
            <button className="btn-primary" disabled={Boolean(blocker)}>{busy ? 'Saving…' : 'Save group'}</button>
            <button type="button" className="subtle-button" onClick={closeEditor}>Cancel</button>
            {blocker && <span className="schedule-help">{blocker}</span>}
          </div>
        </fieldset>
      </form>
    </section>;
  }

  const published = templates.filter((template) => template.published);
  const selectedTemplate = templates.find((template) => template._id === templateId);
  const selectedStudent = studentMatches.find((student) => student.studentId === studentId);
  return <section className="schedule-manager print-hide">
    {error && <p className="schedule-alert" role="alert">{error} <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Reload groups</button></p>}
    {notice && <p className="schedule-notice" role="status">{notice}</p>}

    <div className="directory-panel schedule-panel">
      <div className="schedule-panel-head">
        <div><h3>Standard groups</h3><p className="schedule-help">{offerings.length ? `${offerings.length} open course offering${offerings.length > 1 ? 's' : ''} available in this term.` : 'This term has no open course offerings yet, so a new group cannot include any course. Add and open offerings in the Offerings tab, or choose another term.'}</p></div>
        <button className="btn-primary" disabled={busy} onClick={() => openEditor(null)}>Create group</button>
      </div>
      {templates.length > 0 ? <div className="student-table-wrap"><table className="student-table">
        <thead><tr><th>GROUP</th><th>NAME</th><th>MAJOR · SEM.</th><th>COURSES</th><th>STATUS</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{templates.map((template) => {
          const locked = (template.assignedCount || 0) > 0;
          return <tr key={template._id}>
            <td>{template.groupNumber || 'Needs review'}</td>
            <td>{template.name}</td>
            <td>{template.major || '—'} <span className="table-muted">·</span> {template.semester || '—'}</td>
            <td>{template.offerings?.length || 0}</td>
            <td><span className={`workflow-label ${template.published ? 'green' : 'gray'}`}><i/>{template.published ? 'Published' : 'Draft'}</span>{locked && <small className="blocker-label">{template.assignedCount} assigned · locked</small>}</td>
            <td>{locked ? <span className="table-muted">Create a new group to change assigned schedules.</span> : <button className="text-button" disabled={busy} onClick={() => openEditor(template)}>Edit</button>}</td>
          </tr>;
        })}</tbody>
      </table></div> : <div className="empty-state"><b>No groups in this term yet.</b><span>Create a group from the open course offerings.</span></div>}
    </div>

    <form className="directory-panel schedule-panel" onSubmit={assign}>
      <div className="schedule-panel-head"><div><h3>Assign a student to a group</h3><p className="schedule-help">The student's processed schedule is created from the published group. The student's major and semester must match the group.</p></div></div>
      {published.length ? <fieldset disabled={busy}>
        <div className="schedule-fields">
          <label>Published group<select required value={templateId} onChange={(e) => { setTemplateId(e.target.value); setStudentId(''); setStudentQuery(''); }}><option value="">Select group</option>{published.map((template) => <option key={template._id} value={template._id}>{template.major} / {template.semester} · Group {template.groupNumber} · {template.name}</option>)}</select></label>
          <label>Search student ID<input value={studentQuery} onChange={(e) => setStudentQuery(e.target.value)} placeholder={selectedTemplate ? `Student ID for ${selectedTemplate.major} semester ${selectedTemplate.semester}` : 'Select a group first'} disabled={!templateId}/></label>
          <label>Student ID<input required value={studentId} onChange={(e) => setStudentId(e.target.value)} placeholder="64-12345"/></label>
          <label className="schedule-check schedule-field-wide"><input type="checkbox" checked={reassign} onChange={(e) => setReassign(e.target.checked)}/>This student already has a group in this term; move them to the selected group</label>
        </div>
        {templateId && <div className="schedule-student-results">
          {studentLoading && <p className="schedule-help" role="status">Loading eligible students…</p>}
          {studentError && <p className="schedule-alert" role="alert">{studentError}</p>}
          {!studentLoading && !studentError && studentQuery.trim() && studentMatches.length === 0 && <p className="schedule-help">No eligible normal student ID matches this search.</p>}
          {!studentLoading && !studentError && studentMatches.map((student) => <button type="button" className={`schedule-student-option ${student.studentId === studentId ? 'selected' : ''}`} key={student.id} onClick={() => setStudentId(student.studentId)}>
            <span><b>{student.fullName}</b><small>{student.studentId} · {student.major} semester {student.semester}</small></span>
            <span className={student.assignment ? 'workflow-label gold' : 'workflow-label gray'}><i/>{student.assignment ? `Assigned group ${student.assignment.groupNumber || '—'}` : 'Unassigned'}</span>
          </button>)}
        </div>}
        {selectedStudent && <p className="schedule-help">Selected {selectedStudent.fullName}. {selectedStudent.assignment ? 'Use Reassign to move this student.' : 'Use Assign to create their processed schedule.'}</p>}
        <div className="schedule-actions"><button className="btn-primary">{busy ? 'Saving…' : reassign ? 'Reassign student' : 'Assign student'}</button></div>
      </fieldset> : <p className="schedule-help">Publish a group first. Only published groups can receive students.</p>}
    </form>
  </section>;
}
