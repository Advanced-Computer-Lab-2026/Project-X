import FilterToolbar from '../components/FilterToolbar.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { request } from '../api.js';
import './staff-directory.css';

export default function StaffDirectory() {
  const [staff, setStaff] = useState([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const panelRef = useRef(null);
  const [query, setQuery] = useState(''), [filters, setFilters] = useState({ role: '', status: '' });
  const visibleStaff = staff.filter(member => (!filters.role || member.role === filters.role) && (!filters.status || member.accountStatus === filters.status) && (!query.trim() || [member.fullName, member.email].some(value => value?.toLowerCase().includes(query.trim().toLowerCase()))));
  const [pageSize, setPageSize] = useState(10);
  useLayoutEffect(() => {
    const fitRows = () => {
      const top = panelRef.current.getBoundingClientRect().top + window.scrollY;
      // Reserve space for the column headings, pagination, and bottom gutter.
      setPageSize(Math.max(10, Math.floor((window.innerHeight - top - 126) / 48)));
    };
    fitRows();
    window.addEventListener('resize', fitRows);
    return () => window.removeEventListener('resize', fitRows);
  }, []);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    request('/academic-meta/staff', { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setStaff(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(`${failure.message} ${failure.hint || ''}`.trim()); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);
  return <section className="directory-section academic-staff-directory"><div className="section-heading"><div><h2>Staff directory<span className="title-period">.</span></h2><p>Staff accounts available in Academic Services.</p></div></div>
    {error && <div className="api-error" role="alert"><span>{error}</span><button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div>}
    <div className="directory-panel" ref={panelRef}><FilterToolbar
      search={{ value: query, onChange: setQuery, label: 'Search staff', placeholder: 'Search staff name or GUC email' }}
      definitions={[
        { key: 'role', label: 'Role', emptyLabel: 'All roles', options: [...new Set(staff.map(member => member.role))].sort().map(role => ({ value: role, label: role.replaceAll('_', ' ') })) },
        { key: 'status', label: 'Account status', emptyLabel: 'All accounts', options: [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }] },
      ]} filters={filters} onChange={(key, value) => setFilters(current => ({ ...current, [key]: value }))}
      onClear={() => { setQuery(''); setFilters({ role: '', status: '' }); }} count={loading ? '…' : visibleStaff.length} countLabel="staff"/>
      <div className="student-table-wrap"><DataTable className="student-table" pageSize={pageSize}><thead><tr><th scope="col">NAME</th><th scope="col">GUC EMAIL</th><th scope="col">ROLE</th><th scope="col">ACCOUNT STATUS</th></tr></thead><tbody>{visibleStaff.map((member) => <tr key={member._id}><td>{member.fullName}</td><td>{member.email}</td><td>{member.role.replaceAll('_', ' ')}</td><td>{member.accountStatus}</td></tr>)}</tbody></DataTable></div>{loading ? <div className="empty-state" role="status">Loading staff…</div> : !error && visibleStaff.length === 0 && <div className="empty-state">No staff accounts match.</div>}</div>
  </section>;
}
