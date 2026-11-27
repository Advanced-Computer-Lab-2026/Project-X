import React from 'react';
import { Search, X } from 'lucide-react';
import FilterBy from './FilterBy.jsx';

// Pages own the values and queries; this component only arranges the controls.
export default function FilterToolbar({ search, definitions, filters, onChange, onClear, count, countLabel = 'results', termId, context, actions, label = 'Search and filter results' }) {
  return <div className="directory-toolbar filter-toolbar" aria-label={label}>
    {search && <label className="search-input">
      <Search size={18} aria-hidden="true"/>
      <input type="search" aria-label={search.label} placeholder={search.placeholder || search.label} value={search.value} maxLength={search.maxLength} onChange={event => search.onChange(event.target.value)}/>
      {search.value && <button type="button" aria-label="Clear search" onClick={() => (search.onClear || search.onChange)('')}><X size={14}/></button>}
    </label>}
    {context && <div className="filter-toolbar-context">{context}</div>}
    <FilterBy definitions={definitions} filters={filters} onChange={onChange} onClear={onClear} query={search?.value || ''} termId={termId}/>
    {count !== undefined && <span className="results-count" role="status">{count} <span>{countLabel}</span></span>}
    {actions}
  </div>;
}
