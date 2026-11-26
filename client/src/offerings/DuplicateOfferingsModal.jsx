import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import React, { useEffect, useMemo, useReducer, useState } from 'react';
import { X, Copy, AlertCircle, AlertTriangle, CheckCircle, Info, ChevronDown, LoaderCircle } from 'lucide-react';
import { duplicateTermOfferings, getDuplicationSource } from './api.js';
import { emptySelection, selectionReducer, selectionCounts, canDuplicate } from './duplicateSelection.js';

const SEASONS = ['Winter', 'Spring', 'Summer'];

const startTime = (term) => {
  const time = term?.termStart ? new Date(term.termStart).getTime() : NaN;
  return Number.isNaN(time) ? null : time;
};

// Read the season and year of a term (mirrors the server rule in offeringDuplication.js).
// Project convention: the year in a term name is the calendar year in which the term starts.
// A two-year name ("Winter 2026/2027") resolves to the named year its start date falls in;
// otherwise its year is ambiguous and it is not offered under either year.
const parseTerm = (term) => {
  const name = String(term?.name || '');
  const season = /(?<![a-z])(winter|spring|summer)(?![a-z])/i.exec(name)?.[1];
  let years = [...new Set([...name.matchAll(/(?<!\d)(\d{4})(?!\d)/g)].map((m) => Number(m[1])))];
  const start = startTime(term);
  const startYear = start === null ? null : new Date(start).getUTCFullYear();
  if (!years.length && startYear !== null) years = [startYear];
  let year = years.length === 1 ? years[0] : null;
  let ambiguous = false;
  if (years.length > 1) {
    if (startYear !== null && years.includes(startYear)) year = startYear;
    else ambiguous = true;
  }
  return { season: season ? season[0].toUpperCase() + season.slice(1).toLowerCase() : null, year, ambiguous };
};

