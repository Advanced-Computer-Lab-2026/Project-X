import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export default function InstructorDropdown({ staff, value, onChange }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef(null);
  const trigger = useRef(null);
  const selectedNames = value.map(selected => {
    const person = staff.find(item => (item._id || item.id) === selected);
    return person?.fullName || person?.email || 'Assigned instructor';
  });
  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return <div className="instructor-dropdown" ref={root} onBlur={event => {
    // Clicking a <label> or non-focusable element fires blur with relatedTarget === null before click/change;
    // outside clicks are already handled by the pointerdown listener above.
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
  }}>
    <label className="field-label" htmlFor={id}>Other Instructors</label>
    <button id={id} ref={trigger} type="button" className="instructor-dropdown-trigger" aria-label="Other Instructors"
      aria-expanded={open} aria-controls={`${id}-options`} onClick={() => setOpen(current => !current)}
      title={selectedNames.join(', ')}>
      <span>{selectedNames.length ? selectedNames.join(', ') : '— None assigned —'}</span><ChevronDown size={16}/>
    </button>
    {open && <div id={`${id}-options`} className="instructor-dropdown-options" role="group" aria-label="Choose other instructors">
      {staff.length ? staff.map(person => {
        const personId = person._id || person.id;
        return <label key={personId}><input type="checkbox" checked={value.includes(personId)}
          onChange={event => onChange(event.target.checked ? [...value, personId] : value.filter(selected => selected !== personId))}/>
          <span>{person.fullName || person.email}</span></label>;
      }) : <p>No instructors are available.</p>}
    </div>}
  </div>;
}
