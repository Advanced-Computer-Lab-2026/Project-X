import InstructorDropdown from './InstructorDropdown.jsx';
import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import React, { useEffect, useState } from 'react';
import { X, BookPlus, AlertCircle } from 'lucide-react';
import { createCourseOffering } from './api.js';

export default function CreateOfferingModal({ courses = [], terms = [], staff = [], initialCourseId = '', initialAcademicTermId = '', initialStatus = 'Open', onClose, onCreated }) {
  const [courseId, setCourseId] = useState(courses[0]?._id || '');
  const [academicTermId, setAcademicTermId] = useState(terms[0]?._id || '');
  const [capacity, setCapacity] = useState(60);
  const [status, setStatus] = useState(initialStatus);
  const [coordinatorId, setCoordinatorId] = useState('');
  const [notes, setNotes] = useState('');
  const [eligibleMajors, setEligibleMajors] = useState('');
  const [instructors, setInstructors] = useState([]);
  const [instructorNames, setInstructorNames] = useState('');
  const [teachingAssistants, setTeachingAssistants] = useState('');
  const [eligibleSemesters, setEligibleSemesters] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (initialCourseId && courses.some((course) => String(course._id) === String(initialCourseId))) setCourseId(String(initialCourseId));
    else if (!courseId && courses[0]?._id) setCourseId(String(courses[0]._id));
  }, [initialCourseId, courses]);
  useEffect(() => {
    if (initialAcademicTermId && terms.some((term) => String(term._id) === String(initialAcademicTermId))) setAcademicTermId(String(initialAcademicTermId));
    else if (!academicTermId && terms[0]?._id) setAcademicTermId(String(terms[0]._id));
  }, [initialAcademicTermId, terms]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!courseId || !academicTermId) {
      setError('Please select both a course and an academic term.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await createCourseOffering({
        courseId,
        academicTermId,
        capacity: Number(capacity),
        status,
        coordinatorId: coordinatorId || null,
        instructors: instructors.length > 0 ? instructors : undefined,
        instructorNames: instructorNames.split(',').map(name => name.trim()).filter(Boolean),
        teachingAssistants: teachingAssistants.split(',').map(m => m.trim()).filter(Boolean),
        notes,
        eligibleMajors: eligibleMajors.split(',').map(m => m.trim()).filter(Boolean),
        eligibleSemesters: eligibleSemesters.split(',').map(s => Number(s.trim())).filter(Boolean),
      });
      onCreated(res.data);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to create course offering.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <WorkspacePage title="CreateOffering" label="Course offerings" onBack={onClose}>
      <div className="page-form offering-form">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          <X size={17} />
        </button>

        <div className="modal-icon">
          <BookPlus size={18} />
        </div>
        <div className="eyebrow">COURSE OFFERING SETUP · FR-22</div>
        <h2>Create Course Offering</h2>
        <p style={{ marginBottom: '1.25rem' }}>
          Open a catalog course for registration in an academic term.
        </p>

        {error && (
          <div className="field-hint" style={{ color: '#ef4444', marginBottom: '1rem', display: 'flex', gap: '6px' }}>
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.5rem' }}>
            <div>
              <label className="field-label">Select Course</label>
              <select aria-label="Select Course"
                value={courseId}
                onChange={(e) => setCourseId(e.target.value)}
                required
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
              >
                {courses.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.code} — {c.name} ({c.major}, Sem {c.recommendedSemester})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label">Academic Term</label>
              <select aria-label="Academic Term"
                value={academicTermId}
                onChange={(e) => setAcademicTermId(e.target.value)}
                required
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
              >
                {terms.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label className="field-label">Initial Capacity</label>
                <input aria-label="Initial Capacity"
                  type="number"
                  min="1"
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                  required
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                />
              </div>

              <div>
                <label className="field-label">Status</label>
                <select aria-label="Status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                >
                  <option value="Open">Open</option>
                  <option value="Closed">Closed</option>
                  <option value="Draft">Draft</option>
                </select>
              </div>
            </div>

            <div>
              <label className="field-label">Course Coordinator</label>
              <select aria-label="Course Coordinator"
                value={coordinatorId}
                onChange={(e) => setCoordinatorId(e.target.value)}
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
              >
                <option value="">— Select Coordinator (Optional) —</option>
                {staff.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.fullName || s.email} ({s.role})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <InstructorDropdown staff={staff} value={instructors} onChange={setInstructors}/>
              </div>

              <div>
                <label className="field-label">Teaching Assistants (comma separated)</label>
                <input aria-label="Teaching Assistants (comma separated)"
                  type="text"
                  value={teachingAssistants}
                  onChange={(e) => setTeachingAssistants(e.target.value)}
                  placeholder="e.g. TA Ahmed, TA Sara"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
                />
              </div>
            </div>

            <div>
              <label className="field-label" htmlFor="create-offering-instructor-names">Additional instructor names (comma separated)</label>
              <input id="create-offering-instructor-names" value={instructorNames} onChange={(e) => setInstructorNames(e.target.value)}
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
              <label className="field-label">Notes</label>
              <textarea aria-label="Notes"
                rows="2"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes or prerequisites..."
                style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', background: 'var(--bg-main)', color: 'inherit', border: '1px solid #cbd5e1' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <button type="button" className="subtle-button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Creating...' : 'Create Offering'}
            </button>
          </div>
        </form>
      </div>
    </WorkspacePage>
  );
}
