import React from 'react';
import { Search, SlidersHorizontal, ChevronDown, MoreHorizontal, ArrowRight, ShieldCheck, ArrowDownUp } from 'lucide-react';
import StudentAvatar from '../../components/shared/StudentAvatar';

export default function StudentsPage({
  query, setQuery,
  filters, setFilter, clearFilters,
  filteredStudents,
  students,
  selectedId, setSelectedId,
  role, setRole,
  setToast,
  dateLabel, timeLabel, workflowTone
}) {
  const allFilterOptions = [
    ['type','All types',['Normal','Advising']],
    ['advisor','All advisors', filters.activeAdvisors?.map((advisor) => advisor.name) || []],
    ['major','All majors',['MET','DMET']],
    ['semester','All semesters',['3','4','5','6','7','8']],
    ['workflow','All statuses',[...new Set(students.map((student) => student.workflow))]],
    ['account','All accounts',['Active','Inactive']],
    ['standing','All standings',['Good Academic Standing','Probation']],
    ['blocker','All steps',[...new Set(students.map((student) => student.blocker).filter((value) => value !== '—'))]],
  ];

  return (
    <section className="directory-section" aria-labelledby="directory-title">
      <div className="section-heading">
        <div>
          <div className="eyebrow">STUDENT SERVICES <span className="eyebrow-dot">·</span> FR-6—10</div>
          <h2 id="directory-title">Student directory<span className="title-period">.</span></h2>
          <p>Search the register, review the current workflow, and open a student's file.</p>
        </div>
        <div className="heading-actions">
          <label className="role-picker">
            <ShieldCheck size={14}/>
            <span>Viewing as</span>
            <select value={role} onChange={(event) => setRole(event.target.value)} aria-label="Preview permissions as role">
              <option>Administrator</option>
              <option>Coordinator</option>
            </select>
            <ChevronDown size={13}/>
          </label>
          <button className="subtle-button" onClick={() => setToast('Export will be available when the student API is connected.')}>
            <ArrowDownUp size={15}/>Export
          </button>
        </div>
      </div>
      <div className="directory-panel">
        <div className="directory-toolbar">
          <label className="search-input">
            <Search size={16}/>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, student ID, or GUC email" aria-label="Search students"/>
            <kbd>⌘ K</kbd>
          </label>
          <div className="toolbar-side">
            <span className="results-count">{filteredStudents.length} <span>results</span></span>
            <button className="filter-toggle" onClick={() => document.getElementById('filters')?.classList.toggle('expanded')}>
              <SlidersHorizontal size={15}/>Filters <ChevronDown size={13}/></button>
          </div>
        </div>
        <div className="filterbar" id="filters">
          <div className="filterbar-label">REFINE BY <span>{Object.values(filters).filter((value) => !value.startsWith('All ')).length || ''}</span></div>
          {allFilterOptions.slice(0,5).map(([key,label,options]) => (
            <label className="filter-select-wrap" key={key}>
              <span className="sr-only">Filter by {key}</span>
              <select className="filter-select" value={filters[key]} onChange={(event) => setFilter(key,event.target.value)}>
                <option>{label}</option>
                {options.map((option) => <option key={option}>{option}</option>)}
              </select>
              <ChevronDown size={12}/>
            </label>
          ))}
          <button className="more-filters" onClick={() => document.getElementById('extra-filters')?.classList.toggle('visible')}>More <MoreHorizontal size={15}/></button>
          <button className="clear-filters" onClick={clearFilters}>Clear</button>
        </div>
        <div id="extra-filters" className="extra-filters">
          {allFilterOptions.slice(5).map(([key,label,options]) => (
            <label className="filter-select-wrap" key={key}>
              <span className="sr-only">Filter by {key}</span>
              <select className="filter-select" value={filters[key]} onChange={(event) => setFilter(key,event.target.value)}>
                <option>{label}</option>
                {options.map((option) => <option key={option}>{option}</option>)}
              </select>
              <ChevronDown size={12}/>
            </label>
          ))}
        </div>
        <div className="student-table-wrap">
          <table className="student-table">
            <thead>
              <tr>
                <th>STUDENT</th><th>TYPE</th><th>MAJOR · SEM.</th><th>ASSIGNED ADVISOR</th><th>WORKFLOW STATUS</th><th>ACCOUNT</th><th>LAST UPDATE</th><th><span className="sr-only">Open student</span></th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.map((student) => (
                <tr key={student.id} onClick={() => setSelectedId(student.id)} tabIndex="0" onKeyDown={(event) => event.key === 'Enter' && setSelectedId(student.id)} className={selectedId === student.id ? 'row-selected' : ''}>
                  <td>
                    <div className="person-cell">
                      <StudentAvatar name={student.name} major={student.major} />
                      <span><b>{student.name}</b><small>{student.email}</small></span>
                    </div>
                  </td>
                  <td><span className={`type-label ${student.type.toLowerCase()}`}>{student.type}</span></td>
                  <td>{student.major} <span className="table-muted">·</span> {student.semester}</td>
                  <td>{student.advisor === '—' ? <span className="table-muted">Unassigned</span> : student.advisor}</td>
                  <td>
                    <span className={`workflow-label ${workflowTone(student.workflow)}`}><i/>{student.workflow}</span>
                    {student.blocker !== '—' && <small className="blocker-label">{student.blocker}</small>}
                  </td>
                  <td><span className={`account-label ${student.active ? 'active' : 'inactive'}`}><i/>{student.active ? 'Active' : 'Inactive'}</span></td>
                  <td>
                    <span className="date-label">{dateLabel(student.updated)}</span>
                    <small className="blocker-label">{timeLabel(student.updated)}</small>
                  </td>
                  <td>
                    <button className="row-open" aria-label={`Open ${student.name}`} onClick={(event) => {event.stopPropagation();setSelectedId(student.id);}}>
                      <ArrowRight size={15}/>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredStudents.length === 0 && (
            <div className="empty-state">
              <Search size={22}/>
              <b>No students match these filters</b>
              <span>Try another search or clear the filters.</span>
              <button className="text-button" onClick={clearFilters}>Clear filters</button>
            </div>
          )}
        </div>
        <div className="table-footer">
          <span>Showing {filteredStudents.length} of {students.length} fictional sample records</span>
          <div className="pagination">
            <button aria-label="Previous page" disabled><ChevronLeft size={15}/></button>
            <span>1 <i/> 1</span>
            <button aria-label="Next page" disabled><ChevronRight size={15}/></button>
          </div>
        </div>
      </div>
      <p className="status-disclaimer"><ShieldCheck size={14}/> Workflow statuses come from completed scheduling actions. Administrators can manage account access; student history is retained.</p>
    </section>
  );
}

function ChevronLeft({size}) { return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6"/></svg>; }
function ChevronRight({size}) { return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6"/></svg>; }
