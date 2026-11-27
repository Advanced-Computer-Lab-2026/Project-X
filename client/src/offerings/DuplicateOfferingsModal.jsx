import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import React, { useMemo, useState } from 'react';
import { X, Copy, AlertCircle, AlertTriangle, CheckCircle, Info, ChevronDown } from 'lucide-react';
import { duplicateTermOfferings } from './api.js';

const SEASONS = ['Winter', 'Spring', 'Summer'];

// Read the season and years from a term name such as "Winter 2027" (mirrors the server rule).
const parseTerm = (term) => {
  const name = String(term?.name || '');
  const season = /(?<![a-z])(winter|spring|summer)(?![a-z])/i.exec(name)?.[1];
  const years = [...name.matchAll(/(?<!\d)(\d{4})(?!\d)/g)].map((m) => Number(m[1]));
  if (!years.length && term?.termStart) {
    const start = new Date(term.termStart);
    if (!Number.isNaN(start.getTime())) years.push(start.getUTCFullYear());
  }
  return { season: season ? season[0].toUpperCase() + season.slice(1).toLowerCase() : null, years };
};

const fieldStyle = { width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' };
const noticeStyle = (color) => ({
  marginBottom: '1rem', padding: '10px 12px', borderRadius: '6px', fontSize: '0.85rem', display: 'flex', flexDirection: 'column', gap: '4px',
  background: `rgba(${color}, 0.08)`, border: `1px solid rgba(${color}, 0.25)`,
});

export default function DuplicateOfferingsModal({ terms = [], onClose, onDuplicated }) {
  const seasonTerms = useMemo(() => terms.map((t) => ({ term: t, ...parseTerm(t) })).filter((t) => t.season), [terms]);
  const years = useMemo(() => [...new Set(seasonTerms.flatMap((t) => t.years))].sort((a, b) => b - a), [seasonTerms]);

  const [sourceYear, setSourceYear] = useState('');
  const [sourceSeason, setSourceSeason] = useState('');
  const [targetTermId, setTargetTermId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [previewWarning, setPreviewWarning] = useState(null);
  const [result, setResult] = useState(null);

  const sourceMatches = useMemo(
    () => seasonTerms.filter((t) => t.season === sourceSeason && t.years.includes(Number(sourceYear))),
    [seasonTerms, sourceSeason, sourceYear]
  );
  const sourceTerm = sourceMatches.length === 1 ? sourceMatches[0].term : null;
  const seasonsForYear = useMemo(
    () => new Set(seasonTerms.filter((t) => t.years.includes(Number(sourceYear))).map((t) => t.season)),
    [seasonTerms, sourceYear]
  );

  let sourceNote = null;
  if (sourceYear && sourceSeason) {
    if (sourceMatches.length === 0) sourceNote = { tone: 'error', text: `No ${sourceSeason} ${sourceYear} term exists. Choose another year or season.` };
    else if (sourceMatches.length > 1) sourceNote = { tone: 'error', text: `More than one ${sourceSeason} ${sourceYear} term exists. Rename the duplicates first.` };
    else sourceNote = { tone: 'ok', text: `Copying from ${sourceTerm.name}.` };
  }
  const sameTerm = sourceTerm && String(sourceTerm._id) === String(targetTermId);
  const canSubmit = sourceYear && sourceSeason && targetTermId && sourceTerm && !sameTerm && !loading;

  const executeDuplicate = async () => {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await duplicateTermOfferings({ sourceYear: Number(sourceYear), sourceSeason, targetTermId });
      setPreviewWarning(null);
      setResult({ ...res.data, message: res.message, hint: res.hint });
      onDuplicated?.(res);
    } catch (err) {
      setError({ message: err.message || 'Failed to duplicate course offerings.', hint: err.hint });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const previewRes = await duplicateTermOfferings({ sourceYear: Number(sourceYear), sourceSeason, targetTermId, previewOnly: true });
      const preview = previewRes?.data || {};
      if ((preview.conflicts?.length || 0) > 0 || (preview.instructorNotSet?.length || 0) > 0) {
        setPreviewWarning({ ...preview, message: previewRes.message });
        return;
      }
      const res = await duplicateTermOfferings({ sourceYear: Number(sourceYear), sourceSeason, targetTermId });
      setPreviewWarning(null);
      setResult({ ...res.data, message: res.message, hint: res.hint });
      onDuplicated?.(res);
    } catch (err) {
      setError({ message: err.message || 'Failed to duplicate course offerings.', hint: err.hint });
    } finally {
      setLoading(false);
    }
  };

  return (
    <WorkspacePage title="DuplicateOfferings" label="Course offerings" onBack={onClose}>
      <div className="page-form offering-form" aria-labelledby="duplicate-offerings-title">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close" disabled={loading}>
          <X size={17} />
        </button>
        <div className="modal-icon"><Copy size={18} /></div>
        <div className="eyebrow">COURSE OFFERING MANAGEMENT · FR-24</div>
        <h2 id="duplicate-offerings-title">Duplicate Term Offerings</h2>
        <p style={{ marginBottom: '1rem' }}>
          Copy the courses, teaching staff, eligible groups and lecture, tutorial and lab slots of a previous term into another term.
        </p>

        <div style={noticeStyle('59, 130, 246')}>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontWeight: 600 }}><Info size={15} /> Copies are unpublished drafts</div>
          <span style={{ opacity: 0.9 }}>
            Every copy starts as <b>Draft</b> with no students assigned. Review the drafts and publish them before scheduling can use them.
            Courses that already have an offering in the target term are skipped and left unchanged.
          </span>
        </div>

        {error && (
          <div style={{ ...noticeStyle('239, 68, 68'), color: '#ef4444' }} role="alert">
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontWeight: 600 }}><AlertCircle size={15} /> {error.message}</div>
            {error.hint && <span style={{ fontSize: '0.8rem', opacity: 0.9 }}>Hint: {error.hint}</span>}
          </div>
        )}

        {result ? (
          <DuplicationSummary result={result} />
        ) : previewWarning ? (
          <div style={{ marginBottom: '1.25rem' }} role="region" aria-label="Pre-duplication conflict warnings">
            <div style={{ ...noticeStyle('245, 158, 11') }}>
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontWeight: 600, color: '#f59e0b' }}>
                <AlertTriangle size={15} /> Conflict warnings found before duplicating
              </div>
              <span style={{ fontSize: '0.85rem', opacity: 0.9 }}>
                No offerings have been duplicated yet. Duplicating <b>{previewWarning.toCreateCount}</b> offering(s) from{' '}
                <b>{previewWarning.sourceTerm?.name}</b> into <b>{previewWarning.targetTerm?.name}</b> will produce the following issues:
              </span>
              {previewWarning.conflicts?.length > 0 && (
                <ul style={{ margin: '6px 0 0', paddingLeft: '18px', fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {previewWarning.conflicts.map((c, idx) => (
                    <li key={idx}>
                      <b>{c.type === 'room' ? `Room ${c.resource}` : `Instructor ${c.resource}`}</b>: {c.slot.label} overlaps {c.conflictsWith.label}
                      {c.conflictsWith.isNew ? ' (also duplicated)' : ' (already in target term)'}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {previewWarning.instructorNotSet?.length > 0 && (
              <SummaryList
                title="Instructor not set — conflicts not checked"
                items={previewWarning.instructorNotSet.map((s) => s.label)}
                tone="#f59e0b"
              />
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} id="duplicate-offerings-form">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '0.75rem' }}>
              <div>
                <label className="field-label" htmlFor="dup-year">Source academic year</label>
                <select id="dup-year" value={sourceYear} onChange={(e) => setSourceYear(e.target.value)} style={fieldStyle} required disabled={loading}>
                  <option value="">Select year</option>
                  {years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="dup-season">Source season</label>
                <select id="dup-season" value={sourceSeason} onChange={(e) => setSourceSeason(e.target.value)} style={fieldStyle} required disabled={loading}>
                  <option value="">Select season</option>
                  {SEASONS.map((s) => (
                    <option key={s} value={s}>{s}{sourceYear && !seasonsForYear.has(s) ? ' (no term)' : ''}</option>
                  ))}
                </select>
              </div>
            </div>
            {sourceNote && (
              <div style={{ fontSize: '0.8rem', marginBottom: '0.75rem', color: sourceNote.tone === 'error' ? '#ef4444' : '#10b981' }}>{sourceNote.text}</div>
            )}

            <div style={{ marginBottom: '1.25rem' }}>
              <label className="field-label" htmlFor="dup-target">Target academic term</label>
              <select id="dup-target" value={targetTermId} onChange={(e) => setTargetTermId(e.target.value)} style={fieldStyle} required disabled={loading}>
                <option value="">Select target term</option>
                {terms.map((t) => (
                  <option key={t._id} value={t._id} disabled={sourceTerm && String(sourceTerm._id) === String(t._id)}>{t.name}</option>
                ))}
              </select>
              {sameTerm && <div style={{ fontSize: '0.8rem', marginTop: '4px', color: '#ef4444' }}>The target must be different from the source term.</div>}
              {!terms.length && <div style={{ fontSize: '0.8rem', marginTop: '4px', opacity: 0.75 }}>No academic terms exist yet. Create a term first.</div>}
            </div>
          </form>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          {result ? (
            <>
              <button type="button" className="subtle-button" onClick={() => { setResult(null); setPreviewWarning(null); setError(null); }}>Duplicate another term</button>
              <button type="button" className="btn-primary" onClick={onClose}>Review drafts</button>
            </>
          ) : previewWarning ? (
            <>
              <button type="button" className="subtle-button" onClick={() => setPreviewWarning(null)} disabled={loading}>Back</button>
              <button type="button" className="btn-primary" onClick={executeDuplicate} disabled={loading}>
                <Copy size={14} style={{ marginRight: '6px' }} />
                {loading ? 'Duplicating...' : 'Duplicate Anyway'}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="subtle-button" onClick={onClose} disabled={loading}>Cancel</button>
              <button type="submit" form="duplicate-offerings-form" className="btn-primary" disabled={!canSubmit}>
                <Copy size={14} style={{ marginRight: '6px' }} />
                {loading ? 'Checking conflicts...' : 'Duplicate Offerings'}
              </button>
            </>
          )}
        </div>
      </div>
    </WorkspacePage>
  );
}

function DuplicationSummary({ result }) {
  const { createdCount, skippedCount, failedCount, created = [], skipped = [], failed = [], conflicts = [], instructorNotSet = [], sourceTerm, targetTerm } = result;
  const stat = (label, value, color) => (
    <div style={{ flex: 1, minWidth: '110px', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-subtle)' }}>
      <div style={{ fontSize: '1.4rem', fontWeight: 700, color }}>{value}</div>
      <div style={{ fontSize: '0.75rem', opacity: 0.8 }}>{label}</div>
    </div>
  );
  return (
    <div style={{ marginBottom: '1.25rem' }}>
      <div style={{ ...noticeStyle('16, 185, 129'), color: '#10b981' }} role="status">
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontWeight: 600 }}>
          <CheckCircle size={15} /> {sourceTerm?.name} → {targetTerm?.name}
        </div>
        <span style={{ color: 'inherit', opacity: 0.9 }}>{result.message}</span>
      </div>

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '1rem' }}>
        {stat('Duplicated as drafts', createdCount, '#10b981')}
        {stat('Skipped', skippedCount, '#f59e0b')}
        {stat('Conflict warnings', conflicts.length, conflicts.length ? '#ef4444' : 'inherit')}
        {failedCount > 0 && stat('Could not be saved', failedCount, '#ef4444')}
      </div>

      {conflicts.length > 0 && (
        <div style={{ ...noticeStyle('245, 158, 11') }}>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontWeight: 600, color: '#f59e0b' }}>
            <AlertTriangle size={15} /> Room and instructor conflicts to review
          </div>
          <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>
            The copied schedules were not changed. Fix these slots with Manage Slots before publishing.
            Instructor conflicts use only the instructor entered on each slot.
          </span>
          <ul style={{ margin: '4px 0 0', paddingLeft: '18px', fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {conflicts.map((c, idx) => (
              <li key={idx}>
                <b>{c.type === 'room' ? `Room ${c.resource}` : `Instructor ${c.resource}`}</b>: {c.slot.label} overlaps {c.conflictsWith.label}
                {c.conflictsWith.isNew ? ' (also duplicated)' : ' (already in target term)'}
              </li>
            ))}
          </ul>
        </div>
      )}

      {instructorNotSet.length > 0 && (
        <SummaryList
          title="Instructor not set — conflicts not checked"
          items={instructorNotSet.map((s) => s.label)}
          tone="#f59e0b"
        />
      )}
      {created.length > 0 && (
        <SummaryList title="Duplicated offerings (Draft)" items={created.map((c) => `${c.courseCode} ${c.courseName ? `– ${c.courseName}` : ''} · ${c.slotCount} slot(s), capacity ${c.capacity}`)} />
      )}
      {skipped.length > 0 && (
        <SummaryList title="Skipped" items={skipped.map((s) => `${s.courseCode}: ${s.reason}`)} />
      )}
      {failed.length > 0 && (
        <SummaryList title="Could not be saved" items={failed.map((f) => `${f.courseCode}: ${f.reason}`)} tone="#ef4444" />
      )}

      <div style={{ fontSize: '0.8rem', opacity: 0.85, display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
        <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
        <span>{result.hint}</span>
      </div>
    </div>
  );
}

function SummaryList({ title, items, tone }) {
  return (
    <details style={{ marginBottom: '0.75rem' }} open={items.length <= 6}>
      <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem', color: tone, display: 'flex', alignItems: 'center', gap: '4px' }}>
        <ChevronDown size={13} /> {title} ({items.length})
      </summary>
      <ul style={{ margin: '6px 0 0', paddingLeft: '18px', fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '3px' }}>
        {items.map((text, idx) => <li key={idx}>{text}</li>)}
      </ul>
    </details>
  );
}
