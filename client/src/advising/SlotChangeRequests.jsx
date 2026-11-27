import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, ChevronRight, Clock, ExternalLink, LoaderCircle, RefreshCw, Search, Send, ShieldCheck, TriangleAlert, User, X } from 'lucide-react';
import {
  createMySlotChangeRequest,
  getAdvisingSlotChangeRequests,
  getAdvisingSlotChangeRequestById,
  getSlotChangeAlternatives,
  decideSlotChangeRequest,
  getAdvisingStudentFilters,
  getMySlotChangeRequests,
  withdrawMySlotChangeRequest,
} from './api.js';
import { dateLabel, timeLabel } from './format.js';
import { useAuth } from '../hooks/useAuth.js';
import './slotChangeRequests.css';

const slotText = (slot) => slot
  ? `${slot.day || 'Day not set'} · ${slot.startTime || 'Time not set'}–${slot.endTime || 'Time not set'} · Group ${slot.group || 'All'} · ${slot.location || 'Room not set'}`
  : 'No slot details available';

function RequestCard({ item, student = false, onWithdraw, withdrawing, onSelect }) {
  return (
    <article
      className={`slot-request-card${!student && onSelect ? ' slot-request-card-selectable' : ''}`}
      onClick={!student && onSelect ? () => onSelect(item.id) : undefined}
      tabIndex={!student && onSelect ? 0 : undefined}
      onKeyDown={!student && onSelect ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(item.id); } } : undefined}
    >
      <div className="slot-request-card-top">
        <div>
          {!student && item.student && <div className="slot-request-person"><b>{item.student.fullName}</b><span>{item.student.studentId} · {item.student.email}</span></div>}
          <h4>{item.courseCode} <span>·</span> {item.componentType}{item.currentSlot?.meetingNumber ? ` ${item.currentSlot.meetingNumber}` : ''}</h4>
          <p>{item.courseName}</p>
        </div>
        <span className={`slot-request-status status-${item.status.toLowerCase().replaceAll(' ', '-')}`}><i/>{item.status}</span>
      </div>
      <dl className="slot-request-details">
        {!student && item.term && <div><dt>Academic term</dt><dd>{item.term.name}</dd></div>}
        <div><dt>Currently assigned</dt><dd>{slotText(item.currentSlot)}</dd></div>
        {item.replacementSlot && <div><dt>Approved replacement</dt><dd>{slotText(item.replacementSlot)}</dd></div>}
        {item.preferenceNote && <div><dt>Preference note</dt><dd>{item.preferenceNote}</dd></div>}
        {item.responseNote && <div><dt>Response</dt><dd>{item.responseNote}</dd></div>}
        {!student && item.student?.advisor && <div><dt>Assigned advisor</dt><dd>{item.student.advisor.fullName}</dd></div>}
      </dl>
      <div className="slot-request-card-bottom">
        <span>Submitted {dateLabel(item.createdAt)}{timeLabel(item.createdAt) ? ` · ${timeLabel(item.createdAt)}` : ''}</span>
        {student && item.status === 'Pending' && <button type="button" className="slot-request-withdraw" disabled={withdrawing} onClick={() => onWithdraw(item.id)}>
          {withdrawing ? <LoaderCircle size={14} className="spin"/> : <X size={14}/>}Withdraw request
        </button>}
        {!student && onSelect && <button
          type="button"
          className="slot-request-view-btn"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(item.id);
          }}
        >
          View details <ChevronRight size={13}/>
        </button>}
      </div>
    </article>
  );
}

