import React, { useState } from 'react';
import { Plus, Trash2, X, Clock, MapPin, Users, Calendar, AlertCircle } from 'lucide-react';
import { updateOfferingSlots } from './api.js';

const DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
const TYPES = ['Lecture', 'Tutorial', 'Lab'];
const PERIODS = [1, 2, 3, 4, 5];

export default function SlotManagerModal({ offering, onClose, onSaved }) {
  const [capacity, setCapacity] = useState(offering.capacity || 60);
  const [slots, setSlots] = useState(offering.scheduleSlots || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const addSlot = () => {
    setSlots([
      ...slots,
      {
        type: 'Tutorial',
        day: 'Sunday',
        period: 1,
        location: 'C7.218',
        group: 'T11',
        instructor: '',
        capacity: 30,
        enrolledCount: 0,
        startTime: '08:15',
        endTime: '09:45',
      },
    ]);
  };

  const updateSlot = (index, field, value) => {
    const updated = [...slots];
    updated[index] = {
      ...updated[index],
      [field]: field === 'period' || field === 'capacity' ? Number(value) : value,
    };
    setSlots(updated);
  };

  const removeSlot = (index) => {
    setSlots(slots.filter((_, i) => i !== index));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await updateOfferingSlots(offering._id, {
        scheduleSlots: slots,
        capacity: Number(capacity),
      });
      onSaved(res.data);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to save schedule slots.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: '980px', width: '96%' }}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          <X size={17} />
        </button>

        <div className="modal-icon">
          <Clock size={18} />
        </div>
        <div className="eyebrow">COURSE OFFERING SCHEDULE · FR-25</div>
        <h2>
          {offering.course?.code} — Schedule Slots &amp; Capacities
        </h2>
        <p style={{ marginBottom: '1.25rem' }}>
          Define lecture, tutorial, and lab slots, assign teaching rooms, tutorial groups, and seat capacities.
        </p>

        {error && (
          <div className="field-hint" style={{ color: '#ef4444', marginBottom: '1rem', display: 'flex', gap: '6px' }}>
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSave}>
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', marginBottom: '1.5rem', background: 'var(--surface-subtle)', padding: '0.85rem 1rem', borderRadius: '8px' }}>
            <label style={{ fontSize: '0.85rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Users size={15} /> Total Offering Capacity:
            </label>
            <input
              type="number"
              min="1"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              required
              style={{
                width: '100px',
                padding: '6px 10px',
                background: 'var(--bg-main)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                color: 'inherit',
              }}
            />
            <span style={{ fontSize: '0.8rem', opacity: 0.7 }}>
              (Enrolled: {offering.enrolledCount || 0} students)
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
            <h3 style={{ fontSize: '0.95rem', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Calendar size={15} /> Weekly Time Slots ({slots.length})
            </h3>
            <button type="button" className="subtle-button" onClick={addSlot} style={{ fontSize: '0.8rem', padding: '4px 10px' }}>
              <Plus size={14} /> Add Slot
            </button>
          </div>

          <div style={{ maxHeight: '340px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem' }}>
            {slots.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2rem', border: '1px dashed var(--border-color)', borderRadius: '8px', opacity: 0.7 }}>
                No schedule slots defined yet. Click "Add Slot" above to add lectures, tutorials, or labs.
              </div>
            ) : (
              slots.map((slot, index) => (
                <div
                  key={index}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '90px 90px 80px 75px 75px 85px 65px 1fr 65px 60px 34px',
                    gap: '6px',
                    alignItems: 'center',
                    background: 'var(--surface-subtle)',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <select
                    value={slot.type}
                    onChange={(e) => updateSlot(index, 'type', e.target.value)}
                    style={{ padding: '6px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
                  >
                    {TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>

                  <select
                    value={slot.day}
                    onChange={(e) => updateSlot(index, 'day', e.target.value)}
                    style={{ padding: '6px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
                  >
                    {DAYS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>

                  <select
                    value={slot.period}
                    onChange={(e) => updateSlot(index, 'period', e.target.value)}
                    style={{ padding: '6px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
                  >
                    {PERIODS.map((p) => (
                      <option key={p} value={p}>Slot {p}</option>
                    ))}
                  </select>

                  <input
                    type="time"
                    value={slot.startTime || ''}
                    onChange={(e) => updateSlot(index, 'startTime', e.target.value)}
                    title="Start Time"
                    style={{ padding: '6px 4px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)', fontSize: '0.8rem' }}
                  />

                  <input
                    type="time"
                    value={slot.endTime || ''}
                    onChange={(e) => updateSlot(index, 'endTime', e.target.value)}
                    title="End Time"
                    style={{ padding: '6px 4px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)', fontSize: '0.8rem' }}
                  />

                  <input
                    type="text"
                    placeholder="Location"
                    value={slot.location}
                    onChange={(e) => updateSlot(index, 'location', e.target.value)}
                    title="Room / Lab / Hall"
                    required
                    style={{ padding: '6px 8px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
                  />

                  <input
                    type="text"
                    placeholder="Grp"
                    value={slot.group || ''}
                    onChange={(e) => updateSlot(index, 'group', e.target.value)}
                    title="Group (e.g. T11, All)"
                    style={{ padding: '6px 8px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
                  />

                  <input
                    type="text"
                    placeholder="Instructor / TA"
                    value={slot.instructor || ''}
                    onChange={(e) => updateSlot(index, 'instructor', e.target.value)}
                    style={{ padding: '6px 8px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
                  />

                  <input
                    type="number"
                    min="1"
                    value={slot.capacity || 30}
                    onChange={(e) => updateSlot(index, 'capacity', e.target.value)}
                    title="Slot Capacity"
                    style={{ padding: '6px 4px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid var(--border-color)' }}
                  />

                  <div style={{ textAlign: 'center', fontSize: '0.85rem', fontWeight: 500, color: (slot.capacity || 30) - (slot.enrolledCount || 0) < 5 ? '#ef4444' : 'inherit' }} title="Remaining Capacity">
                    {Math.max(0, (slot.capacity || 30) - (slot.enrolledCount || 0))} rm
                  </div>

                  <button
                    type="button"
                    onClick={() => removeSlot(index)}
                    style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    title="Remove Slot"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <button type="button" className="subtle-button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Saving Slots...' : 'Save Schedule Slots'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
