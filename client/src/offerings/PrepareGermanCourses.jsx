import React, { useState } from 'react';
import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import { prepareGermanOfferings } from './api.js';

export default function PrepareGermanCourses({ terms, termId, onClose, onPrepared }) {
  const [term, setTerm] = useState(termId === 'All' ? '' : termId), [capacity, setCapacity] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const submit = async event => {
    event.preventDefault(); setBusy(true); setError('');
    try { const result = await prepareGermanOfferings({ termId: term, capacity: Number(capacity) }); onPrepared(result.message); onClose(); }
    catch (failure) { setError(`${failure.message} ${failure.hint || ''}`); }
    finally { setBusy(false); }
  };
  return <WorkspacePage title="Prepare German courses" label="Course offerings" onBack={() => !busy && onClose()}><form className="page-form" onSubmit={submit}>
    <h2>Prepare German courses</h2><p>German courses are available every term. Missing offerings are created as drafts; existing offerings are not changed.</p>
    <div className="course-form-grid"><label>Academic term<select aria-label="Academic term" required value={term} onChange={event => setTerm(event.target.value)}><option value="">Choose term</option>{terms.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>
    <label>Capacity per new offering<input aria-label="Capacity per new offering" type="number" required min="1" step="1" value={capacity} onChange={event => setCapacity(event.target.value)}/></label></div>
    <p>Add the actual lecture, tutorial and lab slots before publishing the drafts.</p>
    {error && <p role="alert" className="api-error">{error}</p>}
    <div className="modal-buttons"><button className="subtle-button" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Preparing...' : 'Prepare drafts'}</button></div>
  </form></WorkspacePage>;
}