const fieldStyle = { width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' };
const noticeStyle = (color) => ({
  marginBottom: '1rem', padding: '10px 12px', borderRadius: '6px', fontSize: '0.85rem', display: 'flex', flexDirection: 'column', gap: '4px',
  background: `rgba(${color}, 0.08)`, border: `1px solid rgba(${color}, 0.25)`,
});

export default function DuplicateOfferingsModal({ terms = [], onClose, onDuplicated }) {
  const seasonTerms = useMemo(() => terms.map((t) => ({ term: t, ...parseTerm(t) })).filter((t) => t.season), [terms]);
  const years = useMemo(() => [...new Set(seasonTerms.map((t) => t.year).filter((y) => y !== null))].sort((a, b) => b - a), [seasonTerms]);

  const [sourceYear, setSourceYear] = useState('');
  const [sourceSeason, setSourceSeason] = useState('');
  const [targetTermId, setTargetTermId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  // FR-24 course selection: the source term's offerings and the ticked ids.
  const [source, setSource] = useState(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState(null);
  // Nothing is ticked by default; see duplicateSelection.js for the rules.
  const [selection, dispatch] = useReducer(selectionReducer, undefined, emptySelection);
  const selected = selection.ids;

  const sourceMatches = useMemo(
    () => seasonTerms.filter((t) => t.season === sourceSeason && t.year === Number(sourceYear)),
    [seasonTerms, sourceSeason, sourceYear]
  );
  const ambiguousMatches = seasonTerms.filter((t) => t.season === sourceSeason && t.ambiguous);
  const sourceTerm = sourceMatches.length === 1 ? sourceMatches[0].term : null;
  const seasonsForYear = useMemo(
    () => new Set(seasonTerms.filter((t) => t.year === Number(sourceYear)).map((t) => t.season)),
    [seasonTerms, sourceYear]
  );

  // A target must start strictly after the source (the source is a PREVIOUS term).
  const targetAllowed = (t) => {
    if (!sourceTerm) return true;
    if (String(t._id) === String(sourceTerm._id)) return false;
    const from = startTime(sourceTerm);
    const to = startTime(t);
    return from !== null && to !== null && to > from;
  };
  const targetTerm = terms.find((t) => String(t._id) === String(targetTermId)) || null;
  const targetInvalid = Boolean(sourceTerm && targetTerm && !targetAllowed(targetTerm));

  let sourceNote = null;
  if (sourceYear && sourceSeason) {
    if (sourceMatches.length === 0) {
      sourceNote = ambiguousMatches.length
        ? { tone: 'error', text: `No ${sourceSeason} ${sourceYear} term. ${ambiguousMatches.map((t) => t.term.name).join(', ')} has an ambiguous year (two years in the name, start date in neither).` }
        : { tone: 'error', text: `No ${sourceSeason} ${sourceYear} term exists. Choose another year or season.` };
    } else if (sourceMatches.length > 1) sourceNote = { tone: 'error', text: `More than one ${sourceSeason} ${sourceYear} term exists. Rename the duplicates first.` };
    else sourceNote = { tone: 'ok', text: `Copying from ${sourceTerm.name}.` };
  }

  // Load the source offerings whenever the source term (or the target, for "already exists") changes.
  const sourceTermId = sourceTerm ? String(sourceTerm._id) : '';
  useEffect(() => {
    if (!sourceTermId || targetInvalid) {
      if (!sourceTermId) dispatch({ type: 'reset' });
      setSource(null); setSourceError(null); setSourceLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setSourceLoading(true); setSourceError(null);
    getDuplicationSource({ sourceYear: Number(sourceYear), sourceSeason, targetTermId: targetTermId || undefined }, controller.signal)
      .then((res) => {
        const data = res.data;
        // A new source term starts with nothing selected; a refresh for another target keeps the ticks.
        dispatch({ type: 'loaded', sourceTermId: data.sourceTerm._id, offerings: data.offerings });
        setSource(data);
      })
      .catch((err) => { if (err.name !== 'AbortError') { setSource(null); setSourceError({ message: err.message, hint: err.hint }); } })
      .finally(() => { if (!controller.signal.aborted) setSourceLoading(false); });
    return () => controller.abort();
  }, [sourceTermId, targetTermId, targetInvalid]); // eslint-disable-line react-hooks/exhaustive-deps

  const offerings = source?.offerings || [];
  const selectable = offerings.filter((o) => o.selectable);
  const unavailable = offerings.filter((o) => !o.selectable);
  const { selectedCount, willSkip, selectedIds } = selectionCounts(offerings, selected);

  const toggle = (id) => dispatch({ type: 'toggle', id, offerings });
  const selectAll = () => dispatch({ type: 'selectAll', offerings });
  const clearAll = () => dispatch({ type: 'clearAll' });
  // Changing the source year or season always starts again with nothing selected.
  const changeSourceYear = (value) => { setSourceYear(value); dispatch({ type: 'reset' }); };
  const changeSourceSeason = (value) => { setSourceSeason(value); dispatch({ type: 'reset' }); };

  const sameTerm = sourceTerm && String(sourceTerm._id) === String(targetTermId);
  const canSubmit = canDuplicate({
    hasSource: Boolean(sourceYear && sourceSeason && sourceTerm), hasTarget: Boolean(targetTermId), sameTerm, targetInvalid,
    loaded: Boolean(source) && !sourceLoading, selectedCount, busy: loading,
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await duplicateTermOfferings({
        sourceYear: Number(sourceYear), sourceSeason, targetTermId, sourceOfferingIds: selectedIds,
      });
      setResult({ ...res.data, message: res.message, hint: res.hint });
      onDuplicated?.(res);
    } catch (err) {
      setError({ message: err.message || 'Failed to duplicate course offerings.', hint: err.hint });
    } finally {
      setLoading(false);
    }
  };

  const restart = () => { setResult(null); setError(null); setSource(null); setSourceYear(''); setSourceSeason(''); setTargetTermId(''); dispatch({ type: 'reset' }); };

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
          Copy the courses, teaching staff, eligible groups and lecture, tutorial and lab slots of a previous term into a later term.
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
        ) : (
          <form onSubmit={handleSubmit} id="duplicate-offerings-form">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '0.75rem' }}>
              <div>
                <label className="field-label" htmlFor="dup-year">Source academic year</label>
                <select id="dup-year" value={sourceYear} onChange={(e) => changeSourceYear(e.target.value)} style={fieldStyle} required disabled={loading}>
                  <option value="">Select year</option>
                  {years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="dup-season">Source season</label>
                <select id="dup-season" value={sourceSeason} onChange={(e) => changeSourceSeason(e.target.value)} style={fieldStyle} required disabled={loading}>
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
                  <option key={t._id} value={t._id} disabled={!targetAllowed(t)}>
                    {t.name}{sourceTerm && !targetAllowed(t) ? (String(t._id) === String(sourceTerm._id) ? ' (source term)' : ' (not after the source term)') : ''}
                  </option>
                ))}
              </select>
              {sameTerm && <div style={{ fontSize: '0.8rem', marginTop: '4px', color: '#ef4444' }}>The target must be different from the source term.</div>}
              {targetInvalid && !sameTerm && <div style={{ fontSize: '0.8rem', marginTop: '4px', color: '#ef4444' }}>The source must be a previous term: choose a target that starts after {sourceTerm.name}.</div>}
              {!terms.length && <div style={{ fontSize: '0.8rem', marginTop: '4px', opacity: 0.75 }}>No academic terms exist yet. Create a term first.</div>}
            </div>

            {sourceTerm && !targetInvalid && (
              <OfferingChecklist
                loading={sourceLoading}
                error={sourceError}
                hasTarget={Boolean(targetTermId)}
                selectable={selectable}
                unavailable={unavailable}
                selected={selected}
                selectedCount={selectedCount}
                willSkip={willSkip}
                disabled={loading}
                onToggle={toggle}
                onSelectAll={selectAll}
                onClearAll={clearAll}
              />
            )}
          </form>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          {result ? (
            <>
              <button type="button" className="subtle-button" onClick={restart}>Duplicate another term</button>
              <button type="button" className="btn-primary" onClick={onClose}>Review drafts</button>
            </>
          ) : (
            <>
              <button type="button" className="subtle-button" onClick={onClose} disabled={loading}>Cancel</button>
              <button type="submit" form="duplicate-offerings-form" className="btn-primary" disabled={!canSubmit}
                title={source && selectedCount === 0 ? 'Select at least one course offering.' : undefined}>
                <Copy size={14} style={{ marginRight: '6px' }} />
                {loading ? 'Duplicating...' : `Duplicate Offerings${source ? ` (${selectedCount})` : ''}`}
              </button>
            </>
          )}
        </div>
      </div>
    </WorkspacePage>
  );
}

