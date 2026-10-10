import React, { useEffect, useState } from 'react';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { request } from '../api.js';

const initials = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
const roleLabel = (role) => ({ ADMINISTRATOR: 'Administrator', COORDINATOR: 'Coordinator', ADVISOR: 'Advisor', ADVISING_STUDENT: 'Advising Student', NORMAL_STUDENT: 'Normal Student' })[role] || role;

export default function StaffDirectory({ setToast }) {
  const [staff, setStaff] = useState([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState('');
  const [staffRoleFilter, setStaffRoleFilter] = useState('');

  const loadStaff = async () => {
    setStaffLoading(true);
    setStaffError('');
    try {
      const data = await request(`/admin/staff${staffRoleFilter ? `?role=${staffRoleFilter}` : ''}`);
      setStaff(data.staff);
    } catch (e) {
      const message = `${e.message} ${e.hint}`.trim();
      setStaffError(message);
      setToast(message);
    } finally {
      setStaffLoading(false);
    }
  };

  useEffect(() => {
    loadStaff();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffRoleFilter]);

  const changeStaffAccount = async (staffUser) => {
    const accountStatus = staffUser.accountStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await request(`/admin/staff/${encodeURIComponent(staffUser.id)}/account-status`, { method: 'PATCH', body: { accountStatus } });
      setToast(`Staff account ${accountStatus === 'ACTIVE' ? 'activated' : 'deactivated'}.`);
      await loadStaff();
    } catch (e) {
      setToast(`${e.message} ${e.hint}`.trim());
    }
  };

  return (
    <section className="directory-section" aria-labelledby="staff-title">
      <div className="section-heading">
        <div>
          <div className="eyebrow">USER MANAGEMENT</div>
          <h2 id="staff-title">Staff directory<span className="title-period">.</span></h2>
          <p>Manage access for all staff accounts.</p>
        </div>
      </div>
      <div className="advisor-panel">
        <div className="advisor-panel-head">
          <div>
            <h3>All Staff Members</h3>
            <p>Review and toggle active login access.</p>
          </div>
          <div style={{ display: 'flex', gap: '15px', alignItems: 'center' }}>
            <label className="filter-select-wrap">
              <span className="sr-only">Filter by role</span>
              <select className="filter-select" value={staffRoleFilter} onChange={(e) => setStaffRoleFilter(e.target.value)}>
                <option value="">All roles</option>
                <option value="ADMINISTRATOR">Administrator</option>
                <option value="COORDINATOR">Coordinator</option>
                <option value="ADVISOR">Advisor</option>
              </select>
              <ChevronDown size={12} />
            </label>
            <span className="member-count">{staff.length} TOTAL</span>
          </div>
        </div>
        {staffError && (
          <div className="api-error" role="alert">
            <b>Could not load staff.</b>
            <span>{staffError}</span>
            <button className="text-button" onClick={loadStaff}>Retry</button>
          </div>
        )}
        {staffLoading ? (
          <div className="empty-state">Loading staff…</div>
        ) : (
          <div className="advisor-list">
            {staff.map((s) => (
              <article className="advisor-row" key={s.id}>
                <div className="advisor-identity">
                  <span className="advisor-avatar">{initials(s.fullName)}</span>
                  <span>
                    <b>{s.fullName}</b>
                    <small>{s.email}</small>
                  </span>
                </div>
                <div className="advisor-assigned" style={{ minWidth: '150px' }}>
                  <span>{roleLabel(s.role).toUpperCase()}</span>
                </div>
                <div className="advisor-assigned">
                  <span className={`account-label ${s.accountStatus === 'ACTIVE' ? 'active' : 'inactive'}`}>
                    <i />
                    {s.accountStatus === 'ACTIVE' ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <button
                  className={s.accountStatus === 'ACTIVE' ? 'remove-button' : 'btn-primary'}
                  onClick={() => changeStaffAccount(s)}
                >
                  {s.accountStatus === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                </button>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
