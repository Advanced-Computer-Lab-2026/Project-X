import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';

const squash = (text) => String(text).toLowerCase().replace(/[\s·\-_.]+/g, '');

// A filter you can type into: it narrows the list as you type ("csen 7", "algorithms") instead of making
// you scroll a long dropdown. `value` is the chosen option's value ('' = nothing chosen).
export default function TypeaheadFilter({ label, value, options, onChange, placeholder, emptyText = 'Nothing matches' }) {
  const listId = useId();
  const wrapRef = useRef(null);
  const selected = options.find((option) => option.value === value) || null;
  const [text, setText] = useState(selected?.label || '');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);

  // Keep the text in step when the filter is cleared or changed from outside.
  useEffect(() => {
    setText(selected?.label || '');
  }, [selected?.label, value]);

  useEffect(() => {
    const close = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) {
        setOpen(false);
        setText(selected?.label || '');
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [selected?.label]);

  const matches = useMemo(() => {
    const needle = squash(text);
    if (!needle || (selected && text === selected.label)) return options;
    return options.filter((option) => squash(`${option.label} ${option.value}`).includes(needle));
  }, [options, text, selected]);

  const choose = (option) => {
    onChange(option ? option.value : '');
    setText(option ? option.label : '');
    setOpen(false);
  };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setHighlight((n) => Math.min(matches.length - 1, n + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight((n) => Math.max(0, n - 1));
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (matches[highlight]) choose(matches[highlight]);
    } else if (event.key === 'Escape') {
      setOpen(false);
      setText(selected?.label || '');
    }
  };

  return (
    <div className="room-filter-field library-typeahead" ref={wrapRef}>
      <span>{label}</span>
      <div className="room-search-input">
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={label}
          placeholder={placeholder}
          value={text}
          autoComplete="off"
          onFocus={(event) => { setOpen(true); event.target.select(); }}
          onKeyDown={onKeyDown}
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            setOpen(true);
            setHighlight(0);
            if (!next.trim()) onChange('');
          }}
        />
        {value ? (
          <button type="button" className="library-typeahead-clear" aria-label={`Clear ${label.toLowerCase()}`} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(null)}>
            <X size={14} />
          </button>
        ) : (
          <ChevronDown size={14} className="library-typeahead-chevron" aria-hidden="true" />
        )}
      </div>
      {open && (
        <ul className="library-typeahead-list" id={listId} role="listbox">
          {matches.length === 0 && <li className="library-typeahead-empty">{emptyText}</li>}
          {matches.map((option, index) => (
            <li
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              className={`${index === highlight ? 'is-active' : ''} ${option.value === value ? 'is-selected' : ''}`}
              onMouseEnter={() => setHighlight(index)}
              onMouseDown={(event) => { event.preventDefault(); choose(option); }}
            >
              <b>{option.value}</b>
              {option.detail && <span>{option.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
