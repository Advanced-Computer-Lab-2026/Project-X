import React, { useEffect, useRef, useState } from 'react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';
import ScheduleTemplateDetails from './ScheduleTemplateDetails.jsx';

const COMPONENT_ORDER = ['Lecture', 'Tutorial', 'Lab'];
const SEMESTERS = Array.from({ length: 10 }, (_, index) => index + 1);

const emptyForm = (major = '') => ({ name: '', description: '', major, semester: 1, groupNumber: '', published: false, offerings: [] });
const failureText = (error) => `${error.message} ${error.hint || ''}`.trim();
const groupOf = (slot) => slot.group || 'All';
const componentTypes = (offering) => {
  const hours = offering.course?.contactHours || {};
  return COMPONENT_ORDER.filter((type) => {
    const key = type.toLowerCase();
    return Number(hours[key]) > 0 || offering.scheduleSlots.some((slot) => slot.type === type);
  });
};
const slotLabel = (slot) => `${slot.day} ${slot.startTime || '?'}–${slot.endTime || '?'} · ${slot.location}`;
const contactHoursLabel = (hours) => hours
  ? `L ${hours.lecture ?? '—'} · T ${hours.tutorial ?? '—'} · Lab ${hours.lab ?? '—'} · ${hours.total ?? '—'} total hrs/week`
  : 'Contact hours not loaded';
const sectionGroupsForType = (offering, type) => [...new Set(offering.scheduleSlots.filter((slot) => slot.type === type).map(groupOf))]
  .sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
const selectedSlotsFor = (offering, entry, type) => offering.scheduleSlots
  .filter((slot) => slot.type === type && (entry?.slotIds || []).includes(slot._id));
const selectedGroupFor = (offering, entry, type) => {
  const groups = [...new Set(selectedSlotsFor(offering, entry, type).map(groupOf))];
  return groups.length === 1 ? groups[0] : '';
};
const slotIdsForGroup = (offering, type, group) => offering.scheduleSlots
  .filter((slot) => slot.type === type && groupOf(slot) === group)
  .map((slot) => slot._id);
const componentIssues = (offering, entry) => componentTypes(offering).flatMap((type) => {
  const selected = selectedSlotsFor(offering, entry, type);
  const groups = new Set(selected.map(groupOf));
  if (!selected.length) return [type];
  if (groups.size > 1) return [`${type} must use one section group`];
  return [];
});
const isEligible = (offering, major, semester) =>
  offering.eligibleCohorts?.length
    ? offering.eligibleCohorts.some((cohort) => cohort.major === major && cohort.semester === semester)
    : (!offering.eligibleMajors?.length || offering.eligibleMajors.includes(major)) &&
      (!offering.eligibleSemesters?.length || offering.eligibleSemesters.includes(semester));

export function ReassignmentConsent({ student, checked, onChange }) {
  if (!student?.assignment) return null;
  return <label className="schedule-check schedule-field-wide"><input type="checkbox" checked={checked} onChange={onChange}/>This student already has a schedule in this term; replace it with the selected schedule</label>;
}

