import React, { useEffect, useState } from 'react';
import { getAcademicTerms } from '../api.js';
import { useAuth } from '../hooks/useAuth.js';
import { ScheduleReader, defaultTermId } from './ProcessedSchedule.jsx';
import './schedule.css';

// Read-only weekly schedule of one student for staff (Advisor, Coordinator, Administrator).
// studentId is the GUC student ID (for example "64-12345"). Advisors may open Advising students only;
// the server enforces this and answers with a clear message otherwise.
export function StudentWeeklySchedule({ studentId }) {
  const { user } = useAuth();
  const [terms, setTerms] = useState([]), [termId, setTermId] = useState('');
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [termAttempt, setTermAttempt] = useState(0), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true; setLoading(true); setError('');
    getAcademicTerms().then(list => { if (current) { setTerms(list); setTermId(previous => previous || defaultTermId(list)); } })
      .catch(e => { if (current) setError(`${e.message} ${e.hint || ''}`.trim()); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [termAttempt]);
  return <section className="schedule-page print-hide" aria-label="Weekly schedule">
    <div className="section-heading"><div><div className="eyebrow">WEEKLY SCHEDULE</div></div>
      <label>Academic term <select aria-label="Academic term" className="filter-select" value={termId} onChange={e => setTermId(e.target.value)} disabled={loading || !terms.length}>
        <option value="">Choose term</option>{terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label></div>
    {loading && <p role="status">Loading terms…</p>}
    {error && <p className="api-error" role="alert"><span>{error}</span><button type="button" className="subtle-button" onClick={() => setTermAttempt(v => v + 1)}>Retry</button></p>}
    {!loading && !error && !terms.length && <div className="empty-state"><b>No academic terms</b><span>Ask the Administrator to create an academic term first.</span></div>}
    {!loading && !error && terms.length > 0 && !termId && <p className="schedule-help" role="status">Choose an academic term to view this student's weekly schedule.</p>}
    {termId && studentId && <ScheduleReader key={`${termId}:${studentId}:${attempt}`} termId={termId} studentId={studentId} role={user.role} attempt={attempt} onRetry={() => setAttempt(v => v + 1)}/>}
  </section>;
}
export default StudentWeeklySchedule;
