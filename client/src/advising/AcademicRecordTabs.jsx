import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import './academic-record-tabs.css';

const revealSelectedTab = element => {
  const selected = element.querySelector('[role="tab"][aria-selected="true"]');
  if (!selected) return;
  const viewport = element.getBoundingClientRect(), target = selected.getBoundingClientRect();
  if (target.left < viewport.left) element.scrollBy({ left: target.left - viewport.left - 4 });
  else if (target.right > viewport.right) element.scrollBy({ left: target.right - viewport.right + 4 });
};

export default function AcademicRecordTabs({ items, currentTab, onChange, label }) {
  const root = useRef(null), strip = useRef(null);
  const [edges, setEdges] = useState({ overflow: false, before: false, after: false });
  const itemKey = items.map(item => `${item.id}:${item.label}`).join('|');
  useEffect(() => {
    const element = strip.current;
    const update = () => {
      const overflow = element.scrollWidth > root.current.clientWidth + 1;
      const next = { overflow, before: overflow && element.scrollLeft > 1, after: overflow && element.scrollLeft + element.clientWidth < element.scrollWidth - 1 };
      setEdges(previous => previous.overflow === next.overflow && previous.before === next.before && previous.after === next.after ? previous : next);
    };
    update(); element.addEventListener('scroll', update, { passive: true });
    const resized = () => { revealSelectedTab(element); update(); };
    const observer = new ResizeObserver(resized); observer.observe(root.current); observer.observe(element);
    let active = true; document.fonts?.ready.then(() => { if (active) resized(); });
    return () => { active = false; observer.disconnect(); element.removeEventListener('scroll', update); };
  }, [itemKey]);
  useEffect(() => {
    revealSelectedTab(strip.current);
  }, [currentTab, itemKey, edges.overflow]);
  const scroll = direction => strip.current.scrollBy({ left: direction * Math.max(180, strip.current.clientWidth * .65), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  return <div ref={root} className={`academic-record-tabs-nav${edges.overflow ? ' has-overflow' : ''}`}>
    {edges.overflow && <button type="button" className="icon-button academic-record-tab-scroll" aria-label="Scroll academic sections left" aria-controls="academic-record-sections" disabled={!edges.before} onClick={() => scroll(-1)}><ChevronLeft size={18}/></button>}
    <div ref={strip} className="academic-record-tabs" id="academic-record-sections" role="tablist" aria-label={label} onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...strip.current.querySelectorAll('[role="tab"]')];
      const index = buttons.findIndex(button => button.getAttribute('aria-selected') === 'true');
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus(); if (items[next]) onChange(items[next].id);
    }}>
      {items.map(item => <button key={item.id} id={`academic-record-tab-${item.id}`} data-tab-id={item.id} role="tab" aria-controls="academic-record-panel" aria-selected={item.id === currentTab} tabIndex={item.id === currentTab ? 0 : -1} className={item.id === currentTab ? 'btn-primary' : 'subtle-button'} onClick={() => onChange(item.id)}>{item.label}</button>)}
    </div>
    {edges.overflow && <button type="button" className="icon-button academic-record-tab-scroll" aria-label="Scroll academic sections right" aria-controls="academic-record-sections" disabled={!edges.after} onClick={() => scroll(1)}><ChevronRight size={18}/></button>}
  </div>;
}