export function OfferingChecklist({ loading, error, hasTarget, selectable, unavailable, selected, selectedCount, willSkip, disabled, onToggle, onSelectAll, onClearAll }) {
  return (
    <div style={{ marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '6px' }}>
        <label className="field-label" style={{ margin: 0 }}>Select Course Offerings to Duplicate</label>
        <span style={{ display: 'flex', gap: '8px' }}>
          <button type="button" className="subtle-button" onClick={onSelectAll} disabled={disabled || loading || !selectable.length}>Select All</button>
          <button type="button" className="subtle-button" onClick={onClearAll} disabled={disabled || loading || selectedCount === 0}>Clear All</button>
        </span>
      </div>

      {error ? (
        <div style={{ ...noticeStyle('239, 68, 68'), color: '#ef4444' }} role="alert">
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontWeight: 600 }}><AlertCircle size={15} /> {error.message}</div>
          {error.hint && <span style={{ fontSize: '0.8rem', opacity: 0.9 }}>Hint: {error.hint}</span>}
        </div>
      ) : loading && !selectable.length ? (
        <div style={{ fontSize: '0.85rem', opacity: 0.8, display: 'flex', gap: '6px', alignItems: 'center' }}><LoaderCircle size={14} /> Loading the source offerings...</div>
      ) : (
        <>
          <div role="status" style={{ fontSize: '0.8rem', marginBottom: '6px', display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
            <span><b>{selectedCount}</b> of {selectable.length} selected</span>
            {hasTarget && <span style={{ color: willSkip ? '#f59e0b' : 'inherit' }}><b>{willSkip}</b> will be skipped (already in the target term)</span>}
            {!hasTarget && <span style={{ opacity: 0.75 }}>Choose a target term to see which courses already exist there.</span>}
          </div>
          {selectable.length === 0 && unavailable.length === 0 ? (
            <div className="empty-state" role="status"><b>This term has no course offerings.</b></div>
          ) : (
            <div className="student-table-wrap">
              {/* Shared table component from the new UI; 50 rows per page keeps a whole term on one page. */}
              <DataTable className="student-table" pageSize={50}>
                <thead><tr><th></th><th>COURSE</th><th>STATUS</th><th>SLOTS</th><th>IN TARGET</th></tr></thead>
                <tbody>
                  {selectable.map((o) => (
                    <tr key={o._id} style={{ cursor: 'default' }}>
                      <td><input type="checkbox" checked={selected.has(o._id)} onChange={() => onToggle(o._id)} disabled={disabled} aria-label={`Duplicate ${o.courseCode}`} /></td>
                      <td><span className="date-label">{o.courseCode}</span><br/><b>{o.courseName}</b></td>
                      <td><span className="workflow-label"><i/>{o.status}</span></td>
                      <td>{o.slotCount}</td>
                      <td>{o.existsInTarget ? <span className="workflow-label gold"><i/>Already in target · will be skipped</span> : <span className="table-muted">—</span>}</td>
                    </tr>
                  ))}
                  {unavailable.map((o) => (
                    <tr key={o._id} style={{ cursor: 'default', opacity: 0.6 }} title={o.unavailableReason}>
                      <td><input type="checkbox" checked={false} disabled aria-label={`${o.courseCode} cannot be duplicated`} /></td>
                      <td><span className="date-label">{o.courseCode}</span><br/><b>{o.courseName}</b></td>
                      <td><span className="account-label inactive"><i/>{o.status}</span></td>
                      <td colSpan={2}><span className="table-muted">{o.unavailableReason}</span></td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          )}
          {selectedCount === 0 && selectable.length > 0 && (
            <div style={{ fontSize: '0.8rem', marginTop: '4px', color: '#ef4444' }}>Select at least one course offering to duplicate.</div>
          )}
        </>
      )}
    </div>
  );
}

function DuplicationSummary({ result }) {
  const { selectedCount, createdCount, skippedCount, failedCount, created = [], skipped = [], failed = [], conflicts = [], instructorNotSet = [], sourceTerm, targetTerm } = result;
  const roomConflicts = conflicts.filter((c) => c.type === 'room').length;
  const instructorConflicts = conflicts.filter((c) => c.type === 'instructor').length;
  const stat = (label, value, color) => (
    <div style={{ flex: 1, minWidth: '100px', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-subtle)' }}>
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
        {stat('Selected', selectedCount ?? createdCount + skippedCount + failedCount, 'inherit')}
        {stat('Duplicated as drafts', createdCount, '#10b981')}
        {stat('Skipped', skippedCount, '#f59e0b')}
        {stat('Could not be saved', failedCount, failedCount ? '#ef4444' : 'inherit')}
        {stat('Room conflicts', roomConflicts, roomConflicts ? '#ef4444' : 'inherit')}
        {stat('Instructor conflicts', instructorConflicts, instructorConflicts ? '#ef4444' : 'inherit')}
        {stat('Slots without instructor', instructorNotSet.length, instructorNotSet.length ? '#f59e0b' : 'inherit')}
      </div>

      {conflicts.length > 0 && (
        <div style={{ ...noticeStyle('245, 158, 11') }}>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontWeight: 600, color: '#f59e0b' }}>
            <AlertTriangle size={15} /> Room and instructor conflicts to review
          </div>
          <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>
            The copied schedules were not changed. Fix these slots with Manage Slots before publishing.
            Instructor conflicts use only the instructor entered on each slot. Cancelled offerings are not checked.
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
