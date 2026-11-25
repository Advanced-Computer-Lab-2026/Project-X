import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import React, { useState } from 'react';
import { X, Sliders, AlertCircle, Trash2 } from 'lucide-react';
import { updateOfferingStatus, deleteOffering } from './api.js';

const STATUSES = ['Open', 'Closed', 'Cancelled', 'Draft'];

export default function OfferingStatusModal({ offering, staffList = [], onClose, onUpdated, onDeleted, onToast }) {
  const [status, setStatus] = useState(offering.status || 'Open');
  const [capacity, setCapacity] = useState(offering.capacity || 60);
  const [coordinatorId, setCoordinatorId] = useState(offering.coordinator?._id || offering.coordinator || '');
  const [instructors, setInstructors] = useState(offering.instructors?.map(i => i._id || i) || []);
  const [instructorNames, setInstructorNames] = useState(offering.instructorNames?.join(', ') || '');
  const [teachingAssistants, setTeachingAssistants] = useState(offering.teachingAssistants?.join(', ') || '');
  const [eligibleMajors, setEligibleMajors] = useState(offering.eligibleMajors?.join(', ') || '');
  const [eligibleSemesters, setEligibleSemesters] = useState(offering.eligibleSemesters?.join(', ') || '');
  const [notes, setNotes] = useState(offering.notes || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [errorHint, setErrorHint] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleSave = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setErrorHint(null);
    try {
      const res = await updateOfferingStatus(offering._id, {
        status,
        capacity: Number(capacity),
        coordinatorId: coordinatorId || null,
        instructors: instructors.length > 0 ? instructors : undefined,
        instructorNames: instructorNames.split(',').map(name => name.trim()).filter(Boolean),
        teachingAssistants: teachingAssistants.split(',').map(m => m.trim()).filter(Boolean),
        eligibleMajors: eligibleMajors.split(',').map(m => m.trim()).filter(Boolean),
        eligibleSemesters: eligibleSemesters.split(',').map(s => Number(s.trim())).filter(Boolean),
        notes,
      });
      onUpdated(res.data);
      onToast?.('success', `Offering status updated to ${status}.`);
      onClose();
    } catch (err) {
      const msg = err.message || 'Failed to update offering status.';
      setError(msg);
      setErrorHint(err.hint || null);
      onToast?.('error', msg, err.hint);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    setLoading(true);
    setError(null);
    setErrorHint(null);
    try {
      await deleteOffering(offering._id);
      onDeleted(offering._id);
      onToast?.('success', 'Course offering deleted successfully.');
      onClose();
    } catch (err) {
      const msg = err.message || 'Failed to delete course offering.';
      setError(msg);
      setErrorHint(err.hint || null);
      onToast?.('error', msg, err.hint);
    } finally {
      setLoading(false);
    }
  };

  return (
    <WorkspacePage title="OfferingStatus" label="Course offerings" onBack={onClose}>
      <div className="page-form offering-form">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          <X size={17} />
        </button>

        <div className="modal-icon">
          <Sliders size={18} />
        </div>
        <div className="eyebrow">COURSE OFFERING MANAGEMENT · FR-27</div>
        <h2>Edit Offering &amp; Status</h2>
        <p style={{ marginBottom: '1.25rem' }}>
          Update status, overall seat capacity, assigned coordinator, and notes for <b>{offering.course?.code}</b>.
        </p>

        {error && (
          <div className="field-hint" style={{ color: '#ef4444', marginBottom: '1rem', display: 'flex', flexDirection: 'column', gap: '4px', background: 'rgba(239, 68, 68, 0.08)', padding: '10px 12px', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.2)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
              <AlertCircle size={15} />
              <span>{error}</span>
            </div>
            {errorHint && <span style={{ fontSize: '0.8rem', opacity: 0.9 }}>Hint: {errorHint}</span>}
          </div>
        )}

        <form onSubmit={handleSave}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.5rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label className="field-label">Offering Status (FR-27)</label>
                <select aria-label="Offering Status (FR-27)"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                >
                  <option value="Open">Open (Published)</option>
                  <option value="Draft">Draft (Unpublished)</option>
                  <option value="Closed">Closed</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
                <div style={{ fontSize: '0.75rem', marginTop: '4px', opacity: 0.75 }}>
                  {status === 'Open'
                    ? 'Published: Visible in student schedules and registration.'
                    : status === 'Draft'
                    ? 'Unpublished: Hidden from schedules and graduation plans.'
                    : `${status} status.`}
                </div>
              </div>

              <div>
                <label className="field-label">Total Student Capacity</label>
                <input aria-label="Total Student Capacity"
                  type="number"
                  min="1"
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                  required
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                />
              </div>
            </div>

            <div>
              <label className="field-label">Course Coordinator</label>
              <select aria-label="Course Coordinator"
                value={coordinatorId}
                onChange={(e) => setCoordinatorId(e.target.value)}
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
              >
                <option value="">— None assigned —</option>
                {staffList.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.fullName || s.email} ({s.role})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label className="field-label">Other Instructors</label>
                <select aria-label="Other Instructors"
                  multiple
                  value={instructors}
                  onChange={(e) => setInstructors(Array.from(e.target.selectedOptions, option => option.value))}
                  style={{ width: '100%', height: '56px', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                >
                  {staffList.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.fullName || s.email}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="field-label">Teaching Assistants (comma separated)</label>
                <textarea aria-label="Teaching Assistants (comma separated)"
                  rows="2"
                  value={teachingAssistants}
                  onChange={(e) => setTeachingAssistants(e.target.value)}
                  placeholder="e.g. TA Ahmed, TA Sara"
                  style={{ width: '100%', height: '56px', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                />
              </div>
            </div>

            <div>
              <label className="field-label" htmlFor="edit-offering-instructor-names">Additional instructor names (comma separated)</label>
              <input id="edit-offering-instructor-names" value={instructorNames} onChange={(e) => setInstructorNames(e.target.value)}
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}/>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label className="field-label">Eligible Majors (comma separated)</label>
                <input aria-label="Eligible Majors (comma separated)"
                  type="text"
                  value={eligibleMajors}
                  onChange={(e) => setEligibleMajors(e.target.value)}
                  placeholder="e.g. CS, IT"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                />
              </div>

              <div>
                <label className="field-label">Eligible Semesters (comma separated)</label>
                <input aria-label="Eligible Semesters (comma separated)"
                  type="text"
                  value={eligibleSemesters}
                  onChange={(e) => setEligibleSemesters(e.target.value)}
                  placeholder="e.g. 1, 2, 3"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                />
              </div>
            </div>

            <div>
              <label className="field-label">Coordinator Notes / Advising Remarks</label>
              <textarea aria-label="Coordinator Notes / Advising Remarks"
                rows="2"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes regarding this offering..."
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            {confirmDelete ? (
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <span style={{ fontSize: '0.8rem', color: '#ef4444' }}>Confirm delete?</span>
                <button type="button" className="danger-button" onClick={handleDelete} disabled={loading} style={{ padding: '4px 10px', fontSize: '0.8rem' }}>
                  Yes, Delete
                </button>
                <button type="button" className="subtle-button" onClick={() => setConfirmDelete(false)} style={{ padding: '4px 8px', fontSize: '0.8rem' }}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                style={{ background: 'transparent', border: 'none', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', fontSize: '0.85rem' }}
              >
                <Trash2 size={15} /> Delete Offering
              </button>
            )}

            <div style={{ display: 'flex', gap: '10px' }}>
              <button type="button" className="subtle-button" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={loading}>
                {loading ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </WorkspacePage>
  );
}
