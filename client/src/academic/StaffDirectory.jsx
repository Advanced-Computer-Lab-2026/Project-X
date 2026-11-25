import DataTable from '../components/ui/DataTable.jsx';
import React, { useEffect, useState } from 'react';
import { request } from '../api.js';

export default function StaffDirectory() {
  const [staff, setStaff] = useState([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    request('/academic-meta/staff', { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setStaff(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(`${failure.message} ${failure.hint || ''}`.trim()); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);
  return <section className="directory-section"><div className="section-heading"><div><h2>Staff directory<span className="title-period">.</span></h2><p>Staff accounts available in Academic Services.</p></div></div>
    {error && <div className="api-error" role="alert"><span>{error}</span><button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div>}
    <div className="directory-panel"><div className="student-table-wrap"><DataTable className="student-table"><thead><tr><th>NAME</th><th>GUC EMAIL</th><th>ROLE</th><th>ACCOUNT STATUS</th></tr></thead><tbody>{staff.map((member) => <tr key={member._id}><td>{member.fullName}</td><td>{member.email}</td><td>{member.role.replaceAll('_', ' ')}</td><td>{member.accountStatus}</td></tr>)}</tbody></DataTable></div>{loading ? <div className="empty-state" role="status">Loading staff…</div> : !error && staff.length === 0 && <div className="empty-state">No staff accounts available.</div>}</div>
  </section>;
}
