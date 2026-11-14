import React, { useEffect, useState, useMemo } from 'react';
import {
  Search, Plus, SlidersHorizontal, BookOpen, Clock, Users, MapPin,
  CheckCircle, XCircle, AlertCircle, RefreshCw, ChevronDown, Edit3, ArrowLeft, ArrowRight, X,
  Globe, Archive, Copy
} from 'lucide-react';
import {
  getCourseOfferings,
  getAcademicMeta,
  publishTermOfferings,
  unpublishTermOfferings,
  updateOfferingStatus,
} from './api.js';
import SlotManagerModal from './SlotManagerModal.jsx';
import OfferingStatusModal from './OfferingStatusModal.jsx';
import CreateOfferingModal from './CreateOfferingModal.jsx';
import DuplicateOfferingsModal from './DuplicateOfferingsModal.jsx';

export default function CourseOfferings({ setToast }) {
  const [offerings, setOfferings] = useState([]);
  const [meta, setMeta] = useState({ courses: [], terms: [], staff: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filters (FR-26)
  const [query, setQuery] = useState('');
  const [termFilter, setTermFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [deptFilter, setDeptFilter] = useState('All');

  // Modals & Term Actions
  const [slotModalOffering, setSlotModalOffering] = useState(null);
  const [statusModalOffering, setStatusModalOffering] = useState(null);
  const [selectedOfferingId, setSelectedOfferingId] = useState(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [banner, setBanner] = useState(null);
  const [toastNotification, setToastNotification] = useState(null);

  useEffect(() => {
    if (!toastNotification) return undefined;
    const timer = setTimeout(() => setToastNotification(null), 6000);
    return () => clearTimeout(timer);
  }, [toastNotification]);

  const showToast = (type, message, hint) => {
    setToastNotification({ type, message, hint });
    if (typeof setToast === 'function') {
      setToast(`${message}${hint ? ` — ${hint}` : ''}`);
    }
  };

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

  const selectedOffering = filteredOfferings.find(o => o._id === selectedOfferingId);
  const selectedInstructors = [...new Set([
    ...(selectedOffering?.instructors || []).map(instructor => instructor.fullName || instructor.email || instructor),
    ...(selectedOffering?.instructorNames || []),
  ])];

  const handleUpdated = (updated) => {
    setOfferings((prev) => prev.map((o) => (o._id === updated._id ? updated : o)));
  };

  const handleCreated = (created) => {
    setOfferings((prev) => [created, ...prev]);
  };

  const handleDeleted = (id) => {
    setOfferings((prev) => prev.filter((o) => o._id !== id));
  };

  const selectedTerm = useMemo(() => {
    return meta.terms.find((t) => t._id === termFilter) || null;
  }, [meta.terms, termFilter]);

  const handlePublishTerm = (termId) => {
    setBanner(null);
    const term = meta.terms.find((t) => t._id === termId);
    setConfirmAction({
      type: 'publish',
      termId,
      termName: term?.name || 'Selected Term',
    });
  };

  const handleUnpublishTerm = (termId) => {
    setBanner(null);
    const term = meta.terms.find((t) => t._id === termId);
    setConfirmAction({
      type: 'unpublish',
      termId,
      termName: term?.name || 'Selected Term',
    });
  };

  const executeTermAction = async () => {
    if (!confirmAction) return;
    setActionLoading(true);
    setBanner(null);
    try {
      if (confirmAction.type === 'publish') {
        const res = await publishTermOfferings(confirmAction.termId);
        setBanner({ type: 'success', message: res.message });
        showToast('success', res.message);
      } else {
        const res = await unpublishTermOfferings(confirmAction.termId);
        setBanner({ type: 'success', message: res.message });
        showToast('success', res.message);
      }
      setConfirmAction(null);
      await fetchData();
    } catch (err) {
      const msg = err.message || 'Operation failed.';
      setBanner({
        type: 'error',
        message: msg,
        hint: err.hint,
        conflicts: err.conflicts,
      });
      showToast('error', msg, err.hint);
      setConfirmAction(null);
    } finally {
      setActionLoading(false);
    }
  };

  const handleQuickStatusToggle = async (offering, targetStatus) => {
    setActionLoading(true);
    setBanner(null);
    try {
      const res = await updateOfferingStatus(offering._id, { status: targetStatus });
      handleUpdated(res.data);
      const msg = `${offering.course?.code || 'Offering'} status changed to ${targetStatus === 'Open' ? 'Published (Open)' : 'Draft (Unpublished)'}.`;
      setBanner({
        type: 'success',
        message: msg,
      });
      showToast('success', msg);
    } catch (err) {
      const msg = err.message || 'Failed to update offering status.';
      setBanner({
        type: 'error',
        message: msg,
        hint: err.hint,
      });
      showToast('error', msg, err.hint);
    } finally {
      setActionLoading(false);
    }
  };

  const statusTone = (status) => {
    switch (status) {
      case 'Open':
        return 'green';
      case 'Closed':
        return 'gold';
      case 'Cancelled':
        return 'red';
      case 'Draft':
        return 'gray';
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
          <button className="subtle-button" onClick={() => setDuplicateModalOpen(true)} title="Copy offerings from a previous Winter, Spring or Summer term">
            <Copy size={15} /> Duplicate Term
          </button>
          <button className="btn-primary" onClick={() => setCreateModalOpen(true)}>
            <Plus size={16} /> New Offering
          </button>
        </div>
      </div>

      <div className="directory-panel">
        {/* Action / Error Banner (FR-27) */}
        {banner && (
          <div
            style={{
              marginBottom: '1rem',
              padding: '12px 16px',
              borderRadius: '8px',
              border: banner.type === 'error' ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid rgba(16, 185, 129, 0.3)',
              backgroundColor: banner.type === 'error' ? 'rgba(239, 68, 68, 0.08)' : 'rgba(16, 185, 129, 0.08)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, color: banner.type === 'error' ? '#ef4444' : '#10b981' }}>
                {banner.type === 'error' ? <AlertCircle size={17} /> : <CheckCircle size={17} />}
                <span>{banner.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setBanner(null)}
                style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', opacity: 0.7 }}
                aria-label="Dismiss banner"
              >
                <X size={15} />
              </button>
            </div>
            {banner.hint && (
              <div style={{ fontSize: '0.85rem', opacity: 0.9, paddingLeft: '25px' }}>
                <b>Action needed:</b> {banner.hint}
              </div>
            )}
            {banner.conflicts?.length > 0 && (
              <div style={{ paddingLeft: '25px', marginTop: '4px', fontSize: '0.8rem' }}>
                <ul style={{ margin: 0, paddingLeft: '18px' }}>
                  {banner.conflicts.map((c, idx) => (
                    <li key={idx}>
                      <b>{c.courseCode}</b>: {c.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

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

        {/* Filters (FR-26) & Term Actions (FR-27) */}
        <div className="filterbar" style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="filter-select-wrap">
            <span className="sr-only">Filter by Academic Term</span>
            <select
              className="filter-select"
              value={termFilter}
              onChange={(e) => {
                setTermFilter(e.target.value);
                setBanner(null);
              }}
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
              <option value="Open">Published (Open)</option>
              <option value="Draft">Draft (Unpublished)</option>
              <option value="Closed">Closed</option>
              <option value="Cancelled">Cancelled</option>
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

          {/* FR-27: Term Publish / Unpublish Actions */}
          {termFilter !== 'All' && selectedTerm && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginLeft: 'auto' }}>
              <button
                type="button"
                className="subtle-button"
                style={{ padding: '6px 11px', fontSize: '0.8rem', color: '#10b981', borderColor: 'rgba(16, 185, 129, 0.4)' }}
                onClick={() => handlePublishTerm(termFilter)}
                disabled={actionLoading}
                title={`Publish all offerings for ${selectedTerm.name}`}
              >
                <Globe size={13} style={{ marginRight: '5px' }} />
                Publish Term
              </button>
              <button
                type="button"
                className="subtle-button"
                style={{ padding: '6px 11px', fontSize: '0.8rem', color: '#f59e0b', borderColor: 'rgba(245, 158, 11, 0.4)' }}
                onClick={() => handleUnpublishTerm(termFilter)}
                disabled={actionLoading}
                title={`Unpublish all offerings for ${selectedTerm.name}`}
              >
                <Archive size={13} style={{ marginRight: '5px' }} />
                Unpublish Term
              </button>
            </div>
          )}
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
                    <tr 
                      key={offering._id}
                      onClick={() => setSelectedOfferingId(offering._id)}
                      tabIndex="0"
                      className={selectedOfferingId === offering._id ? 'row-selected' : ''}
                      style={{ cursor: 'pointer' }}
                    >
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
                        <span className={`workflow-label ${statusTone(offering.status)}`} title={offering.status === 'Open' ? 'Published offering' : offering.status === 'Draft' ? 'Draft offering' : offering.status}>
                          <i />
                          {offering.status === 'Open' ? 'Published' : offering.status === 'Draft' ? 'Draft' : offering.status}
                        </span>
                      </td>

                      <td>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            className="subtle-button"
                            style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                            onClick={(e) => { e.stopPropagation(); setSlotModalOffering(offering); }}
                            title="Manage schedule slots & capacity"
                          >
                            <Clock size={13} style={{ marginRight: '4px' }} /> Slots
                          </button>
                          <button
                            type="button"
                            className="subtle-button"
                            style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                            onClick={(e) => { e.stopPropagation(); setStatusModalOffering(offering); }}
                            title="Edit status & details"
                          >
                            <Edit3 size={13} style={{ marginRight: '4px' }} /> Edit
                          </button>
                          <button className="row-open" aria-label={`Open ${offering.course?.code}`} onClick={(e) => { e.stopPropagation(); setSelectedOfferingId(offering._id); }}>
                            <ArrowRight size={15} />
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
          staff={meta.staff}
          onClose={() => setSlotModalOffering(null)}
          onSaved={handleUpdated}
          onOpenDetails={() => {
            const current = slotModalOffering;
            setSlotModalOffering(null);
            setStatusModalOffering(current);
          }}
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
          onToast={showToast}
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

      {/* FR-24: Duplicate Offerings Modal */}
      {duplicateModalOpen && (
        <DuplicateOfferingsModal
          terms={meta.terms}
          onClose={() => setDuplicateModalOpen(false)}
          onDuplicated={(res) => {
            showToast('success', res.message, res.hint);
            fetchData();
          }}
        />
      )}

      {/* FR-27: Term Publish / Unpublish Confirmation Modal */}
      {confirmAction && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setConfirmAction(null)}>
          <div className="modal" style={{ maxWidth: '480px', width: '92%' }}>
            <button type="button" className="modal-close" onClick={() => setConfirmAction(null)} aria-label="Close">
              <X size={17} />
            </button>
            <div className="modal-icon">
              {confirmAction.type === 'publish' ? <Globe size={18} /> : <Archive size={18} />}
            </div>
            <div className="eyebrow">COURSE OFFERINGS · FR-27</div>
            <h2>{confirmAction.type === 'publish' ? 'Publish Term Offerings' : 'Unpublish Term Offerings'}</h2>
            <p style={{ marginTop: '0.5rem', marginBottom: '1.25rem' }}>
              {confirmAction.type === 'publish' ? (
                <>
                  Are you sure you want to <b>publish all course offerings</b> for <b>{confirmAction.termName}</b>?
                  <br /><br />
                  Published offerings (status: Open) become visible in schedule creation, graduation planning, and student registration.
                </>
              ) : (
                <>
                  Are you sure you want to <b>unpublish all course offerings</b> for <b>{confirmAction.termName}</b>?
                  <br /><br />
                  Offerings will be moved to <b>Draft</b>. Offerings linked to active student schedules or enrolled students will be protected and will block this action.
                </>
              )}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" className="subtle-button" onClick={() => setConfirmAction(null)} disabled={actionLoading}>
                Cancel
              </button>
              <button
                type="button"
                className={confirmAction.type === 'publish' ? 'btn-primary' : 'danger-button'}
                style={confirmAction.type === 'publish' ? { backgroundColor: '#10b981' } : {}}
                onClick={executeTermAction}
                disabled={actionLoading}
              >
                {actionLoading ? 'Processing...' : confirmAction.type === 'publish' ? 'Yes, Publish Term' : 'Yes, Unpublish Term'}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedOffering && (
        <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setSelectedOfferingId(null)}>
          <aside className="student-drawer" aria-label={`${selectedOffering.course?.code} details`}>
            <div className="drawer-top">
              <button className="back-button" onClick={() => setSelectedOfferingId(null)}>
                <ArrowLeft size={15} />Offerings
              </button>
              <button className="icon-button" aria-label="Close details" onClick={() => setSelectedOfferingId(null)}>
                <X size={17} />
              </button>
            </div>
            
            <div className="drawer-profile">
              <div className="profile-cover">
                <span className="profile-coordinate">COURSE OFFERING DETAILS</span>
                <div className="profile-watermark">{selectedOffering.course?.major || 'MET'}</div>
              </div>
              <div className="profile-main">
                <span className="profile-avatar">{selectedOffering.course?.code?.slice(0, 2) || 'CR'}</span>
                <div className="profile-heading">
                  <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {selectedOffering.academicTerm?.name?.toUpperCase()}
                    <span style={{ 
                      margin: 0, 
                      padding: '2px 10px', 
                      borderRadius: '16px', 
                      fontSize: '0.7rem', 
                      fontWeight: 600,
                      textTransform: 'none',
                      letterSpacing: '0',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      backgroundColor: selectedOffering.status === 'Open' ? 'rgba(16, 185, 129, 0.15)' : selectedOffering.status === 'Closed' ? 'rgba(239, 68, 68, 0.15)' : selectedOffering.status === 'Draft' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(100, 116, 139, 0.15)',
                      color: selectedOffering.status === 'Open' ? '#10b981' : selectedOffering.status === 'Closed' ? '#ef4444' : selectedOffering.status === 'Draft' ? '#f59e0b' : '#64748b',
                      border: `1px solid ${selectedOffering.status === 'Open' ? 'rgba(16, 185, 129, 0.3)' : selectedOffering.status === 'Closed' ? 'rgba(239, 68, 68, 0.3)' : selectedOffering.status === 'Draft' ? 'rgba(245, 158, 11, 0.3)' : 'rgba(100, 116, 139, 0.3)'}`
                    }}>
                      <div style={{ 
                        width: '6px', height: '6px', borderRadius: '50%', 
                        backgroundColor: selectedOffering.status === 'Open' ? '#10b981' : selectedOffering.status === 'Closed' ? '#ef4444' : selectedOffering.status === 'Draft' ? '#f59e0b' : '#64748b' 
                      }} />
                      {selectedOffering.status}
                    </span>
                  </div>
                  <h2>{selectedOffering.course?.name}</h2>
                  <span className="course-code">{selectedOffering.course?.code}</span>
                </div>
              </div>
            </div>

            <div className="drawer-body">
              <div className="drawer-section-title">ELIGIBILITY & NOTES <span>01</span></div>
              <div className="detail-grid">
                <div>
                  <small>ELIGIBLE MAJORS</small>
                  <b>{selectedOffering.eligibleMajors?.length ? selectedOffering.eligibleMajors.join(', ') : <span className="table-muted">Any</span>}</b>
                </div>
                <div>
                  <small>ELIGIBLE SEMESTERS</small>
                  <b>{selectedOffering.eligibleSemesters?.length ? selectedOffering.eligibleSemesters.join(', ') : <span className="table-muted">Any</span>}</b>
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <small>NOTES</small>
                  <b>{selectedOffering.notes || <span className="table-muted">None</span>}</b>
                </div>
              </div>

              <div className="drawer-section-title spaced">TEACHING STAFF <span>02</span></div>
              <div className="detail-grid">
                <div>
                  <small>COORDINATOR</small>
                  <b>{selectedOffering.coordinator?.fullName || <span className="table-muted">Unassigned</span>}</b>
                </div>
                <div>
                  <small>INSTRUCTORS</small>
                  <b>{selectedInstructors.length ? selectedInstructors.join(', ') : <span className="table-muted">None</span>}</b>
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <small>TEACHING ASSISTANTS</small>
                  <b>{selectedOffering.teachingAssistants?.length ? selectedOffering.teachingAssistants.join(', ') : <span className="table-muted">None</span>}</b>
                </div>
              </div>

              <div className="drawer-section-title spaced">SCHEDULE SLOTS <span>03</span></div>
              <div className="workflow-card" style={{ overflowX: 'auto', padding: '0 10px' }}>
                {selectedOffering.scheduleSlots?.length > 0 ? (
                  <div style={{ minWidth: '450px' }}>
                    <table className="student-table" style={{ background: 'transparent', width: '100%' }}>
                      <thead>
                        <tr>
                          <th style={{ background: 'transparent', padding: '8px' }}>TYPE / GRP</th>
                          <th style={{ background: 'transparent', padding: '8px' }}>TIME</th>
                          <th style={{ background: 'transparent', padding: '8px' }}>ROOM</th>
                          <th style={{ background: 'transparent', padding: '8px' }}>INSTRUCTOR</th>
                          <th style={{ background: 'transparent', padding: '8px' }}>CAPACITY</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedOffering.scheduleSlots.map((s, idx) => (
                          <tr key={idx} style={{ background: 'transparent' }}>
                            <td style={{ padding: '8px', minWidth: '100px' }}><b>{s.type}</b><br/><small className="table-muted">Group: {s.group || 'All'}</small></td>
                            <td style={{ padding: '8px', minWidth: '100px' }}>{s.day}<br/><small className="table-muted">Period {s.period}</small></td>
                            <td style={{ padding: '8px', minWidth: '80px' }}>{s.location}</td>
                            <td style={{ padding: '8px', minWidth: '120px' }}>{s.instructor || <span className="table-muted">—</span>}</td>
                            <td style={{ padding: '8px', minWidth: '100px' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                <span>Max: {s.capacity || 0}</span>
                                <span className="table-muted">Enrolled: {s.enrolledCount || 0}</span>
                                <span style={{ color: (s.capacity || 0) - (s.enrolledCount || 0) <= 0 ? 'var(--danger)' : 'inherit' }}>
                                  Remaining: {(s.capacity || 0) - (s.enrolledCount || 0)}
                                </span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="empty-state" style={{ padding: '20px' }}>
                    <Clock size={20} />
                    <b>No slots defined</b>
                    <span>Click "Manage Slots" to define the schedule.</span>
                  </div>
                )}
              </div>
            </div>
            
            <div className="drawer-actions course-actions" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button className="subtle-button" onClick={() => { setSelectedOfferingId(null); setSlotModalOffering(selectedOffering); }}>Manage Slots</button>
              <button className="subtle-button" onClick={() => { setSelectedOfferingId(null); setStatusModalOffering(selectedOffering); }}>Edit Details</button>
              {selectedOffering.status === 'Draft' ? (
                <button
                  type="button"
                  className="subtle-button"
                  style={{ color: '#10b981', borderColor: 'rgba(16, 185, 129, 0.4)' }}
                  onClick={() => handleQuickStatusToggle(selectedOffering, 'Open')}
                  disabled={actionLoading}
                  title="Publish this course offering"
                >
                  <Globe size={13} style={{ marginRight: '4px' }} /> Publish Offering
                </button>
              ) : selectedOffering.status === 'Open' ? (
                <button
                  type="button"
                  className="subtle-button"
                  style={{ color: '#f59e0b', borderColor: 'rgba(245, 158, 11, 0.4)' }}
                  onClick={() => handleQuickStatusToggle(selectedOffering, 'Draft')}
                  disabled={actionLoading}
                  title="Unpublish this course offering"
                >
                  <Archive size={13} style={{ marginRight: '4px' }} /> Unpublish Offering
                </button>
              ) : null}
            </div>
          </aside>
        </div>
      )}

      {/* Floating Toast Notification (FR-27) */}
      {toastNotification && (
        <div
          className="toast"
          role="status"
          style={{
            position: 'fixed',
            right: '24px',
            bottom: '24px',
            zIndex: 9999,
            maxWidth: 'min(480px, calc(100vw - 36px))',
            backgroundColor: 'var(--surface, #1e293b)',
            border: toastNotification.type === 'error' ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid rgba(16, 185, 129, 0.4)',
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
            color: 'var(--ink, #fff)',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            padding: '12px 14px',
            borderRadius: '8px',
            animation: 'toast-in 0.25s ease both',
          }}
        >
          {toastNotification.type === 'error' ? (
            <AlertCircle size={18} color="#ef4444" style={{ flexShrink: 0, marginTop: '1px' }} />
          ) : (
            <CheckCircle size={18} color="#10b981" style={{ flexShrink: 0, marginTop: '1px' }} />
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', flex: 1, minWidth: 0 }}>
            <span style={{ fontWeight: 600, fontSize: '0.85rem', color: toastNotification.type === 'error' ? '#ef4444' : '#10b981' }}>
              {toastNotification.type === 'error' ? 'Action Blocked' : 'Success'}
            </span>
            <span style={{ fontSize: '0.8rem', lineHeight: 1.4 }}>{toastNotification.message}</span>
            {toastNotification.hint && (
              <span style={{ fontSize: '0.75rem', opacity: 0.9, color: 'var(--text-muted, #94a3b8)', lineHeight: 1.3 }}>
                💡 <b>Action needed:</b> {toastNotification.hint}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="Dismiss toast"
            onClick={() => setToastNotification(null)}
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', opacity: 0.6, padding: '2px', marginLeft: '6px' }}
          >
            <X size={15} />
          </button>
        </div>
      )}
    </section>
  );
}

