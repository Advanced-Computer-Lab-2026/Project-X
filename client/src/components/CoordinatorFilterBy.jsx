import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, SlidersHorizontal, X } from 'lucide-react';

const labels = { type: 'Student type', advisorId: 'Advisor', major: 'Major', semester: 'Semester', workflowStatus: 'Workflow status', accountStatus: 'Account status', standing: 'Academic standing', blockingStep: 'Blocking step' };
const valueOf = option => String(typeof option === 'object' ? option.id : option);
const displayOption = (key, option) => key === 'advisorId' ? option.fullName : key === 'accountStatus' ? ({ ACTIVE: 'Active', INACTIVE: 'Inactive' }[option] || option) : String(option);

export default function CoordinatorFilterBy({ definitions, filters, onChange, onClear, query, termId }) {
  const [open, setOpen] = useState(false);
  const [criterion, setCriterion] = useState('');
  const [page, setPage] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  const [position, setPosition] = useState(null);
  const trigger = useRef(null), menu = useRef(null), launcher = useRef(null), previousCategory = useRef('');
  const menuId = useId();
  const selected = definitions.find(([key]) => key === criterion);
  const active = definitions.filter(([key]) => Boolean(filters[key]));
  const pageSize = Math.max(1, Math.min(8, Math.floor((viewportHeight - 200) / 38)));
  const options = selected ? [{ value: '', label: selected[1] }, ...selected[2].map(option => ({
    value: valueOf(option), label: displayOption(criterion, option),
    disabled: criterion === 'workflowStatus' && option === 'Schedule Assigned' && !termId,
  }))] : [];
  const entries = selected ? options : definitions;
  const pageCount = Math.max(1, Math.ceil(entries.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleEntries = entries.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  function close(restoreFocus = true) { setOpen(false); if (restoreFocus) trigger.current?.focus(); }
  function showCategory(key) { previousCategory.current = key; setCriterion(key); setPage(0); }
  function selectedText([key, , values]) {
    const option = values.find(option => valueOf(option) === String(filters[key]));
    return option === undefined ? filters[key] : displayOption(key, option);
  }
  function toggleMenu() {
    if (open) { close(); return; }
    setCriterion(''); setPage(0); setPosition(null); previousCategory.current = ''; setOpen(true);
  }

  useLayoutEffect(() => {
    if (!open) return undefined;
    const updatePosition = () => {
      const anchor = trigger.current?.getBoundingClientRect(), panel = menu.current?.getBoundingClientRect();
      if (!anchor || !panel) return;
      const width = Math.min(300, window.innerWidth - 24);
      const left = Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12));
      const below = anchor.bottom + 8;
      const top = Math.max(12, Math.min(below + panel.height <= window.innerHeight - 12 ? below : anchor.top - panel.height - 8, window.innerHeight - panel.height - 12));
      setViewportHeight(window.innerHeight);
      setPosition(previous => previous?.left === left && previous?.top === top && previous?.width === width ? previous : { left, top, width });
    };
    updatePosition();
    const observer = new ResizeObserver(updatePosition);
    if (menu.current) observer.observe(menu.current);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', updatePosition); window.removeEventListener('scroll', updatePosition, true); };
  }, [open, criterion, currentPage, pageSize]);

  useEffect(() => {
    if (!open || !position) return;
    const category = !criterion && previousCategory.current ? menu.current?.querySelector('[data-category="' + previousCategory.current + '"]') : null;
    const checked = menu.current?.querySelector('[role="menuitemradio"][aria-checked=true]');
    (category || checked || menu.current?.querySelector('[data-choice]:not(:disabled)'))?.focus();
  }, [open, criterion, currentPage, Boolean(position)]);

  useEffect(() => {
    if (!open) return undefined;
    const outside = event => { if (!launcher.current?.contains(event.target) && !menu.current?.contains(event.target)) close(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  function handleMenuKey(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'ArrowLeft' && criterion) { event.preventDefault(); setCriterion(''); setPage(0); return; }
    const buttons = [...menu.current.querySelectorAll('[role^=menuitem]:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    if (event.key === 'ArrowRight' && !criterion && document.activeElement?.dataset.category) {
      event.preventDefault(); showCategory(document.activeElement.dataset.category); return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
    if (event.key === 'PageDown' && currentPage + 1 < pageCount) { event.preventDefault(); setPage(currentPage + 1); }
    if (event.key === 'PageUp' && currentPage > 0) { event.preventDefault(); setPage(currentPage - 1); }
  }

  const popup = open && createPortal(<div ref={menu} id={menuId} className="coordinator-filter-menu" role="menu"
    aria-label={selected ? labels[criterion] + ' options' : 'Filter categories'} style={position ? { ...position, visibility: 'visible' } : { left: 0, top: 0, width: 300, visibility: 'hidden' }} onKeyDown={handleMenuKey}>
    <div className="coordinator-filter-menu-heading">
      {selected && <button type="button" role="menuitem" className="coordinator-menu-icon" aria-label="Back to filter categories" onClick={() => { setCriterion(''); setPage(0); }}><ArrowLeft size={16}/></button>}
      <strong>{selected ? labels[criterion] : 'Filter by'}</strong>
      <button type="button" role="menuitem" className="coordinator-menu-icon" aria-label="Close filter menu" onClick={() => close()}><X size={16}/></button>
    </div>
    <div className="coordinator-filter-menu-items">
      {selected ? visibleEntries.map(option => <button type="button" key={option.value} data-choice role="menuitemradio" aria-checked={String(filters[criterion]) === option.value} disabled={Boolean(option.disabled)}
        title={option.label} onClick={() => { onChange(criterion, option.value); close(); }}>
        <span>{option.label}</span>{String(filters[criterion]) === option.value && <Check size={15} aria-hidden="true"/>}
      </button>) : visibleEntries.map(([key]) => <button type="button" role="menuitem" key={key} data-choice data-category={key} onClick={() => showCategory(key)}>
        <span>{labels[key]}</span>{filters[key] && <Check size={14} className="coordinator-category-check" aria-hidden="true"/>}<ChevronRight size={15} aria-hidden="true"/>
      </button>)}
    </div>
    {criterion === 'workflowStatus' && !termId && selected[2].includes('Schedule Assigned') && <p className="coordinator-filter-menu-hint">Choose a target term above to use assigned schedules.</p>}
    {selected && selected[2].length === 0 && <p className="coordinator-filter-menu-hint">No options available in this category.</p>}
    {pageCount > 1 && <div className="coordinator-filter-menu-pagination"><button type="button" role="menuitem" className="coordinator-menu-icon" aria-label="Previous options page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16}/></button><span>{currentPage + 1} / {pageCount}</span><button type="button" role="menuitem" className="coordinator-menu-icon" aria-label="Next options page" disabled={currentPage + 1 === pageCount} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16}/></button></div>}
  </div>, document.body);

  return <section className="coordinator-filter-by" aria-label="Student filters">
    <div className="coordinator-filter-button-row">
      <div ref={launcher}><button ref={trigger} type="button" className="coordinator-filter-trigger" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggleMenu}>
        <SlidersHorizontal size={17} aria-hidden="true"/><span>Filter</span>{active.length > 0 && <span className="coordinator-filter-badge">{active.length}</span>}<ChevronDown size={14} aria-hidden="true"/>
      </button></div>
      {active.length > 0 && <div className="coordinator-active-filters" aria-label="Applied filters">{active.map(definition => <button key={definition[0]} type="button" aria-label={'Remove ' + labels[definition[0]] + ' filter'} onClick={() => { onChange(definition[0], ''); trigger.current?.focus(); }}>
        <span>{labels[definition[0]]}: <b>{selectedText(definition)}</b></span><X size={13} aria-hidden="true"/>
      </button>)}</div>}
      {(active.length > 0 || query.trim()) && <button className="coordinator-clear-all" type="button" onClick={() => { onClear(); close(); }}>Clear all</button>}
    </div>
    {popup}
  </section>;
}
