import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, SlidersHorizontal, X } from 'lucide-react';
import './filter-controls.css';

const categoryLabels = { type: 'Student type', advisorId: 'Advisor', major: 'Major', semester: 'Semester', workflowStatus: 'Workflow status', accountStatus: 'Account status', standing: 'Academic standing', blockingStep: 'Blocking step' };
function normalize(definition) {
  if (Array.isArray(definition)) {
    const [key, emptyLabel, options] = definition;
    definition = { key, label: categoryLabels[key] || key, emptyLabel, options: options.map(option => typeof option === 'object' ? { value: option.id, label: option.fullName } : { value: option, label: key === 'accountStatus' ? ({ ACTIVE: 'Active', INACTIVE: 'Inactive' }[option] || option) : String(option) }) };
  }
  return { emptyValue: '', emptyLabel: 'Any ' + definition.label.toLowerCase(), ...definition,
    options: (definition.options || []).map(option => typeof option === 'object' ? { ...option, value: String(option.value ?? option.id ?? option._id), label: option.label ?? option.fullName ?? option.name } : { value: String(option), label: String(option) }) };
}

export default function FilterBy({ definitions = [], filters = {}, onChange, onClear, query = '', termId, label = 'Result filters' }) {
  definitions = definitions.map(normalize);
  const [open, setOpen] = useState(false), [criterion, setCriterion] = useState(''), [page, setPage] = useState(0);
  const [draft, setDraft] = useState(''), [position, setPosition] = useState(null), [height, setHeight] = useState(() => typeof window === 'undefined' ? 900 : window.innerHeight);
  const trigger = useRef(null), menu = useRef(null), launcher = useRef(null), previousCategory = useRef('');
  const menuId = useId();
  const selected = definitions.find(item => item.key === criterion);
  const customInput = selected && ['date', 'text', 'number'].includes(selected.type);
  const isActive = item => String(filters[item.key] ?? item.emptyValue) !== String(item.emptyValue);
  const active = definitions.filter(isActive);
  const options = selected ? [{ value: String(selected.emptyValue), label: selected.emptyLabel }, ...selected.options.map(option => ({
    ...option, disabled: option.disabled || (criterion === 'workflowStatus' && option.value === 'Schedule Assigned' && termId === ''),
  }))] : definitions;
  const pageSize = Math.max(1, Math.min(8, Math.floor((height - 200) / 38)));
  const pageCount = Math.max(1, Math.ceil(options.length / pageSize)), currentPage = Math.min(page, pageCount - 1);
  const entries = options.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const value = selected ? String(filters[criterion] ?? selected.emptyValue) : '';
  function close(focus = true) { setOpen(false); if (focus) trigger.current?.focus(); }
  function showCategory(key) { previousCategory.current = key; setDraft(String(filters[key] ?? '')); setCriterion(key); setPage(0); }
  function applyInput() { if (menu.current?.querySelector('input')?.reportValidity()) { onChange(criterion, draft.trim()); close(); } }
  function toggle() { if (open) close(); else { setCriterion(''); setPage(0); setPosition(null); previousCategory.current = ''; setOpen(true); } }
  useLayoutEffect(() => {
    if (!open) return undefined;
    function positionMenu() {
      const anchor = trigger.current?.getBoundingClientRect(), panel = menu.current?.getBoundingClientRect();
      if (!anchor || !panel) return;
      const width = Math.min(300, innerWidth - 24), left = Math.max(12, Math.min(anchor.left, innerWidth - width - 12));
      const below = anchor.bottom + 8;
      const top = Math.max(12, Math.min(below + panel.height <= innerHeight - 12 ? below : anchor.top - panel.height - 8, innerHeight - panel.height - 12));
      setHeight(innerHeight);
      setPosition(old => old?.left === left && old?.top === top && old?.width === width ? old : { left, top, width });
    }
    positionMenu();
    const observer = new ResizeObserver(positionMenu);
    if (menu.current) observer.observe(menu.current);
    window.addEventListener('resize', positionMenu); window.addEventListener('scroll', positionMenu, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', positionMenu); window.removeEventListener('scroll', positionMenu, true); };
  }, [open, criterion, currentPage, pageSize]);
  useEffect(() => {
    if (!open || !position) return;
    const category = !criterion && previousCategory.current ? menu.current?.querySelector('[data-category="' + previousCategory.current + '"]') : null;
    (menu.current?.querySelector('input') || category || menu.current?.querySelector('[aria-checked=true]') || menu.current?.querySelector('[data-choice]:not(:disabled)'))?.focus();
  }, [open, criterion, currentPage, Boolean(position)]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = event => { if (!launcher.current?.contains(event.target) && !menu.current?.contains(event.target)) close(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); };
  }, [open]);
  function handleKey(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (customInput) { if (event.key === 'Enter' && event.target.tagName === 'INPUT') { event.preventDefault(); applyInput(); } return; }
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'ArrowLeft' && criterion) { event.preventDefault(); setCriterion(''); setPage(0); return; }
    if (event.key === 'ArrowRight' && !criterion && document.activeElement?.dataset.category) { event.preventDefault(); showCategory(document.activeElement.dataset.category); return; }
    const buttons = [...menu.current.querySelectorAll('[role^=menuitem]:not(:disabled)')], index = buttons.indexOf(document.activeElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
    if (event.key === 'PageDown' && currentPage + 1 < pageCount) { event.preventDefault(); setPage(currentPage + 1); }
    if (event.key === 'PageUp' && currentPage > 0) { event.preventDefault(); setPage(currentPage - 1); }
  }
  const popup = open && createPortal(<div ref={menu} id={menuId} className="page-filter-menu" role={customInput ? 'dialog' : 'menu'} aria-label={selected ? selected.label + ' options' : 'Filter categories'} style={position ? { ...position, visibility: 'visible' } : { left: 0, top: 0, width: 300, visibility: 'hidden' }} onKeyDown={handleKey}>
    <div className="page-filter-menu-heading">
      {selected && <button type="button" role={customInput ? undefined : 'menuitem'} className="page-menu-icon" aria-label="Back to filter categories" onClick={() => { setCriterion(''); setPage(0); }}><ArrowLeft size={16}/></button>}
      <strong>{selected ? selected.label : 'Filter by'}</strong>
      <button type="button" role={customInput ? undefined : 'menuitem'} className="page-menu-icon" aria-label="Close filter menu" onClick={() => close()}><X size={16}/></button>
    </div>
    <div className="page-filter-menu-items">
      {customInput ? <div className="page-filter-input">
        <label htmlFor={menuId + '-value'}>{selected.label}</label>
        <input id={menuId + '-value'} type={selected.type} value={draft} min={selected.min} max={selected.max} maxLength={selected.maxLength || 120} placeholder={selected.placeholder} onChange={event => setDraft(event.target.value)}/>
        {selected.hint && <p>{selected.hint}</p>}
        <div><button type="button" onClick={() => { onChange(criterion, selected.emptyValue); close(); }}>Clear</button><button type="button" onClick={applyInput}>Apply</button></div>
      </div> : selected ? entries.map(option => <button type="button" key={option.value} role="menuitemradio" data-choice aria-checked={value === option.value} disabled={option.disabled} title={option.label} onClick={() => { onChange(criterion, option.value); close(); }}>
        <span>{option.label}</span>{value === option.value && <Check size={15} aria-hidden="true"/>}
      </button>) : entries.map(item => <button type="button" key={item.key} role="menuitem" data-choice data-category={item.key} disabled={item.disabled} onClick={() => showCategory(item.key)}>
        <span>{item.label}</span>{isActive(item) && <Check size={14} className="page-category-check" aria-hidden="true"/>}<ChevronRight size={15} aria-hidden="true"/>
      </button>)}
    </div>
    {selected?.hint && !customInput && <p className="page-filter-menu-hint">{selected.hint}</p>}
    {criterion === 'workflowStatus' && termId === '' && selected?.options.some(option => option.value === 'Schedule Assigned') && <p className="page-filter-menu-hint">Choose a target term above to use assigned schedules.</p>}
    {selected && !customInput && !selected.options.length && <p className="page-filter-menu-hint">No options available in this category.</p>}
    {!customInput && pageCount > 1 && <div className="page-filter-menu-pagination"><button type="button" role="menuitem" className="page-menu-icon" aria-label="Previous options page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16}/></button><span>{currentPage + 1} / {pageCount}</span><button type="button" role="menuitem" className="page-menu-icon" aria-label="Next options page" disabled={currentPage + 1 === pageCount} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16}/></button></div>}
  </div>, document.body);
  return <section className="page-filter-by" aria-label={label}>
    <div className="page-filter-button-row">
      <div ref={launcher}><button ref={trigger} type="button" className="page-filter-trigger" disabled={!definitions.length} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}>
        <SlidersHorizontal size={17} aria-hidden="true"/><span>Filter</span>{active.length > 0 && <span className="page-filter-badge">{active.length}</span>}<ChevronDown size={14} aria-hidden="true"/>
      </button></div>
      {active.length > 0 && <div className="page-active-filters" aria-label="Applied filters">{active.map(item => <button key={item.key} type="button" aria-label={'Remove ' + item.label + ' filter'} onClick={() => { onChange(item.key, item.emptyValue); trigger.current?.focus(); }}>
        <span>{item.label}: <b>{item.options.find(option => option.value === String(filters[item.key]))?.label || String(filters[item.key])}</b></span><X size={13} aria-hidden="true"/>
      </button>)}</div>}
      {onClear && (active.length > 0 || query.trim()) && <button className="page-clear-all" type="button" onClick={() => { onClear(); close(); }}>Clear all</button>}
    </div>{popup}
  </section>;
}