export default function TemplateManager({ termId, onAssigned }) {
  const [templates, setTemplates] = useState([]), [options, setOptions] = useState([]), [majors, setMajors] = useState([]), [form, setForm] = useState(null);
  const [curriculumCourses, setCurriculumCourses] = useState([]), [curriculumLoading, setCurriculumLoading] = useState(false), [curriculumError, setCurriculumError] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [attempt, setAttempt] = useState(0);
  const [studentId, setStudentId] = useState(''), [templateId, setTemplateId] = useState(''), [reassign, setReassign] = useState(false);
  const [studentQuery, setStudentQuery] = useState(''), [studentMatches, setStudentMatches] = useState([]), [studentLoading, setStudentLoading] = useState(false), [studentError, setStudentError] = useState('');
  const [assignmentFeedback, setAssignmentFeedback] = useState(null);
  const [viewId, setViewId] = useState('');
  const rowRefs = useRef(new Map());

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
    if (!form?.major) { setCurriculumCourses([]); setCurriculumError(''); return undefined; }
    let current = true; const controller = new AbortController(); setCurriculumLoading(true); setCurriculumError('');
    const params = new URLSearchParams({ termId, major: form.major, semester: String(form.semester) });
    request(`/scheduling/curriculum-courses?${params}`, { signal: controller.signal })
      .then((courses) => { if (current) setCurriculumCourses(courses); })
      .catch((failure) => { if (current && failure.name !== 'AbortError') setCurriculumError(failureText(failure)); })
      .finally(() => { if (current) setCurriculumLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, attempt, form?.major, form?.semester]);

  useEffect(() => {
    setAssignmentFeedback(null); setStudentMatches([]);
    if (!templateId || !studentQuery.trim()) { setStudentError(''); setStudentLoading(false); return undefined; }
    let current = true; const controller = new AbortController(); setStudentLoading(true); setStudentError('');
    const params = new URLSearchParams({ termId, templateId, type: 'Normal' });
    params.set('q', studentQuery.trim());
    request(`/scheduling/students?${params}`, { signal: controller.signal })
      .then((value) => { if (current) { setStudentMatches(value.students || []); setAssignmentFeedback(value.assignmentFeedback || null); } })
      .catch((failure) => { if (current && failure.name !== 'AbortError') setStudentError(failureText(failure)); })
      .finally(() => { if (current) setStudentLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, templateId, studentQuery, attempt]);

  const act = async (work, message) => {
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(message); setAttempt((value) => value + 1); }
    catch (failure) { setError(failureText(failure)); }
    finally { setBusy(false); }
  };

  const openEditor = async (template) => {
    if (busy) return;
    setError(''); setNotice('');
    if (!template) { setViewId(''); setForm(emptyForm(majors[0] || '')); return; }
    setBusy(true);
    try {
      const [fresh, freshOptions] = await Promise.all([
        request(`/scheduling/templates/${template._id}`),
        request(`/scheduling/options?termId=${termId}`),
      ]);
      if (fresh.assignedCount > 0) throw new Error('This schedule has been assigned and is locked. Create a new schedule to replace it.');
      const savedEntries = (fresh.offerings || []).map(entry => ({ courseOffering: String(entry.courseOffering), slotIds: (entry.slotIds || []).map(String) }));
      setOptions(freshOptions);
      setForm({ ...emptyForm(majors[0] || ''), ...fresh, offerings: savedEntries, groupNumber: String(fresh.groupNumber ?? ''), revision: fresh.revision ?? 0 });
      setViewId('');
    } catch (failure) { setError(failureText(failure)); setViewId(''); }
    finally { setBusy(false); }
  };
  const closeEditor = () => { setForm(null); setError(''); };
  const closeView = () => {
    const previousId = viewId;
    setViewId('');
    requestAnimationFrame(() => rowRefs.current.get(previousId)?.focus());
  };

  const offerings = options.filter((offering) => offering.course);
  const entryFor = (offering) => form.offerings.find((entry) => String(entry.courseOffering) === offering._id);
  const eligibleOfferings = offerings.filter((offering) => !form || isEligible(offering, form.major, form.semester));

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
  const toggleCourse = (offering) => setForm((previous) => {
    const entries = previous.offerings.filter((entry) => String(entry.courseOffering) !== offering._id);
    if (entries.length < previous.offerings.length) return { ...previous, offerings: entries };
    return { ...previous, offerings: [...entries, { courseOffering: offering._id, slotIds: [] }] };
  });
  const removeCourse = (offeringId) => setForm((previous) => ({ ...previous, offerings: previous.offerings.filter((entry) => String(entry.courseOffering) !== offeringId) }));
  const selectSlots = (offering, type, group) => setForm((previous) => ({
    ...previous,
    offerings: previous.offerings.map((entry) => {
      if (String(entry.courseOffering) !== offering._id) return entry;
      const otherTypeIds = (entry.slotIds || []).filter((id) => !offering.scheduleSlots.some((slot) => slot.type === type && slot._id === id));
      return { ...entry, slotIds: [...otherTypeIds, ...slotIdsForGroup(offering, type, group)] };
    }),
  }));

  const save = (event) => {
    event.preventDefault();
    act(async () => {
      await request(`/scheduling/templates${form._id ? `/${form._id}` : ''}`, { method: form._id ? 'PUT' : 'POST', body: { ...form, academicTerm: termId } });
      setForm(null);
    }, 'Schedule saved.');
  };
  const prepareOfferings = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request('/scheduling/prepare-offerings', { method: 'POST', body: { termId, major: form.major, semester: form.semester } });
      setNotice(result.createdCount
        ? `Prepared ${result.createdCount} draft course offering${result.createdCount === 1 ? '' : 's'} for ${result.major} semester ${result.semester}. Add verified capacity and actual timetable slots in Offerings before opening them.`
        : `All curriculum course offerings for ${result.major} semester ${result.semester} already exist in this term; existing records were kept.`);
      setAttempt((value) => value + 1);
    } catch (failure) { setError(failureText(failure)); }
    finally { setBusy(false); }
  };
  const assign = (event) => {
    event.preventDefault();
    if (busy || studentLoading || !selectedStudent) return;
    const replacing = Boolean(selectedStudent.assignment);
    if (replacing && !reassign) { setError('This student already has a schedule in this term. Select the replacement checkbox to reassign it.'); return; }
    act(async () => {
      await request('/scheduling/assign', { method: replacing ? 'PUT' : 'POST', body: { studentId: selectedStudent.studentId, templateId, academicTermId: termId } });
      setReassign(false);
      onAssigned(studentId.trim());
    }, replacing ? 'Student reassigned to the schedule.' : 'Schedule assigned to the student.');
  };

  if (loading) return <section className="schedule-manager print-hide"><p role="status" className="schedule-help">Loading schedules and offerings…</p></section>;
  if (viewId) return <ScheduleTemplateDetails key={viewId} templateId={viewId} onBack={closeView} onEdit={openEditor}/>;

  if (form) {
    const eligible = offerings.filter((offering) => isEligible(offering, form.major, form.semester));
    const included = eligible.filter((offering) => entryFor(offering));
    const incomplete = included.filter((offering) => componentIssues(offering, entryFor(offering)).length > 0);
    // Courses saved on this group whose offering is no longer open for the term.
    const closed = form.offerings.filter((entry) => !offerings.some((offering) => offering._id === String(entry.courseOffering)));
    const creditHoursKnown = included.every((offering) => Number.isFinite(Number(offering.course.creditHours)) && Number(offering.course.creditHours) > 0);
    const creditHours = creditHoursKnown ? included.reduce((sum, offering) => sum + Number(offering.course.creditHours), 0) : null;
    const officialCodes = new Set(curriculumCourses.map((course) => course.code));
    const missingOfficial = curriculumCourses
      .filter((course) => !included.some((offering) => offering.course.code === course.code))
      .map((course) => course.code);
    const preview = included.flatMap((offering) => offering.scheduleSlots
      .filter((slot) => entryFor(offering).slotIds.includes(slot._id))
      .map((slot) => ({ ...slot, slotId: slot._id, courseCode: offering.course.code, courseName: offering.course.name })));
    const blocker = !form.name.trim() ? 'Enter a schedule name.'
      : !form.major ? 'Choose a major.'
      : !form.groupNumber.trim() ? 'Enter a group number.'
      : closed.length ? 'Remove the courses that are no longer open.'
      : missingOfficial.length ? `Include all official semester ${form.semester} courses: ${missingOfficial.join(', ')}.`
      : incomplete.length ? `Finish choosing sections for ${incomplete.map((offering) => offering.course.code).join(', ')}.`
      : !included.length ? 'Include at least one course.'
      : '';

    return <section className="schedule-manager print-hide">
      <form className="directory-panel schedule-panel" onSubmit={save}>
        <div className="schedule-panel-head">
          <div><h3>{form._id ? 'Edit schedule' : 'Create schedule'}</h3><p className="schedule-help">Enter the student group label, then choose the lecture, tutorial and lab sections for each course.</p></div>
          <button type="button" className="subtle-button" disabled={busy} onClick={closeEditor}>Back to schedules</button>
        </div>
        <fieldset disabled={busy}>
          <div className="schedule-step">
            <div className="schedule-step-title"><span className="schedule-step-index">01</span><h4>Schedule details</h4></div>
            <div className="schedule-fields">
              <label>Schedule name<input required maxLength={100} value={form.name} onChange={(e) => change('name', e.target.value)} placeholder="e.g. CS Semester 3 · Group 1"/></label>
              <label>Student group<input required maxLength={30} value={form.groupNumber} onChange={(e) => change('groupNumber', e.target.value)} placeholder="e.g. 3"/></label>
              <label>Major<select value={form.major} onChange={(e) => change('major', e.target.value)}><option value="">Select major</option>{majors.map((major) => <option key={major} value={major}>{major}</option>)}</select></label>
              <label>Semester<select value={form.semester} onChange={(e) => change('semester', Number(e.target.value))}>{SEMESTERS.map((semester) => <option key={semester} value={semester}>{semester}</option>)}</select></label>
              <label className="schedule-field-wide">Description (optional)<input value={form.description || ''} onChange={(e) => change('description', e.target.value)}/></label>
              <label className="schedule-check schedule-field-wide"><input type="checkbox" checked={form.published} onChange={(e) => change('published', e.target.checked)}/>Publish this schedule so it can be assigned to students</label>
            </div>
            {!eligibleOfferings.length
              ? <p className="schedule-help" role="status">This term has no open {form.major || 'major'} semester {form.semester} offerings yet; prepare the workbook courses below, then add real timetable sections before saving.</p>
              : null}
          </div>

          <div className="schedule-step">
            <div className="schedule-step-title"><span className="schedule-step-index">02</span><h4>Shared courses and selected sections</h4><span className="member-count">{included.length} INCLUDED · {creditHoursKnown ? `${creditHours} CREDIT HOURS` : 'CREDIT HOURS UNAVAILABLE'}</span></div>
            <p className="schedule-help">Groups with the same major and semester share the same course list. The student group label is independent from the lecture, tutorial and lab section labels you choose below.</p>
            {closed.length > 0 && <p className="schedule-alert" role="alert">{closed.length} saved course{closed.length > 1 ? 's are' : ' is'} no longer open in this term. {closed.map((entry) => <button type="button" className="text-button" key={String(entry.courseOffering)} onClick={() => removeCourse(String(entry.courseOffering))}>Remove</button>)}</p>}
            {!offerings.length && <div className="empty-state"><b>This term has no open course offerings.</b><span>Use Prepare course offerings below to create Drafts from the imported workbook courses. Then set verified capacities, enter actual timetable slots in Offerings, and mark complete offerings Open.</span></div>}
            {offerings.length > 0 && !eligible.length && <div className="empty-state"><b>This term has no open offerings for {form.major} semester {form.semester}.</b><span>Use Prepare course offerings below to create Drafts from this semester’s catalog rows, then add their actual timetable slots in Offerings and mark them Open. No days, times or rooms are generated from the workbook.</span></div>}
            {curriculumCourses.length > 0 && <div className="workflow-card">
              <div className="schedule-panel-head"><div><h4>Official curriculum for {form.major} · semester {form.semester}</h4><p className="schedule-help">Course codes, placement and weekly contact hours come from the imported workbook. This creates Draft offerings only; it does not invent days, times, rooms or capacity.</p></div>
                <button type="button" className="subtle-button" disabled={busy || curriculumLoading} onClick={prepareOfferings}>Prepare course offerings</button></div>
              <div className="student-table-wrap"><table className="student-table"><thead><tr><th>COURSE</th><th>WEEKLY CONTACT HOURS</th><th>TERM OFFERING</th></tr></thead><tbody>{curriculumCourses.map((course) => <tr key={course._id}><td><b>{course.code}</b><small className="blocker-label">{course.name}</small></td><td>{contactHoursLabel(course.contactHours)}</td><td>{course.offering ? `${course.offering.status} · ${course.offering.scheduleSlots?.length || 0} slots` : 'Not prepared'}</td></tr>)}</tbody></table></div>
              {curriculumCourses.some((course) => (course.curriculumFlags || []).length) && <p className="schedule-help">Some workbook rows have notes. Review the course notes before defining slots.</p>}
            </div>}
            {curriculumLoading && <p className="schedule-help" role="status">Loading official curriculum entries…</p>}
            {curriculumError && <p className="schedule-alert" role="alert">{curriculumError}</p>}
            {!curriculumLoading && !curriculumError && form.semester === 8 && !curriculumCourses.length && <div className="empty-state"><b>The workbook has no coded course rows for semester 8.</b><span>It identifies this semester for bachelor projects, but provides no project course code or contact-hour breakdown to create an offering from.</span></div>}
            {!curriculumLoading && !curriculumError && form.semester !== 8 && !curriculumCourses.length && <div className="empty-state"><b>No imported workbook courses found for {form.major} semester {form.semester}.</b><span>Import the official curriculum into the course catalog first. This page will then show its course codes and contact hours here.</span></div>}
            {(form.semester === 9 || form.semester === 10) && <p className="schedule-help">The workbook lists elective placeholders for this semester but gives no official course codes or titles, so placeholders are not included as schedulable courses.</p>}
            {eligible.map((offering) => {
              const types = componentTypes(offering), entry = entryFor(offering);
              const missing = entry ? componentIssues(offering, entry) : [];
              const state = !entry ? 'Not included' : missing.length ? `Choose ${missing.join(', ')}` : 'Included';
              const official = officialCodes.has(offering.course.code);
              return <div className={`schedule-offering ${entry && !missing.length ? 'is-included' : ''}`} key={offering._id}>
                <div className="schedule-offering-head">
                  <div><b>{offering.course.code}</b> · {offering.course.name}<small>{offering.course.creditHours ? ` · ${offering.course.creditHours} credit hours` : offering.course.contactHours?.total != null ? ` · ${offering.course.contactHours.total} weekly contact hours (credit hours not provided)` : ' · credit hours unavailable'}{official ? ' · official semester course' : ''}</small></div>
                  <span className={`workflow-label ${state === 'Included' ? 'green' : entry ? '' : 'gray'}`}><i/>{state}</span>
                </div>
                {!types.length ? <p className="schedule-help">This offering has no timetable slots yet, so it cannot be added.</p> : entry ? <>
                  <div className="schedule-fields">{types.map((type) => {
                    const groups = sectionGroupsForType(offering, type);
                    const selectedGroup = selectedGroupFor(offering, entry, type);
                    const selectedSlots = selectedSlotsFor(offering, entry, type);
                    return <label key={type}>{type}<select value={selectedGroup} onChange={(event) => selectSlots(offering, type, event.target.value)}>
                      <option value="">Select section</option>
                      {groups.map((group) => {
                        const slots = offering.scheduleSlots.filter((slot) => slot.type === type && groupOf(slot) === group);
                        return <option key={group} value={group}>{group === 'All' ? 'All students' : `Group ${group}`} · {slots.length} slot{slots.length === 1 ? '' : 's'}</option>;
                      })}
                    </select><small className="schedule-help">{selectedSlots.map(slotLabel).join('; ') || 'No section selected'}</small></label>;
                  })}</div>
                  {missing.length > 0 && <p className="schedule-alert">Choose a complete section for: {missing.join(', ')}.</p>}
                  <button type="button" className="text-button" onClick={() => removeCourse(offering._id)}>Remove course</button>
                </> : <button type="button" className="subtle-button" disabled={!types.length} onClick={() => toggleCourse(offering)}>Add course to schedule</button>}
              </div>;
            })}
          </div>

          <div className="schedule-step">
            <div className="schedule-step-title"><span className="schedule-step-index">03</span><h4>Weekly preview</h4></div>
            {preview.length ? <WeeklyCalendar slots={preview}/> : <p className="schedule-help">Add courses to preview the weekly schedule and days off.</p>}
          </div>

          {error && <p className="schedule-alert" role="alert">{error}</p>}
          <div className="schedule-actions">
            <button className="btn-primary" disabled={Boolean(blocker)}>{busy ? 'Saving…' : 'Save schedule'}</button>
            <button type="button" className="subtle-button" onClick={closeEditor}>Cancel</button>
            {blocker && <span className="schedule-help">{blocker}</span>}
          </div>
        </fieldset>
      </form>
    </section>;
  }

  const published = templates.filter((template) => template.published);
  const selectedTemplate = templates.find((template) => template._id === templateId);
  const selectedStudent = studentMatches.find((student) => student.studentId === studentId.trim());
  return <section className="schedule-manager print-hide">
    {error && <p className="schedule-alert" role="alert">{error} <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Reload schedules</button></p>}
    {notice && <p className="schedule-notice" role="status">{notice}</p>}

    <div className="directory-panel schedule-panel">
      <div className="schedule-panel-head">
        <div><h3>Standard schedules</h3><p className="schedule-help">{offerings.length ? `${offerings.length} open course offering${offerings.length > 1 ? 's' : ''} available in this term.` : 'This term has no open course offerings yet, so a new schedule cannot include any course. Add and open offerings in the Offerings tab, or choose another term.'}</p></div>
        <button className="btn-primary" disabled={busy} onClick={() => openEditor(null)}>Create schedule</button>
      </div>
      {templates.length > 0 ? <div className="student-table-wrap schedule-list"><table className="student-table">
        <thead><tr><th>STUDENT GROUP</th><th>SCHEDULE NAME</th><th>MAJOR</th><th>SEMESTER</th><th>COURSES</th><th>STATUS</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{templates.map((template) => {
          const locked = (template.assignedCount || 0) > 0;
          return <tr key={template._id} className="schedule-row" tabIndex={0} aria-label={`View schedule ${template.name}`}
            ref={element => { if (element) rowRefs.current.set(template._id, element); else rowRefs.current.delete(template._id); }}
            onClick={() => setViewId(template._id)}
            onKeyDown={event => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); setViewId(template._id); } }}>
            <td>{template.groupNumber || 'Not set'}</td>
            <td>{template.name}</td>
            <td>{template.major || '—'}</td>
            <td>{template.semester ?? '—'}</td>
            <td>{template.offerings?.length || 0}</td>
            <td><span className={`workflow-label ${template.published && template.assignable ? 'green' : template.published ? 'gold' : 'gray'}`}><i/>{template.published ? template.assignable ? 'Published' : 'Incomplete' : 'Draft'}</span>{locked && <small className="blocker-label">{template.assignedCount} assigned · locked</small>}{template.published && !template.assignable && <small className="blocker-label">{template.validationIssues?.[0] || 'Complete the required course sections before assigning.'}</small>}</td>
            <td>{locked ? <span className="table-muted">Create a new schedule to replace an assigned schedule.</span> : <button className="text-button" disabled={busy} onClick={event => { event.stopPropagation(); openEditor(template); }}>Edit schedule</button>}</td>
          </tr>;
        })}</tbody>
      </table></div> : <div className="empty-state"><b>No schedules in this term yet.</b><span>Create a schedule from the open course offerings.</span></div>}
    </div>

    <form className="directory-panel schedule-panel" onSubmit={assign}>
      <div className="schedule-panel-head"><div><h3>Assign a schedule to a student</h3><p className="schedule-help">The student's processed schedule is created from the published schedule. The student's major and semester must match the schedule.</p></div></div>
      {published.length ? <fieldset disabled={busy}>
        <div className="schedule-fields">
          <label>Published schedule<select required value={templateId} onChange={(e) => { setTemplateId(e.target.value); setStudentId(''); setStudentQuery(''); setReassign(false); }}><option value="">Select schedule</option>{published.map((template) => <option key={template._id} value={template._id} disabled={!template.assignable}>{template.major} / {template.semester} · Group {template.groupNumber} · {template.name}{template.assignable ? '' : ' · Incomplete'}</option>)}</select></label>
          <label>Find student by ID<input required value={studentQuery} onChange={(e) => { setStudentQuery(e.target.value); setStudentId(e.target.value); setReassign(false); }} placeholder={selectedTemplate ? `Search ID · ${selectedTemplate.major} semester ${selectedTemplate.semester}` : 'Select a schedule first'} disabled={!templateId}/></label>
          {!studentLoading && <ReassignmentConsent student={selectedStudent} checked={reassign} onChange={e => setReassign(e.target.checked)}/>}
        </div>
        {selectedTemplate && !selectedTemplate.assignable && <p className="schedule-alert" role="alert">This schedule cannot be assigned yet: {selectedTemplate.validationIssues?.join('; ') || 'Complete its course sections.'}</p>}
        {templateId && <div className="schedule-student-results">
          {studentLoading && <p className="schedule-help" role="status">Loading eligible students…</p>}
          {studentError && <p className="schedule-alert" role="alert">{studentError}</p>}
          {!studentLoading && !studentError && studentQuery.trim() && studentMatches.length === 0 && <p className="schedule-help" role="status">{assignmentFeedback ? `${assignmentFeedback.message} ${assignmentFeedback.hint}` : 'No eligible normal student ID matches this search.'}</p>}
          {!studentLoading && !studentError && studentMatches.map((student) => <button type="button" className={`schedule-student-option ${student.studentId === studentId ? 'selected' : ''}`} key={student.id} onClick={() => { setStudentId(student.studentId); setStudentQuery(student.studentId); setReassign(false); }}>
            <span><b>{student.fullName}</b><small>{student.studentId} · {student.major} semester {student.semester}</small></span>
            <span className={student.assignment ? 'workflow-label gold' : 'workflow-label gray'}><i/>{student.assignment ? `Schedule assigned · Group ${student.assignment.groupNumber || '—'}` : 'Unassigned'}</span>
          </button>)}
        </div>}
        {selectedStudent && <p className="schedule-help">Selected {selectedStudent.fullName}. {selectedStudent.assignment ? 'Use Reassign schedule to replace their current schedule.' : 'Use Assign schedule to create their processed schedule.'}</p>}
        <div className="schedule-actions"><button className="btn-primary" disabled={busy || studentLoading || !selectedStudent || (Boolean(selectedStudent.assignment) && !reassign)}>{busy ? 'Saving…' : selectedStudent?.assignment ? 'Reassign schedule' : 'Assign schedule'}</button></div>
      </fieldset> : <p className="schedule-help">Publish a schedule first. Only published schedules can be assigned to students.</p>}
    </form>
  </section>;
}
