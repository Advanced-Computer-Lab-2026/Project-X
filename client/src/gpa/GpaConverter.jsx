import React, { useEffect, useId, useRef, useState } from 'react';
import { Calculator, ChevronUp, ChevronDown } from 'lucide-react';
import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import { request } from '../api.js';
import './gpa-converter.css';

const errorText = error => [error.message, error.hint].filter(Boolean).join(' ');
const display = value => Number(value).toFixed(2);

export function GpaConverterButton({ gpa, studentName, general = false }) {
  const [open, setOpen] = useState(false);
  if (!general) return <InlineGpaConversion key={String(gpa)} gpa={gpa}/>;
  return <>
    <button type="button" aria-label={general ? 'GPA converter' : 'Convert to US GPA'} className={general ? 'subtle-button gpa-converter-launch' : 'text-button gpa-convert-button'} onClick={() => setOpen(true)}>
      <Calculator size={14} aria-hidden="true"/><span>{general ? 'GPA converter' : 'Convert to US GPA'}</span>
    </button>
    {open && <WorkspacePage title="GPA converter" onBack={() => setOpen(false)} pageClassName="gpa-converter-page">
      <GpaConverter initialGpa={gpa} studentName={studentName}/>
    </WorkspacePage>}
  </>;
}

function InlineGpaConversion({ gpa }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const resultId = useId();

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setResult(null); setError('');
    request('/gpa-converter/convert', { method: 'POST', body: { gpa }, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setResult(value); })
      .catch(failure => { if (!controller.signal.aborted) setError(errorText(failure)); });
    return () => controller.abort();
  }, [open, gpa, attempt]);

  return <span className="gpa-inline-conversion">
    <button type="button" className="text-button gpa-convert-button" aria-expanded={open} aria-controls={open ? resultId : undefined} onClick={() => setOpen(value => !value)}>
      <Calculator size={14} aria-hidden="true"/><span>{open ? 'Hide conversion' : 'Convert to US GPA'}</span>
    </button>
    {open && <span id={resultId} className="gpa-inline-result" aria-live="polite" aria-busy={!result && !error}>
      {error ? <span role="alert">{error} <button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry conversion</button></span>
        : !result ? <span role="status">Converting GPA…</span>
          : <><span className="gpa-inline-estimate">Estimated US GPA <strong>{display(result.usGpa)} / 4.00</strong></span>
            <span>{result.letter} · {result.performance} · {result.honors}</span>
            {result.gpa === 5 && <span>The reference formula maps 5.00 (F) to 2.00; its cumulative classification remains Below Passing.</span>}
          </>}
    </span>}
  </span>;
}

