import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import React, { useId, useState, useMemo } from 'react';
import { Plus, Trash2, X, Clock, MapPin, Users, Calendar, AlertCircle } from 'lucide-react';
import { updateOfferingSlots } from './api.js';
import { DAILY_PERIODS, TEACHING_DAYS } from '../scheduling/timetable.js';

const DAYS = TEACHING_DAYS;
const TYPES = ['Lecture', 'Tutorial', 'Lab'];
const PERIODS = DAILY_PERIODS.map(({ period }) => period);
const SLOT_TIMES = Object.fromEntries(DAILY_PERIODS.map(({ period, start, end }) => [period, { start, end }]));
const CONTACT_COMPONENTS = [['Lecture', 'lecture'], ['Tutorial', 'tutorial'], ['Lab', 'lab']];
const groupLabel = (value) => {
  const group = String(value ?? '').trim();
  return !group || group.toLowerCase() === 'all' ? 'All' : group;
};
const contactRequirement = (hours) => {
  if (!Number.isFinite(Number(hours))) return 'Not provided in the curriculum workbook';
  if (Number(hours) === 0) return 'No weekly meeting required';
  if (Number(hours) % 2 === 0) return `${Number(hours) / 2} weekly meeting${Number(hours) === 2 ? '' : 's'} (2 contact hours per meeting)`;
  return `${hours} weekly contact hours; the workbook’s 2-hours-per-meeting rule does not give a whole meeting count`;
};

