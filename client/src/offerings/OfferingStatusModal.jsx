import React, { useState } from 'react';
import { X, Sliders, AlertCircle, Trash2 } from 'lucide-react';
import { updateOfferingStatus, deleteOffering } from './api.js';

const STATUSES = ['Open', 'Closed', 'Cancelled', 'Draft'];

export default function OfferingStatusModal({ offering, staffList = [], onClose, onUpdated, onDeleted }) {
  const [status, setStatus] = useState(offering.status || 'Open');
  const [capacity, setCapacity] = useState(offering.capacity || 60);
  const [coordinatorId, setCoordinatorId] = useState(offering.coordinator?._id || offering.coordinator || '');
  const [notes, setNotes] = useState(offering.notes || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleSave = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await updateOfferingStatus(offering._id, {
        status,
        capacity: Number(capacity),
        coordinatorId: coordinatorId || null,
        notes,
      });
      onUpdated(res.data);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to update offering status.');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    setLoading(true);
    setError(null);
    try {
      await deleteOffering(offering._id);
      onDeleted(offering._id);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to delete course offering.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: '540px', width: '92%' }}>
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
          <div className="field-hint" style={{ color: '#ef4444', marginBottom: '1rem', display: 'flex', gap: '6px' }}>
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSave}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.5rem' }}>
            <div>
              <label className="field-label">Offering Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label">Total Student Capacity</label>
              <input
                type="number"
                min="1"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                required
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
              />
            </div>

            <div>
              <label className="field-label">Course Coordinator</label>
              <select
                value={coordinatorId}
                onChange={(e) => setCoordinatorId(e.target.value)}
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
              >
                <option value="">— None assigned —</option>
                {staffList.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.fullName || s.email} ({s.role})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label">Coordinator Notes / Advising Remarks</label>
              <textarea
                rows="3"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes regarding this offering..."
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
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
    </div>
  );
}