export default function GpaConverter({ initialGpa, studentName }) {
  const hasGpa = typeof initialGpa === 'number' && Number.isFinite(initialGpa);
  const [input, setInput] = useState(hasGpa ? String(initialGpa) : '');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(hasGpa);
  const [error, setError] = useState('');
  const [key, setKey] = useState(null);
  const [keyError, setKeyError] = useState('');
  const [keyAttempt, setKeyAttempt] = useState(0);
  const inputId = useId();
  const holdTimer = useRef(null);
  const holding = useRef(false);

  function stopStepping() {
    holding.current = false;
    clearTimeout(holdTimer.current);
  }

  function step(direction) {
    setInput(previous => {
      const current = previous.trim() && Number.isFinite(Number(previous)) ? Number(previous) : 0.7;
      return (Math.round(Math.min(5, Math.max(0.7, current + direction * 0.1)) * 100) / 100).toFixed(2);
    });
  }

  function startStepping(event, direction) {
    if (event.button !== 0) return;
    // Blur of the previously focused arrow must finish before this hold starts.
    event.currentTarget.focus();
    stopStepping();
    holding.current = true;
    const started = Date.now();
    step(direction);
    function repeat() {
      if (!holding.current) return;
      step(direction);
      const elapsed = Date.now() - started;
      holdTimer.current = setTimeout(repeat, elapsed >= 2500 ? 35 : elapsed >= 1200 ? 70 : 150);
    }
    holdTimer.current = setTimeout(repeat, 400);
  }

  useEffect(() => {
    window.addEventListener('blur', stopStepping);
    return () => { stopStepping(); window.removeEventListener('blur', stopStepping); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setKeyError('');
    request('/gpa-converter/key', { signal: controller.signal }).then(setKey)
      .catch(failure => { if (failure.name !== 'AbortError') setKeyError(errorText(failure)); });
    return () => controller.abort();
  }, [keyAttempt]);

  useEffect(() => {
    setResult(null); setError(''); setBusy(false);
    if (!input.trim()) return;
    if (!Number.isFinite(Number(input)) || Number(input) < 0.7 || Number(input) > 5) {
      setError('Enter a GPA from 0.70 to 5.00.'); return;
    }
    const controller = new AbortController();
    setBusy(true); setError(''); setResult(null);
    request('/gpa-converter/convert', { method: 'POST', body: { gpa: Number(input) }, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) { setResult(value); setBusy(false); } })
      .catch(failure => { if (failure.name !== 'AbortError') { setError(errorText(failure)); setBusy(false); } });
    return () => controller.abort();
  }, [input, attempt]);

  return <section className="gpa-converter" aria-labelledby="gpa-converter-title">
    <div className="section-heading"><div>
      <span className="eyebrow">ACADEMIC TOOLS · GUC / GIU</span>
      <h2 id="gpa-converter-title">GPA converter<span className="title-period">.</span></h2>
      <p>Convert a German-scale GPA to an estimated US GPA out of 4.00.</p>
    </div></div>
    <div className="gpa-converter-grid">
      <div className="directory-panel gpa-converter-entry">
        <div className="drawer-section-title">GUC / GIU GPA <span>01</span></div>
        {hasGpa && <p className="gpa-converter-note">Prefilled from {studentName ? `${studentName}’s record` : 'your academic record'}. You can enter another value below.</p>}
        <div className="gpa-converter-fields">
          <label className="field-label" htmlFor={inputId}>German-scale GPA</label>
          <div className="gpa-converter-input-row"><input id={inputId} type="number" min="0.70" max="5" step="0.1" inputMode="decimal" placeholder="e.g. 1.70" value={input}
            aria-describedby={`${inputId}-hint`} aria-invalid={Boolean(error)}
            onKeyDown={event => { if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); step(event.key === 'ArrowUp' ? 1 : -1); } }}
            onChange={event => setInput(event.target.value)}/>
            <div className="gpa-converter-steppers">{[[1, 'Increase GPA by 0.10', ChevronUp], [-1, 'Decrease GPA by 0.10', ChevronDown]].map(([direction, label, Icon]) =>
              <button key={direction} type="button" className="subtle-button" aria-label={label} aria-controls={inputId}
                onPointerDown={event => startStepping(event, direction)} onPointerUp={stopStepping} onPointerLeave={stopStepping} onPointerCancel={stopStepping} onBlur={stopStepping}
                onClick={event => { if (event.detail === 0) step(direction); }}><Icon size={18}/></button>)}</div>
          </div>
          <p id={`${inputId}-hint`} className="gpa-converter-note">0.70–5.00 · Lower is better. Results update as you type, using two decimal places. Arrows change GPA by 0.10; hold to speed up.</p>
        </div>
        {error && <p className="api-error" role="alert">{error} <button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry conversion</button></p>}
      </div>
      <div className="directory-panel gpa-converter-result" aria-live="polite" aria-atomic="true" aria-busy={busy}>
        <div className="drawer-section-title">Conversion result <span>02</span></div>
        {busy ? <p role="status">Calculating your conversion…</p> : result ? <>
          <span className="eyebrow">ESTIMATED US GPA</span>
          <p className="gpa-converter-number">{display(result.usGpa)} <span>/ 4.00</span></p>
          <dl className="detail-grid">
            <div><dt>GUC / GIU GPA</dt><dd>{display(result.gpa)}</dd></div>
            <div><dt>Letter grade</dt><dd>{result.letter}</dd></div>
            <div><dt>Performance</dt><dd>{result.performance}</dd></div>
            <div><dt>Honors band</dt><dd>{result.honors}</dd></div>
          </dl>
          {result.gpa === 5 && <p className="gpa-converter-note">The reference formula maps 5.00 (F) to 2.00 on the US scale. Its cumulative classification remains Below Passing.</p>}
        </> : <div className="empty-state"><Calculator size={25}/><b>See your GPA on another scale</b><span>Start typing a GUC / GIU GPA to see your result.</span></div>}
      </div>
    </div>
    <p className="gpa-converter-note">This is an estimate using the <a href="https://www.gpa-converter.sherlemious.com/" target="_blank" rel="noreferrer">Sherlemious grading key and formula</a>. Receiving institutions may use a different evaluation. Honors indicate the GPA band only; official eligibility depends on university rules. Your academic record is unchanged.</p>
    <details className="directory-panel gpa-converter-key">
      <summary>View grading key and conversion method</summary>
      <p className="gpa-converter-note">GUC and GIU share this grading scale. English and German language courses have half credit weighting, so cumulative performance bands differ from course-grade bands. US GPA is calculated by interpolating the reference percentage within each letter band, then multiplying by 4 / 100. Cumulative performance and honors use separate bands.</p>
      {keyError ? <p className="api-error" role="alert">{keyError} <button className="text-button" onClick={() => setKeyAttempt(value => value + 1)}>Retry grading key</button></p>
        : !key ? <p role="status">Loading grading key…</p> : <>
          <div className="student-table-wrap"><table className="student-table"><caption>Course grading</caption><thead><tr><th>German</th><th>Letter</th><th>American 4.0</th><th>Standard</th></tr></thead><tbody>
            {key.grades.map(band => <tr key={band.letter}><td>{band.min.toFixed(1)}</td><td>{band.letter}</td><td>{band.usMin === band.usMax ? display(band.usMin) : `${display(band.usMin)}–${display(band.usMax)}`}</td><td>{band.standard}</td></tr>)}
          </tbody></table></div>
          <div className="gpa-converter-grid">{[['Cumulative performance', key.performance], ['Honors bands', key.honors]].map(([title, bands]) => <div className="student-table-wrap" key={title}><table className="student-table"><caption>{title}</caption><thead><tr><th>GUC / GIU GPA</th><th>Classification</th></tr></thead><tbody>{bands.map(band => <tr key={band.label}><td>{display(band.min)}–{display(band.max)}</td><td>{band.label}</td></tr>)}</tbody></table></div>)}</div>
          <h3>Transcript notes</h3>
          <ul className="gpa-converter-note"><li>Cumulative grade excludes the thesis grade.</li><li>Transferred courses marked “TR” are not counted in the cumulative grade.</li><li>Elective courses graded “B” or better are counted in the final cumulative grade.</li><li>Elective courses graded “D” or “D-” do not appear on the transcript.</li></ul>
        </>}
    </details>
  </section>;
}
