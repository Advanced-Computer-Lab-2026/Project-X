import React, { useEffect, useState, useMemo } from 'react';
import {
  Search, Plus, SlidersHorizontal, BookOpen, Clock, Users, MapPin,
  CheckCircle, XCircle, AlertCircle, RefreshCw, ChevronDown, Edit3
} from 'lucide-react';
import { getCourseOfferings, getAcademicMeta } from './api.js';
import SlotManagerModal from './SlotManagerModal.jsx';
import OfferingStatusModal from './OfferingStatusModal.jsx';
import CreateOfferingModal from './CreateOfferingModal.jsx';

export default function CourseOfferings() {
  const [offerings, setOfferings] = useState([]);
  const [meta, setMeta] = useState({ courses: [], terms: [], staff: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filters (FR-26)
  const [query, setQuery] = useState('');
  const [termFilter, setTermFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [deptFilter, setDeptFilter] = useState('All');

  // Modals
  const [slotModalOffering, setSlotModalOffering] = useState(null);
  const [statusModalOffering, setStatusModalOffering] = useState(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [offeringsRes, metaRes] = await Promise.all([
        getCourseOfferings({
          termId: termFilter !== 'All' ? termFilter : undefined,
          status: statusFilter !== 'All' ? statusFilter : undefined,
        }),
        getAcademicMeta(),
      ]);
      setOfferings(offeringsRes.data || []);
      setMeta(metaRes);
    } catch (err) {
      setError(err.message || 'Failed to load course offerings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [termFilter, statusFilter]);

  // Client filtering for department & search terms
  const filteredOfferings = useMemo(() => {
    return offerings.filter((o) => {
      const q = query.trim().toLowerCase();
      const code = o.course?.code?.toLowerCase() || '';
      const name = o.course?.name?.toLowerCase() || '';
      const coord = o.coordinator?.fullName?.toLowerCase() || '';
      const matchesQuery = !q || code.includes(q) || name.includes(q) || coord.includes(q);

      const matchesDept =
        deptFilter === 'All' ||
        (o.course?.major && o.course.major.toLowerCase() === deptFilter.toLowerCase());

      return matchesQuery && matchesDept;
    });
  }, [offerings, query, deptFilter]);

  const handleUpdated = (updated) => {
    setOfferings((prev) => prev.map((o) => (o._id === updated._id ? updated : o)));
  };

  const handleCreated = (created) => {
    setOfferings((prev) => [created, ...prev]);
  };

  const handleDeleted = (id) => {
    setOfferings((prev) => prev.filter((o) => o._id !== id));
  };

  const statusTone = (status) => {
    switch (status) {
      case 'Open':
        return 'green';
      case 'Closed':
        return 'gold';
      case 'Cancelled':
        return 'red';
      default:
        return 'gray';
    }
  };

  return (
    <section className="directory-section" aria-labelledby="offerings-title">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            COURSE OFFERING MANAGEMENT <span className="eyebrow-dot">·</span> FR-25—27
          </div>
          <h2 id="offerings-title">
            Course Offerings<span className="title-period">.</span>
          </h2>
          <p>
            Schedule weekly lectures, tutorials, and labs, adjust student capacities, and manage registration availability.
          </p>
        </div>
        <div className="heading-actions">
          <button className="subtle-button" onClick={fetchData} title="Refresh offerings">
            <RefreshCw size={15} /> Refresh
          </button>
          <button className="btn-primary" onClick={() => setCreateModalOpen(true)}>
            <Plus size={16} /> New Offering
          </button>
        </div>
      </div>

      <div className="directory-panel">
        {/* Toolbar & Search */}
        <div className="directory-toolbar">
          <label className="search-input">
            <Search size={16} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search course code, name, or coordinator..."
              aria-label="Search course offerings"
            />
          </label>
          <div className="toolbar-side">
            <span className="results-count">
              {filteredOfferings.length} <span>offerings</span>
            </span>
          </div>
        </div>

        {/* Filters (FR-26) */}
        <div className="filterbar" style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          <label className="filter-select-wrap">
            <span className="sr-only">Filter by Academic Term</span>
            <select
              className="filter-select"
              value={termFilter}
              onChange={(e) => setTermFilter(e.target.value)}
            >
              <option value="All">All Terms</option>
              {meta.terms.map((t) => (
                <option key={t._id} value={t._id}>
                  {t.name}
                </option>
              ))}
            </select>
            <ChevronDown size={12} />
          </label>

          <label className="filter-select-wrap">
            <span className="sr-only">Filter by Status</span>
            <select
              className="filter-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="All">All Statuses</option>
              <option value="Open">Open</option>
              <option value="Closed">Closed</option>
              <option value="Cancelled">Cancelled</option>
              <option value="Draft">Draft</option>
            </select>
            <ChevronDown size={12} />
          </label>

          <label className="filter-select-wrap">
            <span className="sr-only">Filter by Department</span>
            <select
              className="filter-select"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
            >
              <option value="All">All Departments</option>
              <option value="MET">MET</option>
              <option value="DMET">DMET</option>
              <option value="IET">IET</option>
            </select>
            <ChevronDown size={12} />
          </label>
        </div>

        {/* Table view */}
        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem', opacity: 0.7 }}>
            Loading course offerings...
          </div>
        ) : error ? (
          <div className="empty-state">
            <AlertCircle size={24} color="#ef4444" />
            <b>Could not load offerings</b>
            <span>{error}</span>
            <button className="text-button" onClick={fetchData}>
              Try again
            </button>
          </div>
        ) : filteredOfferings.length === 0 ? (
          <div className="empty-state">
            <BookOpen size={24} />
            <b>No course offerings found</b>
            <span>Create a new offering or change your filter criteria.</span>
          </div>
        ) : (
          <div className="student-table-wrap">
            <table className="student-table">
              <thead>
                <tr>
                  <th>COURSE</th>
                  <th>TERM</th>
                  <th>CAPACITY</th>
                  <th>SCHEDULE SLOTS (FR-25)</th>
                  <th>COORDINATOR</th>
                  <th>STATUS (FR-27)</th>
                  <th>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {filteredOfferings.map((offering) => {
                  const slots = offering.scheduleSlots || [];
                  const enrolled = offering.enrolledCount || 0;
                  const cap = offering.capacity || 0;
                  const percent = cap > 0 ? Math.min(100, Math.round((enrolled / cap) * 100)) : 0;

                  return (
                    <tr key={offering._id}>
                      <td>
                        <div className="person-cell">
                          <span className={`student-avatar avatar-${offering.course?.major?.toLowerCase() || 'met'}`}>
                            {offering.course?.code?.slice(0, 4) || 'CRS'}
                          </span>
                          <span>
                            <b>{offering.course?.code}</b>
                            <small>{offering.course?.name}</small>
                          </span>
                        </div>
                      </td>

                      <td>
                        <span style={{ fontSize: '0.85rem', fontWeight: 500 }}>
                          {offering.academicTerm?.name || '—'}
                        </span>
                      </td>

                      <td>
                        <div>
                          <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                            {enrolled} / {cap}
                          </span>
                          <div
                            style={{
                              width: '70px',
                              height: '4px',
                              background: 'var(--border-color)',
                              borderRadius: '2px',
                              marginTop: '4px',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                width: `${percent}%`,
                                height: '100%',
                                background: percent >= 90 ? '#ef4444' : 'var(--accent-color, #3b82f6)',
                              }}
                            />
                          </div>
                        </div>
                      </td>

                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                            {slots.length} assigned slot{slots.length === 1 ? '' : 's'}
                          </span>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            {slots.slice(0, 3).map((s, idx) => (
                              <span
                                key={idx}
                                style={{
                                  fontSize: '0.7rem',
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  background: 'var(--surface-subtle)',
                                  border: '1px solid var(--border-color)',
                                }}
                              >
                                {s.type[0]}: {s.day.slice(0, 3)} P{s.period} ({s.location})
                              </span>
                            ))}
                            {slots.length > 3 && (
                              <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>
                                +{slots.length - 3} more
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td>
                        <span style={{ fontSize: '0.85rem' }}>
                          {offering.coordinator?.fullName || <span className="table-muted">Unassigned</span>}
                        </span>
                      </td>

                      <td>
                        <span className={`workflow-label ${statusTone(offering.status)}`}>
                          <i />
                          {offering.status}
                        </span>
                      </td>

                      <td>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            className="subtle-button"
                            style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                            onClick={() => setSlotModalOffering(offering)}
                            title="Manage schedule slots & capacity"
                          >
                            <Clock size={13} style={{ marginRight: '4px' }} /> Slots
                          </button>
                          <button
                            type="button"
                            className="subtle-button"
                            style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                            onClick={() => setStatusModalOffering(offering)}
                            title="Edit status & details"
                          >
                            <Edit3 size={13} style={{ marginRight: '4px' }} /> Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* FR-25: Slots Management Modal */}
      {slotModalOffering && (
        <SlotManagerModal
          offering={slotModalOffering}
          onClose={() => setSlotModalOffering(null)}
          onSaved={handleUpdated}
        />
      )}

      {/* FR-27: Status & Details Edit Modal */}
      {statusModalOffering && (
        <OfferingStatusModal
          offering={statusModalOffering}
          staffList={meta.staff}
          onClose={() => setStatusModalOffering(null)}
          onUpdated={handleUpdated}
          onDeleted={handleDeleted}
        />
      )}

      {/* FR-22: Create Offering Modal */}
      {createModalOpen && (
        <CreateOfferingModal
          courses={meta.courses}
          terms={meta.terms}
          staff={meta.staff}
          onClose={() => setCreateModalOpen(false)}
          onCreated={handleCreated}
        />
      )}
    </section>
  );
}
