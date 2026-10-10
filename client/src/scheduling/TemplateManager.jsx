import React, { useEffect, useState } from 'react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';
const empty = () => ({ name: '', description: '', major: 'CS', semester: 1, groupNumber: '', published: false, offerings: [] });
export default function TemplateManager({ termId, onAssigned }) {
  const [templates, setTemplates] = useState([]), [options, setOptions] = useState([]), [form, setForm] = useState(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [attempt, setAttempt] = useState(0);
  const [studentId, setStudentId] = useState(''), [templateId, setTemplateId] = useState(''), [reassign, setReassign] = useState(false);
  useEffect(() => {
    let current = true; const controller = new AbortController(); setLoading(true); setError('');
    Promise.all([request(`/scheduling/templates?termId=${termId}`, { signal: controller.signal }), request(`/scheduling/options?termId=${termId}`, { signal: controller.signal })])
      .then(([t,o]) => { if (current) { setTemplates(t); setOptions(o); } })
      .catch(e => { if (current && e.name !== 'AbortError') setError(`${e.message} ${e.hint || ''}`); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [termId, attempt]);
  const act = async (work, message) => {
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(message); setAttempt(v => v + 1); } catch(e) { setError(`${e.message} ${e.hint || ''}`); } finally { setBusy(false); }
  };
  const save = e => { e.preventDefault(); act(async () => {
    await request(`/scheduling/templates${form._id ? `/${form._id}` : ''}`, { method: form._id ? 'PUT' : 'POST', body: { ...form, academicTerm: termId } }); setForm(null);
  }, 'Template saved.'); };
  const change = (field, value) => setForm(f => ({ ...f, [field]: value }));
  const selectSlots = (offering, type, group) => setForm(f => {
    const prior = f.offerings.find(e => String(e.courseOffering) === offering._id)?.slotIds || [];
    const other = prior.filter(id => offering.scheduleSlots.find(s => s._id === id)?.type !== type);
    const ids = [...other, ...offering.scheduleSlots.filter(s => s.type === type && (s.group || 'All') === group).map(s => s._id)];
    const entries = f.offerings.filter(e => String(e.courseOffering) !== offering._id);
    if (ids.length) entries.push({ courseOffering: offering._id, slotIds: ids });
    return { ...f, offerings: entries };
  });
  const preview = form?.offerings.flatMap(entry => {
    const o = options.find(v => v._id === String(entry.courseOffering));
    return o ? o.scheduleSlots.filter(s => entry.slotIds.includes(s._id)).map(s => ({ ...s, slotId: s._id, courseCode: o.course?.code, courseName: o.course?.name })) : [];
  }) || [];
  return <section className="schedule-manager print-hide">
    {error && <p role="alert" className="api-error">{error} <button className="text-button" onClick={() => setAttempt(v => v + 1)}>Reload groups</button></p>}
    {notice && <p role="status">{notice}</p>}
    {loading ? <p role="status">Loading groups and offerings…</p> : <>
      <div className="section-heading"><h3>Standard groups</h3><button className="btn-primary" disabled={busy} onClick={() => setForm(empty())}>Create group</button></div>
      <div className="directory-panel student-table-wrap"><table className="student-table"><thead><tr><th>Group</th><th>Major / semester</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{templates.map(t => <tr key={t._id}><td>{t.groupNumber || 'Needs review'} · {t.name}</td><td>{t.major || '—'} / {t.semester || '—'}</td><td>{t.published ? 'Published' : 'Draft'}</td>
          <td><button className="text-button" disabled={busy} onClick={() => setForm({ ...empty(), ...t, revision: t.revision || 0 })}>Edit</button></td></tr>)}</tbody></table>
        {!templates.length && <p className="empty-state">No groups yet. Create a group using the published course offerings.</p>}</div>
      <form className="directory-panel schedule-controls" onSubmit={e => { e.preventDefault(); act(async () => {
        await request('/scheduling/assign', { method: reassign ? 'PUT' : 'POST', body: { studentId: studentId.trim(), templateId, academicTermId: termId } }); onAssigned(studentId.trim());
      }, reassign ? 'Student reassigned.' : 'Student assigned.'); }}>
        <label>Student ID<input required value={studentId} onChange={e => setStudentId(e.target.value)} placeholder="64-12345"/></label>
        <label>Published group<select required value={templateId} onChange={e => setTemplateId(e.target.value)}><option value="">Select group</option>{templates.filter(t => t.published).map(t => <option key={t._id} value={t._id}>{t.major} / {t.semester} · {t.groupNumber} · {t.name}</option>)}</select></label>
        <label><input type="checkbox" checked={reassign} onChange={e => setReassign(e.target.checked)}/>Replace existing assignment</label><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : reassign ? 'Reassign student' : 'Assign student'}</button>
      </form>
    </>}
    {form && <form className="directory-panel schedule-editor" onSubmit={save}><h3>{form._id ? 'Edit group' : 'Create group'}</h3><p>Choose one group for each required component. All meetings of that group are selected together. Assigned templates are protected from editing.</p>
      <fieldset disabled={busy}><div className="schedule-controls">
        <label>Name<input required maxLength={100} value={form.name} onChange={e => change('name', e.target.value)}/></label>
        <label>Group number<input required maxLength={30} value={form.groupNumber} onChange={e => change('groupNumber', e.target.value)}/></label>
        <label>Major<select value={form.major} onChange={e => change('major', e.target.value)}><option>CS</option><option>DMET</option></select></label>
        <label>Semester<input type="number" min="1" max="12" required value={form.semester} onChange={e => change('semester', Number(e.target.value))}/></label>
        <label>Description<input value={form.description} onChange={e => change('description', e.target.value)}/></label>
        <label><input type="checkbox" checked={form.published} onChange={e => change('published', e.target.checked)}/>Publish for assignment</label>
      </div>
      {!options.length && <p>No open offerings exist. Ask the administrator to publish offerings and configure their slot times.</p>}
      {options.filter(o => o.course).map(o => <fieldset className="schedule-offering" key={o._id}><legend>{o.course.code} · {o.course.name} ({o.course.creditHours} credits)</legend>
        <div className="schedule-controls">{[...new Set(o.scheduleSlots.map(s => s.type))].map(type => {
          const ids = form.offerings.find(e => String(e.courseOffering) === o._id)?.slotIds || [];
          const selected = o.scheduleSlots.find(s => s.type === type && ids.includes(s._id));
          return <label key={type}>{type}<select aria-label={`${o.course.code} ${type} group`} value={selected ? selected.group || 'All' : ''} onChange={e => selectSlots(o, type, e.target.value)}><option value="">Not selected</option>
            {[...new Set(o.scheduleSlots.filter(s => s.type === type).map(s => s.group || 'All'))].map(group => <option key={group} value={group}>Group {group} · {o.scheduleSlots.filter(s => s.type === type && (s.group || 'All') === group).map(s => `${s.day} ${s.startTime || '?'}–${s.endTime || '?'} ${s.location}`).join(', ')}</option>)}
          </select></label>;
        })}</div></fieldset>)}
      <h4>Preview</h4><WeeklyCalendar slots={preview}/><div className="heading-actions"><button className="btn-primary" disabled={!form.offerings.length}>{busy ? 'Saving…' : 'Save template'}</button><button type="button" className="subtle-button" onClick={() => setForm(null)}>Cancel</button></div></fieldset>
    </form>}
  </section>;
}
