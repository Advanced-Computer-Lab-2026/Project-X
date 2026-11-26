import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { request } from '../api.js';
import './semesterStandingHistory.css';

const threshold = 3.7;
const dateLabel = (value) => value ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Africa/Cairo' }).format(new Date(value)) : '—';
const warningLabel = (status) => ({
  PENDING: 'Pending delivery', SENDING: 'Delivery in progress', RETRYABLE: 'Retry scheduled', SENT: 'Email accepted',
  PERMANENT_FAILURE: 'Delivery failed', UNKNOWN: 'Manual review needed', CANCELLED: 'Cancelled after record change',
})[status] || status;

export default function SemesterStandingHistory({ studentId }) {
  const [data, setData] = useState({ records: [], warnings: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [semester, setSemester] = useState('Winter');
  const [officialGpa, setOfficialGpa] = useState('');
  const [sourceReference, setSourceReference] = useState('');
  const [correctionId, setCorrectionId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  const academicYearOptions = useMemo(() => {
    const years = new Set();
    for (const record of data.records) {
      const match = /^(\d{4})-(\d{4})$/.exec(record.academicYear || '');
      if (!match) continue;
      const start = Number(match[1]);
      for (const candidate of [start - 1, start, start + 1]) years.add(`${candidate}-${candidate + 1}`);
    }
    return [...years].sort();
  }, [data.records]);
  const preview = officialGpa !== '' && Number.isFinite(Number(officialGpa)) && Number(officialGpa) >= 0
    ? Number(officialGpa) >= threshold ? 'Probation' : 'Good Academic Standing' : '';
  const selectedRecord = useMemo(() => data.records.find((record) => String(record._id) === correctionId), [data.records, correctionId]);

  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    try {
      const result = await request(`/admin/students/${encodeURIComponent(studentId)}/semester-standing-history`);
      setData({ records: result.records || [], warnings: result.warnings || [] });
    } catch (error) { setLoadError(`${error.message}${error.hint ? ` ${error.hint}` : ''}`); }
    finally { setLoading(false); }
  }, [studentId]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!selectedRecord) return;
    setAcademicYear(selectedRecord.academicYear); setSemester(selectedRecord.semester);
    setOfficialGpa(String(selectedRecord.officialGpa)); setReason(''); setSourceReference('');
  }, [selectedRecord]);

  const reset = () => { setCorrectionId(''); setAcademicYear(''); setSemester('Winter'); setOfficialGpa(''); setSourceReference(''); setReason(''); setFormError(''); };
  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setFormError(''); setNotice('');
    if (!/^\d{4}-\d{4}$/.test(academicYear) || Number(academicYear.slice(5)) !== Number(academicYear.slice(0, 4)) + 1) {
      setFormError('Enter an academic year as YYYY-YYYY with consecutive years.'); return;
    }
    if (officialGpa === '' || !Number.isFinite(Number(officialGpa)) || Number(officialGpa) < 0) {
      setFormError('Enter a valid non-negative official GPA.'); return;
    }
    if (correctionId && !reason.trim()) { setFormError('A reason is required to correct a finalized record.'); return; }
    setBusy(true);
    try {
      const path = `/admin/students/${encodeURIComponent(studentId)}/semester-standing-history${correctionId ? `/${encodeURIComponent(correctionId)}` : ''}`;
      await request(path, { method: correctionId ? 'PATCH' : 'POST', body: correctionId
        ? { officialGpa: Number(officialGpa), expectedRevision: selectedRecord?.revision, reason: reason.trim() }
        : { academicYear, semester, officialGpa: Number(officialGpa), sourceReference: sourceReference.trim() } });
      setNotice(correctionId ? 'Finalized semester record corrected.' : 'Semester standing finalized.');
      reset(); await load();
    } catch (error) { setFormError(`${error.message}${error.hint ? ` ${error.hint}` : ''}`); }
    finally { setBusy(false); }
  };

  return <section className="semester-standing" aria-labelledby="semester-standing-title">
    <div className="drawer-section-title spaced" id="semester-standing-title">FINALIZED SEMESTER STANDING <span>FR-118</span></div>
    {loading ? <p className="standing-muted" role="status">Loading finalized academic history…</p>
      : loadError ? <div className="standing-error" role="alert"><span>{loadError}</span><button type="button" className="text-button" onClick={load}>Retry</button></div>
        : data.records.length === 0 ? <p className="standing-muted">No finalized historical standing is recorded. Current profile GPA and standing are not used as historical records.</p>
          : <div className="standing-record-list">{data.records.map((record) => <article className="standing-record" key={record._id}>
            <div className="standing-record-head"><div><b>{record.semester} {record.academicYear}</b><span>{record.standing}</span></div><button type="button" className="text-button" onClick={() => setCorrectionId(String(record._id))} disabled={busy}>Correct</button></div>
            <div className="standing-record-meta"><span>Official GPA <b>{record.officialGpa}</b></span><span>Finalized {dateLabel(record.finalizedAt)} by {record.finalizedBy?.fullName || 'Administrator'}</span><span>Revision {record.revision}</span></div>
            {record.provenance?.reference && <p className="standing-muted">Source reference: {record.provenance.reference}</p>}
            {(record.corrections || []).length > 0 && <details><summary>Correction history ({record.corrections.length})</summary>{record.corrections.map((change) => <p className="standing-correction" key={`${change.revision}-${change.correctedAt}`}>Revision {change.revision}: {change.previousGpa} GPA · {change.reason} · corrected {dateLabel(change.correctedAt)} by {change.correctedBy?.fullName || 'Administrator'}</p>)}</details>}
          </article>)}</div>}
    {!loading && !loadError && <div className="standing-warning-list"><h4>Probation warning status</h4>{data.warnings.length ? data.warnings.map((warning) => <div className="standing-warning" key={warning.id}><span>{warning.triggerSemester} {warning.triggerAcademicYear}</span><b>{warningLabel(warning.status)}</b>{warning.correctedAfterWarning && <small>Academic record was corrected after the email attempt.</small>}</div>) : <p className="standing-muted">No warning is due from the recorded finalized history.</p>}</div>}
    <form className="standing-form" onSubmit={submit}>
      <h4>{correctionId ? 'Correct finalized standing' : 'Finalize semester standing'}</h4>
      {correctionId && <p className="standing-muted">Correcting {selectedRecord?.semester} {selectedRecord?.academicYear}. The original finalization and prior values will remain in the audit history.</p>}
      <div className="standing-form-grid">
        {!correctionId && <>
          <label>Academic year (select or enter YYYY-YYYY)<input list={`standing-years-${studentId}`} value={academicYear} onChange={(event) => setAcademicYear(event.target.value)} placeholder="2025-2026" autoComplete="off" /><datalist id={`standing-years-${studentId}`}>{academicYearOptions.map((year) => <option key={year} value={year} />)}</datalist></label>
          <label>Qualifying semester<select value={semester} onChange={(event) => setSemester(event.target.value)}><option>Winter</option><option>Spring</option></select></label>
        </>}
        <label>Official finalized GPA<input type="number" min="0" step="any" value={officialGpa} onChange={(event) => setOfficialGpa(event.target.value)} /></label>
        {preview && <div className="standing-preview"><small>CALCULATED STANDING</small><b>{preview}</b><span>Based on the approved 3.70 threshold</span></div>}
        {!correctionId && <label className="standing-wide">Official source reference (optional)<input maxLength="120" value={sourceReference} onChange={(event) => setSourceReference(event.target.value)} /></label>}
        {correctionId && <label className="standing-wide">Correction reason (required)<textarea maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} rows="3" /></label>}
      </div>
      {notice && <p className="standing-success" role="status">{notice}</p>}{formError && <p className="standing-error" role="alert">{formError}</p>}
      <div className="standing-form-actions"><button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : correctionId ? 'Save correction' : 'Finalize standing'}</button>{correctionId && <button type="button" className="subtle-button" disabled={busy} onClick={reset}>Cancel correction</button>}</div>
    </form>
  </section>;
}