export default function SlotManagerModal({ offering, staff = [], onClose, onSaved, onOpenDetails }) {
  const [capacity, setCapacity] = useState(offering.capacity || 60);
  const [slots, setSlots] = useState(offering.scheduleSlots || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const groupListId = useId();
  const groupLabels = [...new Set(['All', ...slots.map(slot => groupLabel(slot.group))])];

  const assignedInstructors = useMemo(() => {
    const accounts = (offering.instructors || []).map((item) => {
      if (!item) return '';
      if (typeof item === 'object') {
        return item.fullName || item.email || '';
      }
      const found = staff.find((s) => String(s._id) === String(item));
      return found ? (found.fullName || found.email) : String(item);
    });
    return [...new Set([...accounts, ...(offering.instructorNames || [])].filter(Boolean))];
  }, [offering.instructors, offering.instructorNames, staff]);

  // Resolve assigned teaching assistants from the course offering details
  const assignedTAs = useMemo(() => {
    if (!offering?.teachingAssistants || !Array.isArray(offering.teachingAssistants)) return [];
    return offering.teachingAssistants.map((ta) => String(ta).trim()).filter(Boolean);
  }, [offering?.teachingAssistants]);

  // Resolve coordinator from the course offering details
  const coordinatorName = useMemo(() => {
    if (!offering?.coordinator) return null;
    if (typeof offering.coordinator === 'object') {
      return offering.coordinator.fullName || offering.coordinator.email || null;
    }
    const found = staff.find((s) => String(s._id) === String(offering.coordinator));
    return found ? (found.fullName || found.email) : null;
  }, [offering?.coordinator, staff]);

  const hasAnyAssignedStaff = assignedInstructors.length > 0 || assignedTAs.length > 0 || !!coordinatorName;

  // Calculate course workload requirements from contact hours
  const courseWorkload = useMemo(() => {
    const ch = offering.course?.contactHours;
    if (!ch) return null;
    const lectureHours = Number(ch.lecture) || 0;
    const tutorialHours = Number(ch.tutorial) || 0;
    const labHours = Number(ch.lab) || 0;
    const totalHours = Number(ch.total) || (lectureHours + tutorialHours + labHours);

    const hasBreakdown = lectureHours > 0 || tutorialHours > 0 || labHours > 0;
    const maxLectureMeetings = Math.ceil(lectureHours / 2);
    const maxTutorialMeetings = Math.ceil(tutorialHours / 2);
    const maxLabMeetings = Math.ceil(labHours / 2);

    const totalMeetings = hasBreakdown
      ? (maxLectureMeetings + maxTutorialMeetings + maxLabMeetings)
      : Math.ceil(totalHours / 2);

    if (totalMeetings <= 0) return null;

    return {
      lectureHours,
      tutorialHours,
      labHours,
      totalHours,
      hasBreakdown,
      maxLectureMeetings,
      maxTutorialMeetings,
      maxLabMeetings,
      totalMeetings,
    };
  }, [offering.course?.contactHours]);

  const addSlot = () => {
    setError(null);
    const group = groupLabel(slots.at(-1)?.group);
    const roles = CONTACT_COMPONENTS.flatMap(([type, key]) => Array.from({ length: Math.ceil(Number(offering.course?.contactHours?.[key] || 0) / 2) }, (_, index) => ({ type, meetingNumber: index + 1 })));
    const candidates = roles.length ? roles : [{ type: 'Lecture', meetingNumber: 1 }];
    const groupSlots = slots.filter(slot => groupLabel(slot.group) === group);
    const role = candidates.sort((a, b) => groupSlots.filter(slot => slot.type === a.type && Number(slot.meetingNumber || 1) === a.meetingNumber).length
      - groupSlots.filter(slot => slot.type === b.type && Number(slot.meetingNumber || 1) === b.meetingNumber).length)[0];
    const optionNumber = groupSlots.filter(slot => slot.type === role.type && Number(slot.meetingNumber || 1) === role.meetingNumber)
      .reduce((maximum, slot) => Math.max(maximum, Number(slot.optionNumber || 0)), 0) + 1;

    setSlots([
      ...slots,
      {
        type: role.type,
        group,
        meetingNumber: role.meetingNumber,
        optionNumber,
        day: 'Sunday',
        period: 1,
        location: 'C7.218',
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
    const updates = { [field]: ['period', 'capacity', 'meetingNumber', 'optionNumber'].includes(field) ? Number(value) : value };
    if (field === 'period') {
      const p = Number(value);
      if (SLOT_TIMES[p]) {
        updates.startTime = SLOT_TIMES[p].start;
        updates.endTime = SLOT_TIMES[p].end;
      }
    }
    updated[index] = { ...updated[index], ...updates };
    setSlots(updated);
  };

  const removeSlot = (index) => {
    setSlots(slots.filter((_, i) => i !== index));
    setError(null);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await updateOfferingSlots(offering._id, {
        scheduleSlots: slots.map(slot => ({ ...slot, group: groupLabel(slot.group) })),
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
    <WorkspacePage title="SlotManager" label="Course offerings" onBack={onClose}>
      <div className="page-form offering-form">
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
          Lecture, tutorial and lab slots with their rooms and capacities.
        </p>
        {offering.course?.contactHours && (
          <div className="workflow-card" style={{ marginBottom: '1rem' }}>
            <b>Weekly workload from the official curriculum</b>
            {CONTACT_COMPONENTS.map(([type, key]) => Number(offering.course.contactHours[key]) > 0 && (
              <p key={key} style={{ margin: '0.25rem 0' }}>
                {type}: {offering.course.contactHours[key]} contact hours · {contactRequirement(offering.course.contactHours[key])}
              </p>
            ))}
            {CONTACT_COMPONENTS.some(([, key]) => Number(offering.course.contactHours[key]) > 0 && Number(offering.course.contactHours[key]) % 2 !== 0) && (
              <p className="schedule-alert">
                Confirm the number of meetings for the odd-hour component with the coordinator; the workbook note does not define a whole number of sessions.
              </p>
            )}
            {courseWorkload && (
              <div
                style={{
                  marginTop: '0.65rem',
                  paddingTop: '0.5rem',
                  borderTop: '1px solid rgba(0,0,0,0.07)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.82rem',
                }}
              >
                <span>
                  <strong>Required workload:</strong> {courseWorkload.totalMeetings} weekly meeting{courseWorkload.totalMeetings === 1 ? '' : 's'} per student group ({courseWorkload.totalHours} contact hours)
                </span>
                <span
                  style={{
                    fontWeight: 600,
                    color: '#10b981',
                  }}
                >
                  {slots.length} time option{slots.length === 1 ? '' : 's'} defined
                </span>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="field-hint" style={{ color: '#ef4444', marginBottom: '1rem', display: 'flex', gap: '6px' }}>
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        {!hasAnyAssignedStaff && (
          <div
            style={{
              background: 'rgba(234, 179, 8, 0.1)',
              border: '1px solid #eab308',
              borderRadius: '6px',
              padding: '10px 14px',
              marginBottom: '1.25rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              fontSize: '0.85rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertCircle size={16} color="#eab308" style={{ flexShrink: 0 }} />
              <span>
                <strong>No teaching staff assigned to this course offering yet.</strong><br />
                Instructors and TAs must be added under <strong>Course Offering Details</strong> before assigning them to schedule slots.
              </span>
            </div>
            {onOpenDetails && (
              <button
                type="button"
                className="subtle-button"
                onClick={onOpenDetails}
                style={{ whiteSpace: 'nowrap', fontSize: '0.8rem', padding: '5px 10px', flexShrink: 0 }}
              >
                Edit Details
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSave}>
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', marginBottom: '1.5rem', background: 'var(--surface-subtle)', padding: '0.85rem 1rem', borderRadius: '8px' }}>
            <label style={{ fontSize: '0.85rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Users size={15} /> Total Offering Capacity:
            </label>
            <input aria-label="Total Offering Capacity:"
              type="number"
              min="1"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              required
              style={{
                width: '100px',
                padding: '6px 10px',
                background: 'var(--bg-main)',
                border: '1px solid #cbd5e1',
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
              <Calendar size={15} /> Weekly Time Options ({slots.length})
            </h3>
            <button
              type="button"
              className="subtle-button"
              onClick={addSlot}
              title="Add another time option for a required weekly meeting"
              style={{
                fontSize: '0.8rem',
                padding: '4px 10px',
              }}
            >
              <Plus size={14} /> Add Slot
            </button>
          </div>

          <datalist id={groupListId}>
            {groupLabels.map(group => <option key={group} value={group}/>)}
          </datalist>
          <div className="offering-slot-grid-scroll">
          {slots.length > 0 && (
            <div
              className="offering-slot-grid-header"
              style={{
                display: 'grid',
                gridTemplateColumns: '80px 65px 60px 60px 85px 145px 85px 1fr 55px 55px 30px',
                gap: '6px',
                padding: '0 10px 4px 10px',
                fontSize: '0.72rem',
                fontWeight: 600,
                color: '#64748b',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                minWidth: '1030px',
              }}
            >
              <span>Type</span>
              <span>Group</span>
              <span>Meeting</span>
              <span>Option</span>
              <span>Day</span>
              <span>Period</span>
              <span>Room</span>
              <span>Instructor / TA</span>
              <span>Cap</span>
              <span style={{ textAlign: 'center' }}>Seats</span>
              <span />
            </div>
          )}

          <div style={{ overflowY: 'visible', display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem' }}>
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
                    gridTemplateColumns: '80px 65px 60px 60px 85px 145px 85px 1fr 55px 55px 30px',
                    minWidth: '1030px',
                    gap: '6px',
                    alignItems: 'center',
                    background: 'var(--surface-subtle)',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                  }}
                >
                  <select
                    value={slot.type}
                    onChange={(e) => updateSlot(index, 'type', e.target.value)}
                    style={{ padding: '6px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                  >
                    {TYPES.map((t) => {
                      const key = t.toLowerCase();
                      const zeroWorkload = courseWorkload?.hasBreakdown && Number(offering.course?.contactHours?.[key] || 0) === 0;
                      return (
                        <option key={t} value={t} disabled={zeroWorkload}>
                          {t}{zeroWorkload ? ' (0 hrs)' : ''}
                        </option>
                      );
                    })}
                  </select>

                  <input
                    value={slot.group ?? 'All'}
                    onChange={(e) => updateSlot(index, 'group', e.target.value)}
                    list={groupListId}
                    aria-label={`Group for slot ${index + 1}`}
                    title="Enter a student group or All for a shared slot"
                    style={{ minWidth: 0, padding: '6px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                  />

                  <input type="number" min="1" value={slot.meetingNumber || 1} onChange={(e) => updateSlot(index, 'meetingNumber', e.target.value)} title="Required meeting number for this component" style={{ padding: '6px 4px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}/>
                  <input type="number" min="1" value={slot.optionNumber || 1} onChange={(e) => updateSlot(index, 'optionNumber', e.target.value)} title="Alternative time option number for this meeting" style={{ padding: '6px 4px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}/>

                  <select
                    value={slot.day}
                    onChange={(e) => updateSlot(index, 'day', e.target.value)}
                    style={{ padding: '6px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                  >
                    {DAYS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>

                  <select
                    value={slot.period}
                    onChange={(e) => updateSlot(index, 'period', e.target.value)}
                    style={{ padding: '6px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                  >
                    {PERIODS.map((p) => (
                      <option key={p} value={p}>Slot {p} ({SLOT_TIMES[p].start}-{SLOT_TIMES[p].end})</option>
                    ))}
                  </select>

                  <input
                    type="text"
                    placeholder="Location"
                    value={slot.location}
                    onChange={(e) => updateSlot(index, 'location', e.target.value)}
                    title="Room / Lab / Hall"
                    required
                    style={{ padding: '6px 8px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                  />

                  <select
                    value={slot.instructor || ''}
                    onChange={(e) => updateSlot(index, 'instructor', e.target.value)}
                    title={
                      hasAnyAssignedStaff
                        ? "Select an instructor or TA assigned to this course offering"
                        : "No teaching staff assigned to this course offering yet. Add in Course Details."
                    }
                    style={{ padding: '6px 8px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                  >
                    <option value="">— Unassigned —</option>

                    {assignedInstructors.length > 0 && (
                      <optgroup label="Assigned Instructors">
                        {assignedInstructors.map((name) => (
                          <option key={`inst-${name}`} value={name}>{name}</option>
                        ))}
                      </optgroup>
                    )}

                    {assignedTAs.length > 0 && (
                      <optgroup label="Assigned Teaching Assistants">
                        {assignedTAs.map((ta) => (
                          <option key={`ta-${ta}`} value={ta}>{ta}</option>
                        ))}
                      </optgroup>
                    )}

                    {coordinatorName && !assignedInstructors.includes(coordinatorName) && (
                      <optgroup label="Coordinator">
                        <option value={coordinatorName}>{coordinatorName} (Coordinator)</option>
                      </optgroup>
                    )}

                    {/* Retain currently assigned instructor if not in offering staff (preserves existing data) */}
                    {slot.instructor &&
                      !assignedInstructors.includes(slot.instructor) &&
                      !assignedTAs.includes(slot.instructor) &&
                      slot.instructor !== coordinatorName && (
                        <optgroup label="Currently Assigned (Not in Details)">
                          <option value={slot.instructor}>{slot.instructor}</option>
                        </optgroup>
                    )}

                    {!hasAnyAssignedStaff && (
                      <option value="" disabled>No staff assigned (Add in Course Details)</option>
                    )}
                  </select>

                  <input
                    type="number"
                    min="1"
                    value={slot.capacity || 30}
                    onChange={(e) => updateSlot(index, 'capacity', e.target.value)}
                    title="Slot Capacity"
                    style={{ padding: '6px 4px', borderRadius: '4px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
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
    </WorkspacePage>
  );
}