function SlotChangeRequestDetailsModal({ requestId, initialData, onClose, onOpenStudent, onDecisionSuccess }) {
  const [data, setData] = useState(initialData || null);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  const [altData, setAltData] = useState(null);
  const [altLoading, setAltLoading] = useState(false);
  const [altError, setAltError] = useState(null);
  const [selectedAltSlotId, setSelectedAltSlotId] = useState('');
  const [decisionNote, setDecisionNote] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [decisionSuccess, setDecisionSuccess] = useState('');
  const [toast, setToast] = useState(null);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!requestId) return;
    const controller = new AbortController();
    setLoading(!initialData);
    setError(null);
    getAdvisingSlotChangeRequestById(requestId, controller.signal)
      .then((res) => {
        const req = res?.request || res?.data?.request || (res?.id ? res : null);
        if (req) {
          setData(req);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setError(err);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [requestId, initialData, attempt]);

  const item = data || initialData;
  const isPending = item?.status === 'Pending';
  const isApproved = item?.status === 'Approved';
  const isRejected = item?.status === 'Rejected';
  const isWithdrawn = item?.status === 'Withdrawn';

  // Load alternative slots for comparison and approval when the request is pending
  useEffect(() => {
    if (!requestId || !isPending) {
      setAltData(null);
      return;
    }
    const controller = new AbortController();
    setAltLoading(true);
    setAltError(null);
    getSlotChangeAlternatives(requestId, controller.signal)
      .then((res) => {
        const payload = res?.alternatives !== undefined ? res : (res?.data || null);
        setAltData(payload);
        setAltLoading(false);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setAltError(err);
          setAltLoading(false);
        }
      });
    return () => controller.abort();
  }, [requestId, isPending, attempt]);

  const handleDecision = async (action) => {
    if (action === 'approve' && !selectedAltSlotId) {
      const msg = 'Please select an alternative slot above before approving.';
      setToast({ type: 'error', message: msg });
      setError({
        message: 'Choose an alternative slot to approve the change.',
        hint: 'Click one of the available alternative slots with remaining seats and no timetable clashes from the list above.',
      });
      return;
    }
    setDeciding(true);
    setError(null);
    setDecisionSuccess('');
    try {
      const res = await decideSlotChangeRequest(requestId, {
        action,
        replacementSlotId: action === 'approve' ? selectedAltSlotId : undefined,
        responseNote: decisionNote,
      });
      const updatedReq = res?.request || res?.data?.request || (res?.id ? res : null);
      if (updatedReq) {
        setData(updatedReq);
        const successMsg = `Slot-change request ${action === 'approve' ? 'approved' : 'rejected'} successfully.`;
        setDecisionSuccess(successMsg);
        setToast({ type: 'success', message: successMsg });
        if (onDecisionSuccess) onDecisionSuccess(updatedReq);
      }
    } catch (err) {
      setError(err);
      setToast({
        type: 'error',
        message: err.message || `Could not ${action} request.`,
      });
    } finally {
      setDeciding(false);
    }
  };

  return (
    <WorkspacePage title="Academic services" pageClassName="slot-change-request-details-page" onBack={onClose}>
      <div
        className="slot-request-modal-container"
        role="region"

        aria-labelledby="slot-request-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="slot-request-modal-header">
          <div>
            <span className="eyebrow">SLOT-CHANGE REQUEST DETAILS</span>
            <h3 id="slot-request-modal-title">
              {item ? `${item.courseCode} · ${item.componentType}${item.currentSlot?.meetingNumber ? ` ${item.currentSlot.meetingNumber}` : ''}` : 'Request details'}
            </h3>
            {item?.courseName && <p className="slot-request-modal-course-name">{item.courseName}</p>}
          </div>
          <div className="slot-request-modal-header-actions">
            {item?.status && (
              <span className={`slot-request-status status-${item.status.toLowerCase().replaceAll(' ', '-')}`}>
                <i/>{item.status}
              </span>
            )}
            <button type="button" className="subtle-button slot-request-modal-close" onClick={onClose} aria-label="Close dialog">
              <X size={16}/>
            </button>
          </div>
        </div>

        {error && (
          <div className="slot-change-error" role="alert">
            <TriangleAlert size={16}/>
            <div>
              <b>{error.message}</b>
              {error.hint && <span>{error.hint}</span>}
            </div>
            <button type="button" className="text-button" onClick={() => setAttempt((v) => v + 1)}>Retry</button>
          </div>
        )}

        {loading && !item && (
          <div className="empty-state" role="status">
            <LoaderCircle size={20} className="spin"/>
            <b>Loading request details…</b>
          </div>
        )}

        {item && (
          <div className="slot-request-modal-body">
            {/* Student & Advisor Details */}
            <div className="slot-request-modal-section">
              <div className="slot-request-modal-section-title">
                <h5><User size={13}/> Advising Student</h5>
                {onOpenStudent && item.student?.id && (
                  <button
                    type="button"
                    className="subtle-button slot-request-link-btn"
                    onClick={() => {
                      onClose();
                      onOpenStudent(item.student.id);
                    }}
                  >
                    <ExternalLink size={12}/>Open advising profile
                  </button>
                )}
              </div>
              <div className="slot-request-grid-2">
                <div>
                  <dt>Student name</dt>
                  <dd><b>{item.student?.fullName || 'Not provided'}</b></dd>
                </div>
                <div>
                  <dt>Student ID</dt>
                  <dd>{item.student?.studentId || '—'}</dd>
                </div>
                <div>
                  <dt>University email</dt>
                  <dd>{item.student?.email || '—'}</dd>
                </div>
                <div>
                  <dt>Assigned advisor</dt>
                  <dd>{item.student?.advisor ? `${item.student.advisor.fullName} (${item.student.advisor.email})` : 'Unassigned'}</dd>
                </div>
              </div>
            </div>

            {/* Academic Term Context */}
            <div className="slot-request-modal-section">
              <h5>Academic Term & Deadline</h5>
              <div className="slot-request-grid-2">
                <div>
                  <dt>Academic term</dt>
                  <dd>{item.term?.name || 'Term not set'}</dd>
                </div>
                <div>
                  <dt>Advising deadline</dt>
                  <dd>{item.term?.advisingDeadline ? dateLabel(item.term.advisingDeadline) : 'No deadline set'}</dd>
                </div>
              </div>
            </div>

            {/* Assigned Meeting to Change */}
            <div className="slot-request-modal-section">
              <h5>Currently Assigned Meeting</h5>
              <div className="slot-request-slot-card">
                <div className="slot-request-slot-top">
                  <b>{item.courseCode} · {item.componentType}{item.currentSlot?.meetingNumber ? ` (Meeting ${item.currentSlot.meetingNumber})` : ''}</b>
                  <span className="slot-request-group-tag">Group {item.currentSlot?.group || 'All'}</span>
                </div>
                <div className="slot-request-grid-3">
                  <div>
                    <dt>Day</dt>
                    <dd>{item.currentSlot?.day || 'Day not set'}</dd>
                  </div>
                  <div>
                    <dt>Period & Time</dt>
                    <dd>
                      {item.currentSlot?.period ? `Period ${item.currentSlot.period} · ` : ''}
                      {item.currentSlot?.startTime && item.currentSlot?.endTime
                        ? `${item.currentSlot.startTime}–${item.currentSlot.endTime}`
                        : 'Time not set'}
                    </dd>
                  </div>
                  <div>
                    <dt>Location</dt>
                    <dd>{item.currentSlot?.location || 'Room not set'}</dd>
                  </div>
                </div>
              </div>
            </div>

            {/* Student's Preference Note */}
            <div className="slot-request-modal-section">
              <h5>Student Preference Note</h5>
              {item.preferenceNote ? (
                <div className="slot-request-note-box">
                  <p>{item.preferenceNote}</p>
                </div>
              ) : (
                <p className="slot-request-no-note">The student did not submit a preference note with this request.</p>
              )}
            </div>

            {/* Decision & Response Details */}
            {isPending && (
              <div className="slot-request-modal-section">
                <div className="slot-request-modal-section-title">
                  <h5>Compare Available Alternatives</h5>
                  <span className="slot-change-optional">Select an alternative to approve</span>
                </div>
                <p className="slot-section-subtitle">
                  Compare the student’s currently assigned slot against other offered {item.componentType} slots in this term. Review remaining seats and potential timetable clashes.
                </p>

                {altLoading && (
                  <div className="empty-state" role="status">
                    <LoaderCircle size={16} className="spin"/>
                    <b>Loading alternative slots…</b>
                  </div>
                )}

                {altError && (
                  <div className="slot-change-error" role="alert">
                    <TriangleAlert size={14}/>
                    <div><b>{altError.message}</b>{altError.hint && <span>{altError.hint}</span>}</div>
                  </div>
                )}

                {altData && (
                  <div className="slot-comparison-wrapper">
                    <div className="slot-comparison-current">
                      <div>
                        <span className="slot-comparison-tag">CURRENTLY ASSIGNED</span>
                        <b>Group {altData.currentSlot?.group || 'All'} · {altData.currentSlot?.day} · {altData.currentSlot?.startTime}–{altData.currentSlot?.endTime} · {altData.currentSlot?.location}</b>
                      </div>
                      <span className="slot-seat-badge available">
                        {altData.currentSlot?.remainingSeats ?? 0} seats left
                      </span>
                    </div>

                    {altData.alternatives?.length === 0 ? (
                      <div className="slot-change-empty">
                        <b>No alternative slots offered</b>
                        <span>This course offering has no other {item.componentType} meetings in the timetable.</span>
                      </div>
                    ) : (
                      <div className="slot-comparison-list" role="radiogroup" aria-label="Available alternative slots">
                        {altData.alternatives.map((alt) => {
                          const isSelected = selectedAltSlotId === alt.slotId;
                          return (
                            <label
                              key={alt.slotId}
                              className={`slot-comparison-item${isSelected ? ' selected' : ''}${!alt.canSelect ? ' disabled' : ''}`}
                            >
                              <input
                                type="radio"
                                name="alternativeSlot"
                                value={alt.slotId}
                                checked={isSelected}
                                disabled={!alt.canSelect || deciding}
                                onChange={() => setSelectedAltSlotId(alt.slotId)}
                              />
                              <div className="slot-comparison-item-details">
                                <div className="slot-comparison-item-main">
                                  <b>Group {alt.group}{alt.instructor ? ` · ${alt.instructor}` : ''}</b>
                                  <span>{alt.day} · Period {alt.period ?? '—'} ({alt.startTime}–{alt.endTime}) · {alt.location}</span>
                                </div>
                                <div className="slot-comparison-item-status">
                                  <span className={`slot-seat-badge ${alt.hasSeats ? 'available' : 'full'}`}>
                                    {alt.hasSeats ? `${alt.remainingSeats} left` : 'Full (0 left)'}
                                  </span>
                                  {!alt.hasClash ? (
                                    <span className="slot-clash-badge clean"><Check size={11}/> No clash</span>
                                  ) : (
                                    <span className="slot-clash-badge clash" title={alt.clashReason}>
                                      <AlertCircle size={11}/> {alt.clashReason}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="slot-request-modal-section">
              <h5>Status & Decision Review</h5>
              {isPending && (
                <div className="slot-decision-panel">
                  <div className="slot-request-notice pending">
                    <Clock size={14}/>
                    <div>
                      <b>Pending Staff Review</b>
                      <span>To approve, choose a viable alternative above (with remaining seats and no timetable clashes). To reject, you may provide feedback below.</span>
                    </div>
                  </div>

                  <label className="slot-decision-note-label">
                    <span>Response note <em>(Optional)</em></span>
                    <textarea
                      value={decisionNote}
                      maxLength={1000}
                      disabled={deciding}
                      onChange={(e) => setDecisionNote(e.target.value)}
                      placeholder="Add an optional feedback or rationale note for the student..."
                      rows={2}
                    />
                  </label>

                  {decisionSuccess && <p className="slot-change-success" role="status">{decisionSuccess}</p>}

                  <div className="slot-decision-actions">
                    <span className="slot-char-count">{decisionNote.length}/1000</span>
                    <div className="slot-decision-buttons">
                      <button
                        type="button"
                        className="slot-btn-reject"
                        disabled={deciding}
                        onClick={() => handleDecision('reject')}
                      >
                        {deciding ? <LoaderCircle size={13} className="spin"/> : <X size={13}/>}
                        Reject request
                      </button>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={deciding || (altData && altData.alternatives?.length === 0)}
                        onClick={() => handleDecision('approve')}
                        title={!selectedAltSlotId ? 'Select an alternative slot above to approve' : 'Approve slot change'}
                      >
                        {deciding ? <LoaderCircle size={13} className="spin"/> : <Check size={13}/>}
                        Approve slot change
                      </button>
                    </div>
                  </div>
                  {altData && altData.alternatives?.length === 0 && (
                    <p className="slot-change-message" style={{ margin: '8px 0 0' }}>
                      No alternative slots are available for this meeting in the course offering. This request cannot be approved without a replacement slot, but you may reject it.
                    </p>
                  )}
                </div>
              )}
              {isApproved && (
                <div className="slot-request-decision approved">
                  <div className="slot-request-notice approved">
                    <ShieldCheck size={14}/>
                    <div>
                      <b>Request Approved</b>
                      {item.respondedAt && <span>Decision recorded on {dateLabel(item.respondedAt)}{timeLabel(item.respondedAt) ? ` at ${timeLabel(item.respondedAt)}` : ''}.</span>}
                    </div>
                  </div>
                  {item.replacementSlot && (
                    <div className="slot-request-replacement-card">
                      <dt>Approved replacement meeting</dt>
                      <dd>{slotText(item.replacementSlot)}</dd>
                    </div>
                  )}
                  {item.responseNote && (
                    <div className="slot-request-response-note">
                      <dt>Response note</dt>
                      <dd>{item.responseNote}</dd>
                    </div>
                  )}
                  {item.respondedBy && (
                    <div className="slot-request-responded-by">
                      <dt>Decided by</dt>
                      <dd>{item.respondedBy.fullName} ({item.respondedBy.email})</dd>
                    </div>
                  )}
                </div>
              )}
              {isRejected && (
                <div className="slot-request-decision rejected">
                  <div className="slot-request-notice rejected">
                    <TriangleAlert size={14}/>
                    <div>
                      <b>Request Rejected</b>
                      {item.respondedAt && <span>Decided on {dateLabel(item.respondedAt)}{timeLabel(item.respondedAt) ? ` at ${timeLabel(item.respondedAt)}` : ''}.</span>}
                    </div>
                  </div>
                  {item.responseNote && (
                    <div className="slot-request-response-note">
                      <dt>Staff feedback</dt>
                      <dd>{item.responseNote}</dd>
                    </div>
                  )}
                  {item.respondedBy && (
                    <div className="slot-request-responded-by">
                      <dt>Decided by</dt>
                      <dd>{item.respondedBy.fullName} ({item.respondedBy.email})</dd>
                    </div>
                  )}
                </div>
              )}
              {isWithdrawn && (
                <div className="slot-request-notice withdrawn">
                  <X size={14}/>
                  <div>
                    <b>Request Withdrawn</b>
                    <span>
                      The student withdrew this request{item.withdrawnAt ? ` on ${dateLabel(item.withdrawnAt)}` : ''}. The assigned schedule was not altered.
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Submission Metadata */}
            <div className="slot-request-modal-meta">
              <span>Request ID: <code>{item.id}</code></span>
              <span>Submitted: {dateLabel(item.createdAt)}{timeLabel(item.createdAt) ? ` · ${timeLabel(item.createdAt)}` : ''}</span>
              {item.updatedAt && <span>Last updated: {dateLabel(item.updatedAt)}</span>}
            </div>
          </div>
        )}

        <div className="slot-request-modal-footer">
          <span className="slot-request-modal-tip">
            {loading ? <LoaderCircle size={13} className="spin"/> : <ShieldCheck size={13}/>}
            {isPending ? 'Decisions are handled via the request-review workflow.' : 'Slot-change request details.'}
          </span>
          <button type="button" className="subtle-button" onClick={onClose}>
            Close
          </button>
        </div>
        {toast && (
          <div className={`toast slot-modal-toast ${toast.type === 'error' ? 'toast-error' : ''}`} role="status">
            {toast.type === 'error' ? <TriangleAlert size={16}/> : <Check size={16}/>}
            <span>{toast.message}</span>
            <button aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={15}/></button>
          </div>
        )}
      </div>
    </WorkspacePage>
  );
}

export function StudentSlotChangeRequests({ termId, schedule }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [courseCode, setCourseCode] = useState('');
  const [componentType, setComponentType] = useState('');
  const [currentSlotId, setCurrentSlotId] = useState('');
  const [preferenceNote, setPreferenceNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async (signal) => {
    if (!termId) { setResult(null); setLoading(false); setError(null); return; }
    setLoading(true); setError(null);
    try { setResult(await getMySlotChangeRequests(termId, signal)); }
    catch (failure) { if (failure.name !== 'AbortError') setError(failure); }
    finally { setLoading(false); }
  }, [termId]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, attempt]);

  const courses = useMemo(() => {
    const byCode = new Map();
    (schedule?.schedule || []).forEach((slot) => byCode.set(slot.courseCode, { code: slot.courseCode, name: slot.courseName }));
    return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [schedule]);
  const courseSlots = (schedule?.schedule || []).filter((slot) => slot.courseCode === courseCode);
  const componentOptions = [...new Set(courseSlots.map((slot) => slot.type))];
  const selectedSlots = courseSlots.filter((slot) => slot.type === componentType);
  const eligibility = result?.eligibility;
  const requests = result?.requests || [];

  const submit = async (event) => {
    event.preventDefault(); setSaving(true); setError(null); setMessage('');
    try {
      await createMySlotChangeRequest({ termId, courseCode, componentType, currentSlotId, preferenceNote });
      setCourseCode(''); setComponentType(''); setCurrentSlotId(''); setPreferenceNote('');
      setMessage('Your request was sent to your advising team. Your assigned schedule has not changed.');
      await load();
    } catch (failure) { setError(failure); }
    finally { setSaving(false); }
  };

  const withdraw = async (id) => {
    setWithdrawingId(id); setError(null); setMessage('');
    try {
      await withdrawMySlotChangeRequest(id);
      setMessage('Request withdrawn. Your assigned schedule has not changed.');
      await load();
    } catch (failure) { setError(failure); }
    finally { setWithdrawingId(''); }
  };

  return <section className="directory-panel slot-change-panel" aria-labelledby="my-slot-change-title">
    <div className="advisor-panel-head slot-change-heading">
      <div><h3 id="my-slot-change-title">Slot-change requests</h3><p>Ask your Advisor to review one assigned meeting. Only your advising team can change the schedule.</p></div>
      <button type="button" className="subtle-button" onClick={() => setAttempt((value) => value + 1)} disabled={loading}>
        <RefreshCw size={14}/>Refresh
      </button>
    </div>

    {!termId && <div className="slot-change-message" role="status">Choose an academic term above to view or submit requests.</div>}
    {eligibility?.canRequest && <form className="slot-change-form" onSubmit={submit}>
      <div className="slot-change-form-title"><div><span className="eyebrow">REQUEST A CHANGE</span><h4>Which assigned meeting should your Advisor review?</h4></div><span className="slot-change-optional">Preference note is optional</span></div>
      <div className="slot-change-fields">
        <label>Course<select required value={courseCode} onChange={(event) => { setCourseCode(event.target.value); setComponentType(''); setCurrentSlotId(''); }}>
          <option value="">Choose a course</option>{courses.map((course) => <option key={course.code} value={course.code}>{course.code} · {course.name}</option>)}
        </select></label>
        <label>Component<select required value={componentType} disabled={!courseCode} onChange={(event) => { setComponentType(event.target.value); setCurrentSlotId(''); }}>
          <option value="">Choose a component</option>{componentOptions.map((type) => <option key={type} value={type}>{type}</option>)}
        </select></label>
        <label className="slot-change-current-field">Currently assigned meeting<select required value={currentSlotId} disabled={!componentType} onChange={(event) => setCurrentSlotId(event.target.value)}>
          <option value="">Choose a meeting</option>{selectedSlots.map((slot) => <option key={slot.slotId} value={slot.slotId}>{slot.day} · {slot.startTime}–{slot.endTime} · Group {slot.group || 'All'} · {slot.location}</option>)}
        </select></label>
        <label className="slot-change-note">Preference note <span>Optional</span><textarea value={preferenceNote} maxLength={500} onChange={(event) => setPreferenceNote(event.target.value)} placeholder="For example, a preferred group or day" rows={2}/></label>
      </div>
      {currentSlotId && <p className="slot-change-readonly"><ShieldCheck size={14}/>This request records your current slot; it does not change it.</p>}
      <div className="slot-change-submit-row"><span>{preferenceNote.length}/500</span><button type="submit" className="btn-primary" disabled={saving || !courseCode || !componentType || !currentSlotId}>
        {saving ? <LoaderCircle size={14} className="spin"/> : <Send size={14}/>} {saving ? 'Sending request…' : 'Send slot-change request'}
      </button></div>
    </form>}

    {eligibility && !eligibility.canRequest && <div className="slot-change-locked" role="status"><ShieldCheck size={16}/><div><b>New requests are unavailable</b><span>{eligibility.reason}</span>{eligibility.advisingDeadline && <small>Advising deadline: {dateLabel(eligibility.advisingDeadline)}</small>}</div></div>}
    {error && <div className="slot-change-error" role="alert">
      <TriangleAlert size={16}/>
      <div><b>{error.message}</b>{error.hint && <span>{error.hint}</span>}</div>
      <button type="button" className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
    </div>}
    {message && <p className="slot-change-success" role="status">{message}</p>}

    <div className="slot-change-list-heading"><div><h4>Your requests</h4><p>Pending requests do not alter your timetable.</p></div><span className="member-count">{requests.length} {requests.length === 1 ? 'REQUEST' : 'REQUESTS'}</span></div>
    {loading && <div className="empty-state" role="status"><LoaderCircle size={18} className="spin"/><b>Loading your requests</b></div>}
    {!loading && !error && termId && requests.length === 0 && <div className="slot-change-empty"><b>No slot-change requests for this term</b><span>Requests you submit will appear here with their status and any Advisor response.</span></div>}
    {!loading && !error && requests.length > 0 && <div className="slot-change-cards">{requests.map((item) => <RequestCard key={item.id} item={item} student onWithdraw={withdraw} withdrawing={withdrawingId === item.id}/>)}</div>}
  </section>;
}

export default function StaffSlotChangeRequests({ onOpenStudent }) {
  const [requests, setRequests] = useState([]);
  const [selectedRequestId, setSelectedRequestId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ status: '', advisorId: '', courseCode: '', submittedFrom: '', submittedTo: '' });
  const [advisorOptions, setAdvisorOptions] = useState([]);
  const [optionsError, setOptionsError] = useState(null);
  const { user } = useAuth();
  const isCoordinator = user?.role === 'COORDINATOR';
  const activeFilterCount = Object.values(filters).filter(Boolean).length + Number(Boolean(searchInput.trim()));

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!isCoordinator) return undefined;
    const controller = new AbortController();
    getAdvisingStudentFilters(controller.signal)
      .then((result) => { setAdvisorOptions(result.advisors || []); setOptionsError(null); })
      .catch((failure) => { if (failure.name !== 'AbortError') setOptionsError(failure); });
    return () => controller.abort();
  }, [isCoordinator, attempt]);

  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(null);
    getAdvisingSlotChangeRequests({ ...filters, q: search }, controller.signal)
      .then((result) => { setRequests(result.requests || []); setLoading(false); })
      .catch((failure) => { if (failure.name !== 'AbortError') { setError(failure); setLoading(false); } });
    return () => controller.abort();
  }, [attempt, filters, search]);

  const setFilter = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const clearFilters = () => {
    setSearchInput(''); setSearch('');
    setFilters({ status: '', advisorId: '', courseCode: '', submittedFrom: '', submittedTo: '' });
  };

  return <section className="directory-panel slot-change-inbox" aria-labelledby="slot-change-inbox-title">
    <div className="advisor-panel-head slot-change-heading">
      <div><h3 id="slot-change-inbox-title">Advising slot-change requests</h3><p>Review the assigned meeting and the student’s preference. Decisions are handled by the request-review workflow.</p></div>
      <button type="button" className="subtle-button" onClick={() => setAttempt((value) => value + 1)} disabled={loading}><RefreshCw size={14}/>Refresh</button>
    </div>
    <p className="slot-change-scope"><ShieldCheck size={14}/>Advisors see requests from their assigned students. Coordinators see all advising-student requests.</p>
    <div className="slot-request-filter-panel" aria-label="Search and filter slot-change requests">
      <label className="slot-request-search"><Search size={15}/><input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search student ID, name, or course code" aria-label="Search by student ID, student name, or course code"/>{searchInput && <button type="button" aria-label="Clear search" onClick={() => { setSearchInput(''); setSearch(''); }}><X size={13}/></button>}</label>
      <label><span>Request status</span><select value={filters.status} onChange={(event) => setFilter('status', event.target.value)} aria-label="Filter by request status"><option value="">All statuses</option>{['Pending', 'Approved', 'Rejected', 'Withdrawn'].map((status) => <option key={status}>{status}</option>)}</select></label>
      {isCoordinator ? <label><span>Advisor</span><select value={filters.advisorId} onChange={(event) => setFilter('advisorId', event.target.value)} aria-label="Filter by Advisor"><option value="">All Advisors</option>{advisorOptions.map((advisor) => <option key={advisor._id} value={advisor._id}>{advisor.fullName}</option>)}</select></label>
        : <div className="slot-request-own-scope"><span>Advisor scope</span><b>Assigned students</b></div>}
      <label><span>Course code</span><input value={filters.courseCode} onChange={(event) => setFilter('courseCode', event.target.value)} placeholder="e.g. CSEN 403" aria-label="Filter by course code"/></label>
      <label><span>Submitted from</span><input type="date" value={filters.submittedFrom} max={filters.submittedTo || undefined} onChange={(event) => setFilter('submittedFrom', event.target.value)} aria-label="Filter from submission date"/></label>
      <label><span>Submitted to</span><input type="date" value={filters.submittedTo} min={filters.submittedFrom || undefined} onChange={(event) => setFilter('submittedTo', event.target.value)} aria-label="Filter through submission date"/></label>
      <button type="button" className="slot-request-clear-filters" onClick={clearFilters} disabled={!activeFilterCount}>Clear filters{activeFilterCount ? ` · ${activeFilterCount}` : ''}</button>
    </div>
    {optionsError && <div className="slot-change-error" role="alert"><TriangleAlert size={16}/><div><b>Advisor filter options could not be loaded.</b><span>{optionsError.message}</span></div><button type="button" className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div>}
    {error && <div className="slot-change-error" role="alert">
      <TriangleAlert size={16}/>
      <div><b>{error.message}</b>{error.hint && <span>{error.hint}</span>}</div>
      <button type="button" className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
    </div>}
    {loading && <div className="empty-state" role="status"><LoaderCircle size={18} className="spin"/><b>Loading requests</b><span>Fetching requests visible to your role.</span></div>}
    {!loading && !error && requests.length === 0 && <div className="slot-change-empty"><b>{activeFilterCount ? 'No requests match these filters' : 'No slot-change requests yet'}</b><span>{activeFilterCount ? 'Adjust or clear the filters to see more requests.' : 'New requests from advising students will appear here.'}</span></div>}
    {!loading && !error && requests.length > 0 && <div className="slot-change-cards">{requests.map((item) => <RequestCard key={item.id} item={item} onSelect={(id) => setSelectedRequestId(id)}/>)}</div>}
    <div className="table-footer"><span>{error ? 'Request list unavailable' : `Showing ${requests.length} requests`}</span><span>Select any request to inspect alternatives and record decisions</span></div>
    {selectedRequestId && <SlotChangeRequestDetailsModal
      requestId={selectedRequestId}
      initialData={requests.find((r) => r.id === selectedRequestId)}
      onClose={() => setSelectedRequestId(null)}
      onOpenStudent={onOpenStudent}
      onDecisionSuccess={(updated) => {
        setRequests((prev) => prev.map((r) => r.id === updated.id ? updated : r));
      }}
    />}
  </section>;
}
