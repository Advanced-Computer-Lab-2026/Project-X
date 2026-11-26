import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import React, { useState, useEffect, useCallback } from 'react';
import {
  Plus,
  RefreshCw,
  X,
  Check,
  ChevronRight,
  Search,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import {
  getMyAdvisingRequests,
  createMyAdvisingRequest,
  withdrawMyAdvisingRequest,
  getAdvisingRequestsStaff,
  decideAdvisingRequestStaff,
  getMandatoryCandidates,
  getAdvisingStudentFilters,
  getMyExtraHoursRequests,
  requestExtraHoursReversal,
} from './api.js';
import { dateLabel } from './format.js';
import { ExtraHoursSettlementModal, ExtraHoursReceiptModal } from './ExtraHoursSettlement.jsx';
import { ExtraHoursHistoryModal, DisplayStatusPill } from './ExtraHoursHistory.jsx';
import { useAuth } from '../hooks/useAuth.js';
import './slotChangeRequests.css';
import './advisingRequests.css';

const REQUEST_TYPES = [
  'Mandatory Course Removal',
  'Extra Hours',
  'Exit Exam',
  'Graduation Plan',
];

// ---------------------------------------------------------------- Student View

export function StudentAdvisingRequests({ termId, schedule }) {
  const [requests, setRequests] = useState([]);
  const [extraHoursRequests, setExtraHoursRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mandatoryCourses, setMandatoryCourses] = useState([]);
  const [activeModal, setActiveModal] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState(null);
  // Req 90-95: which extra-hours dialog is open (settle / receipt / history / reversal request).
  const [settleRequest, setSettleRequest] = useState(null);
  const [receiptId, setReceiptId] = useState(null);
  const [historyId, setHistoryId] = useState(null);
  const [reversalTarget, setReversalTarget] = useState(null);
  const [reversalReason, setReversalReason] = useState('');
  const [reversalSubmitting, setReversalSubmitting] = useState(false);
  const [reversalError, setReversalError] = useState('');

  // Form states
  const [selectedCourse, setSelectedCourse] = useState('');
  const [customCourse, setCustomCourse] = useState('');
  const [extraHours, setExtraHours] = useState(3);
  const [gradTerm, setGradTerm] = useState('');
  const [planTerms, setPlanTerms] = useState([
    { termName: 'Next Term', courses: [{ courseCode: '', creditHours: 3 }] },
  ]);
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState('');

  const loadRequests = useCallback(async (signal) => {
    if (!termId) return;
    try {
      setLoading(true);
      setError('');
      const [res, extraRes] = await Promise.all([
        getMyAdvisingRequests({ termId }, signal),
        getMyExtraHoursRequests({ termId }, signal).catch(() => []),
      ]);
      setRequests(res || []);
      setExtraHoursRequests(Array.isArray(extraRes) ? extraRes : (extraRes?.data || []));
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message || 'Failed to load requests.');
    } finally {
      setLoading(false);
    }
  }, [termId]);

  useEffect(() => {
    const controller = new AbortController();
    loadRequests(controller.signal);
    return () => controller.abort();
  }, [loadRequests]);

  // Load mandatory courses to populate the course removal dropdown
  useEffect(() => {
    let current = true;
    getMandatoryCandidates('me')
      .then((data) => {
        const list = data?.candidates || data?.mandatory || [];
        if (current && list.length > 0) {
          setMandatoryCourses(list);
          setSelectedCourse(list[0].courseCode);
        }
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  const handleOpenModal = (type) => {
    setActiveModal(type);
    setReason('');
    setFormError('');
    setCustomCourse('');
    setExtraHours(3);
    if (type === 'Mandatory Course Removal' && mandatoryCourses.length > 0) {
      setSelectedCourse(mandatoryCourses[0].courseCode);
    }
  };

  const handleCloseModal = () => {
    setActiveModal(null);
    setFormError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      setFormError('Please provide a reason or justification for this request.');
      return;
    }

    try {
      setSubmitting(true);
      setFormError('');

      const payload = {
        academicTermId: termId,
        requestType: activeModal,
        reason: reason.trim(),
      };

      if (activeModal === 'Mandatory Course Removal') {
        const code = selectedCourse || customCourse.trim();
        if (!code) {
          setFormError('Please select or specify the mandatory course.');
          setSubmitting(false);
          return;
        }
        payload.courseCode = code.toUpperCase();
      } else if (activeModal === 'Extra Hours') {
        payload.requestedHours = Number(extraHours);
      } else if (activeModal === 'Exit Exam') {
        if (!customCourse.trim()) {
          setFormError('Please enter the course code for the exit exam.');
          setSubmitting(false);
          return;
        }
        payload.courseCode = customCourse.trim().toUpperCase();
      } else if (activeModal === 'Graduation Plan') {
        payload.graduationPlan = {
          expectedGraduationTerm: gradTerm.trim() || 'Next Academic Year',
          termsPlan: planTerms.filter((t) => t.courses?.some((c) => c.courseCode.trim())),
        };
      }

      await createMyAdvisingRequest(payload);
      handleCloseModal();
      loadRequests();
    } catch (err) {
      setFormError(err.message || 'Failed to submit request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async (requestId) => {
    if (!window.confirm('Are you sure you want to withdraw this request?')) return;
    try {
      setWithdrawingId(requestId);
      await withdrawMyAdvisingRequest(requestId);
      loadRequests();
    } catch (err) {
      alert(err.message || 'Failed to withdraw request.');
    } finally {
      setWithdrawingId(null);
    }
  };

  const handleAddPlanTerm = () => {
    setPlanTerms([
      ...planTerms,
      { termName: `Term ${planTerms.length + 1}`, courses: [{ courseCode: '', creditHours: 3 }] },
    ]);
  };

  const handleAddCourseToTerm = (termIdx) => {
    const updated = [...planTerms];
    updated[termIdx].courses.push({ courseCode: '', creditHours: 3 });
    setPlanTerms(updated);
  };

  return (
    <div className="directory-panel schedule-block advising-requests-card print-hide" aria-label="Advising exception requests">
      <div className="section-heading" style={{ marginBottom: '14px' }}>
        <div>
          <div className="eyebrow">EXCEPTIONS & REQUESTS</div>
          <h3>Advising Exception Requests</h3>
        </div>
        <button
          type="button"
          className="subtle-button"
          onClick={() => loadRequests()}
          disabled={loading}
          title="Refresh requests"
        >
          <RefreshCw size={13} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </div>

      <p className="schedule-help" style={{ marginBottom: '14px' }}>
        Submit requests for <strong>Mandatory Course Removal</strong>, <strong>Extra Credit Hours</strong>, <strong>Exit Exams</strong>, or a <strong>Graduation Plan</strong>. Your advisor will review your submission.
      </p>

      {error && (
        <p className="api-error" role="alert" style={{ marginBottom: '12px' }}>
          <span>{error}</span>
        </p>
      )}

      {/* Action buttons to initiate requests */}
      <div className="advising-action-bar">
        <button
          type="button"
          className="btn-primary-compact"
          onClick={() => handleOpenModal('Mandatory Course Removal')}
        >
          <Plus size={14} /> Request Mandatory Course Removal
        </button>
        <button
          type="button"
          className="subtle-button"
          onClick={() => handleOpenModal('Extra Hours')}
        >
          <Plus size={14} /> Request Extra Hours
        </button>
        <button
          type="button"
          className="subtle-button"
          onClick={() => handleOpenModal('Exit Exam')}
        >
          <Plus size={14} /> Request Exit Exam
        </button>
        <button
          type="button"
          className="subtle-button"
          onClick={() => handleOpenModal('Graduation Plan')}
        >
          <Plus size={14} /> Submit Graduation Plan
        </button>
      </div>

      {/* List of submitted requests */}
      <div style={{ marginTop: '20px' }}>
        {loading && !requests.length && <p role="status">Loading requests…</p>}

        {!loading && !requests.length && (
          <div className="empty-state" style={{ padding: '24px 0', textAlign: 'center' }}>
            <span>No exception requests submitted yet.</span>
          </div>
        )}

        {requests.length > 0 && (
          <div className="requests-container">
            {requests.map((req) => (
              <div className="advising-request-card" key={req._id}>
                <div className="request-card-header">
                  <div>
                    <span className="request-type-badge">{req.requestType}</span>
                    {req.courseCode && <span className="request-course-code">({req.courseCode})</span>}
                    {req.requestedHours && (
                      <span className="request-hours-badge">
                        +{req.requestedHours} hrs
                        {req.status === 'Approved' && req.approvedHours !== undefined
                          ? ` (Approved: +${req.approvedHours} hrs)`
                          : ''}
                      </span>
                    )}
                  </div>
                  <span
                    className={`workflow-label ${
                      req.status === 'Approved'
                        ? 'green'
                        : req.status === 'Pending'
                        ? 'gold'
                        : 'gray'
                    }`}
                  >
                    <i /> {req.status}
                  </span>
                </div>

                <p className="request-reason">
                  <strong>Reason:</strong> {req.reason}
                </p>

                {req.responseNote && (
                  <div className="request-response">
                    <strong>Advisor Decision Note:</strong> {req.responseNote}
                    {req.respondedBy?.fullName && <span> — {req.respondedBy.fullName}</span>}
                  </div>
                )}

                <div className="request-card-footer">
                  <small>Submitted {dateLabel(req.createdAt)}</small>
                  {req.status === 'Pending' && (
                    <button
                      type="button"
                      className="subtle-button-danger"
                      onClick={() => handleWithdraw(req._id)}
                      disabled={withdrawingId === req._id}
                    >
                      {withdrawingId === req._id ? 'Withdrawing…' : 'Withdraw Request'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Req 88: Advising Student views Coordinator-approved extra-hours requests with itemized breakdown */}
        {extraHoursRequests.length > 0 && (
          <div style={{ marginTop: '28px' }}>
            <div className="section-heading" style={{ marginBottom: '14px' }}>
              <div>
                <div className="eyebrow">ACADEMIC ADVISING · FR88</div>
                <h4 style={{ margin: '4px 0 0', font: "500 16px 'Playfair Display', Georgia, serif", color: 'var(--ink)' }}>
                  Extra credit hours requests
                </h4>
                <p style={{ margin: '3px 0 0', color: 'var(--muted)', fontSize: 10 }}>
                  Advisor-submitted extra credit hour requests with itemized course costs and settlement status.
                </p>
              </div>
            </div>

            <div className="requests-container">
              {extraHoursRequests.map((req) => (
                <div className="advising-request-card" key={req.id}>
                  <div className="request-card-header">
                    <div>
                      <span className="request-type-badge">Extra Credit Hours</span>
                      <span className="request-hours-badge">+{req.requestedHours} hrs (Total: {req.totalHours}h / 34h max)</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <DisplayStatusPill status={req.displayStatus} />
                      <span className={`request-status-badge status-${req.coordinatorDecision.toLowerCase()}`}>
                        {req.displayStatus === 'Withdrawn' ? 'Not reviewed — withdrawn' : req.coordinatorDecision}
                      </span>
                      <span className="request-status-badge">
                        Settlement: {req.settlementStatus}
                      </span>
                    </div>
                  </div>

                  {/* Itemized pricing breakdown table (Req 88) */}
                  <div style={{ margin: '14px 0', overflowX: 'auto' }}>
                    <DataTable className="extra-hours-table" style={{ width: '100%', fontSize: 10 }}>
                      <thead>
                        <tr>
                          <th>Course</th>
                          <th>Type</th>
                          <th>Credit Hours</th>
                          <th>Price / Hour</th>
                          <th>Subtotal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(req.itemizedCost || req.courses || []).map((c, idx) => (
                          <tr key={idx}>
                            <td><b>{c.courseCode}</b> {c.courseName && `(${c.courseName})`}</td>
                            <td>
                              <span className={`extra-hours-badge ${c.isRepeated ? 'badge-repeated' : 'badge-new'}`}>
                                {c.isRepeated ? 'Repeated (EGP 1,000/h)' : 'New course (EGP 800/h)'}
                              </span>
                            </td>
                            <td>{c.creditHours} h</td>
                            <td>EGP {c.pricePerHour?.toLocaleString()}</td>
                            <td><b>EGP {c.subtotal?.toLocaleString()}</b></td>
                          </tr>
                        ))}
                        <tr className="total-row" style={{ borderTop: '2px solid var(--line)' }}>
                          <td colSpan={2}><b>Total Requested:</b></td>
                          <td><b>{req.requestedHours} h</b></td>
                          <td><b>Total Cost:</b></td>
                          <td style={{ color: '#c39a58', fontSize: 12, fontWeight: 700 }}>
                            EGP {req.totalCost?.toLocaleString()}
                          </td>
                        </tr>
                      </tbody>
                    </DataTable>
                  </div>

                  <div className="request-card-footer">
                    <div className="request-dates">
                      <span>Submitted by Advisor: {req.advisor?.fullName || 'Assigned Advisor'}</span>
                      {req.responseNote && <span> · Coordinator note: {req.responseNote}</span>}
                    </div>
                    {/* Req 90-95: settle, view the receipt / deferred confirmation, and history */}
                    <div className="extra-hours-card-actions">
                      {req.coordinatorDecision === 'Approved' && ['Awaiting Payment Choice', 'Failed', 'Cancelled'].includes(req.displayStatus) && (
                        <button type="button" className="btn-primary" onClick={() => setSettleRequest(req)}>
                          {req.displayStatus === 'Awaiting Payment Choice' ? 'Settle' : 'Settle again'}
                        </button>
                      )}
                      {req.displayStatus === 'Paid' && <button type="button" className="subtle-button" onClick={() => setReceiptId(req.id)}>View receipt</button>}
                      {req.displayStatus === 'Deferred to Next Installment' && <button type="button" className="subtle-button" onClick={() => setReceiptId(req.id)}>View deferred-payment confirmation</button>}
                      {['Paid', 'Deferred to Next Installment'].includes(req.displayStatus) && (
                        req.reversalRequest?.status === 'PENDING' ? (
                          <span className="workflow-label gold" title="Waiting for Coordinator review">
                            <i />Reversal Requested (Pending)
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="subtle-button"
                            style={{ color: 'var(--red)', borderColor: 'color-mix(in srgb, var(--red) 40%, var(--line))' }}
                            onClick={() => {
                              setReversalTarget(req);
                              setReversalReason('');
                              setReversalError('');
                            }}
                          >
                            {req.displayStatus === 'Paid' ? 'Request Refund' : 'Request Cancellation'}
                          </button>
                        )
                      )}
                      <button type="button" className="subtle-button" onClick={() => setHistoryId(req.id)}>History</button>
                    </div>
                  </div>
                  {req.reversalRequest?.status === 'REJECTED' && req.reversalRequest?.decisionNote && (
                    <div style={{ marginTop: 8, padding: '6px 10px', borderRadius: 4, background: 'var(--paper)', fontSize: 10, color: 'var(--muted)' }}>
                      <b>Reversal request rejected:</b> &ldquo;{req.reversalRequest.decisionNote}&rdquo;
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {reversalTarget && (
        <div className="extra-hours-modal-overlay" onClick={() => !reversalSubmitting && setReversalTarget(null)}>
          <div className="extra-hours-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Request financial reversal">
            <div className="extra-hours-modal-head">
              <div>
                <div className="eyebrow">FINANCIAL REVERSAL REQUEST</div>
                <h3>{reversalTarget.displayStatus === 'Paid' ? 'Request Extra-Hours Refund' : 'Request Deferred-Charge Cancellation'}</h3>
                <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 11 }}>
                  {reversalTarget.displayStatus === 'Paid'
                    ? `Requesting a refund of EGP ${reversalTarget.totalCost?.toLocaleString()} to your GUC Wallet.`
                    : `Requesting cancellation of your EGP ${reversalTarget.totalCost?.toLocaleString()} deferred charge.`}
                </p>
              </div>
              <button
                type="button"
                className="extra-hours-modal-close"
                onClick={() => setReversalTarget(null)}
                disabled={reversalSubmitting}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!reversalReason.trim()) {
                  setReversalError('Please explain why you are requesting this refund or cancellation.');
                  return;
                }
                try {
                  setReversalSubmitting(true);
                  setReversalError('');
                  await requestExtraHoursReversal(reversalTarget.id, reversalReason.trim());
                  setReversalTarget(null);
                  setReversalReason('');
                  loadRequests();
                } catch (err) {
                  setReversalError(err.message || 'Could not submit reversal request.');
                } finally {
                  setReversalSubmitting(false);
                }
              }}
            >
              <div className="extra-hours-modal-body">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, fontWeight: 600, color: 'var(--ink)' }}>
                  Reason for Refund / Cancellation
                  <textarea
                    value={reversalReason}
                    onChange={(e) => setReversalReason(e.target.value)}
                    placeholder="Explain why you are cancelling this extra-hours request..."
                    rows={4}
                    required
                    style={{ padding: 10, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 11 }}
                  />
                </label>
                {reversalError && (
                  <div className="slot-change-error" role="alert" style={{ margin: 0 }}>
                    <AlertCircle size={15} />
                    <div><b>Unable to submit</b><span>{reversalError}</span></div>
                  </div>
                )}
              </div>
              <div className="extra-hours-modal-footer">
                <button type="button" className="subtle-button" onClick={() => setReversalTarget(null)} disabled={reversalSubmitting}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={reversalSubmitting}>
                  {reversalSubmitting ? 'Submitting…' : 'Submit Reversal Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {settleRequest && (
        <ExtraHoursSettlementModal
          request={settleRequest}
          onClose={() => setSettleRequest(null)}
          onChanged={() => loadRequests()}
          onViewReceipt={(id) => setReceiptId(id)}
        />
      )}
      {receiptId && <ExtraHoursReceiptModal requestId={receiptId} onClose={() => setReceiptId(null)} />}
      {historyId && <ExtraHoursHistoryModal requestId={historyId} onClose={() => setHistoryId(null)} />}

      {/* Request Modal */}
      {activeModal && (
        <WorkspacePage title="Academic services" onBack={handleCloseModal}>
          <div className="advising-modal">
            <div className="advising-modal-header">
              <h4>{activeModal}</h4>
              <button
                type="button"
                className="close-btn"
                onClick={handleCloseModal}
                disabled={submitting}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="advising-modal-body">
                {formError && (
                  <p className="api-error" role="alert">
                    <span>{formError}</span>
                  </p>
                )}

                {activeModal === 'Mandatory Course Removal' && (
                  <div className="form-group">
                    <label>
                      Mandatory Course to Remove
                      {mandatoryCourses.length > 0 ? (
                        <select
                          className="filter-select"
                          value={selectedCourse}
                          onChange={(e) => setSelectedCourse(e.target.value)}
                        >
                          {mandatoryCourses.map((c) => (
                            <option key={c.courseCode} value={c.courseCode}>
                              {c.courseCode} — {c.courseName} ({c.status})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          placeholder="e.g. CSEN 301"
                          value={customCourse}
                          onChange={(e) => setCustomCourse(e.target.value)}
                          required
                        />
                      )}
                    </label>
                    <small className="field-hint">
                      You can only remove mandatory courses with failed or unattended attempts.
                    </small>
                  </div>
                )}

                {activeModal === 'Extra Hours' && (
                  <div className="form-group">
                    <label>
                      Requested Additional Credit Hours
                      <input
                        type="number"
                        min="1"
                        max="12"
                        value={extraHours}
                        onChange={(e) => setExtraHours(e.target.value)}
                        required
                      />
                    </label>
                    <small className="field-hint">
                      Maximum request is up to 12 additional hours beyond your allowance.
                    </small>
                  </div>
                )}

                {activeModal === 'Exit Exam' && (
                  <div className="form-group">
                    <label>
                      Course Code for Exit Exam
                      <input
                        type="text"
                        placeholder="e.g. CSEN 401"
                        value={customCourse}
                        onChange={(e) => setCustomCourse(e.target.value)}
                        required
                      />
                    </label>
                    <small className="field-hint">
                      Request an exit examination attempt for a remaining course.
                    </small>
                  </div>
                )}

                {activeModal === 'Graduation Plan' && (
                  <div className="form-group">
                    <label>
                      Expected Graduation Term
                      <input
                        type="text"
                        placeholder="e.g. Spring 2027"
                        value={gradTerm}
                        onChange={(e) => setGradTerm(e.target.value)}
                        required
                      />
                    </label>

                    <div style={{ marginTop: '10px' }}>
                      <label style={{ marginBottom: '6px' }}>Proposed Terms & Courses:</label>
                      {planTerms.map((term, tIdx) => (
                        <div
                          key={tIdx}
                          style={{
                            border: '1px solid var(--line, #333)',
                            padding: '10px',
                            borderRadius: '6px',
                            marginBottom: '10px',
                          }}
                        >
                          <input
                            type="text"
                            value={term.termName}
                            onChange={(e) => {
                              const updated = [...planTerms];
                              updated[tIdx].termName = e.target.value;
                              setPlanTerms(updated);
                            }}
                            placeholder="Term Name (e.g. Summer 2026)"
                            style={{ marginBottom: '8px' }}
                          />

                          {term.courses.map((crs, cIdx) => (
                            <div key={cIdx} style={{ display: 'flex', gap: '8px', marginBottom: '6px' }}>
                              <input
                                type="text"
                                placeholder="Course Code (e.g. CSEN 601)"
                                value={crs.courseCode}
                                onChange={(e) => {
                                  const updated = [...planTerms];
                                  updated[tIdx].courses[cIdx].courseCode = e.target.value;
                                  setPlanTerms(updated);
                                }}
                              />
                              <input
                                type="number"
                                placeholder="Credits"
                                style={{ width: '80px' }}
                                value={crs.creditHours}
                                onChange={(e) => {
                                  const updated = [...planTerms];
                                  updated[tIdx].courses[cIdx].creditHours = Number(e.target.value);
                                  setPlanTerms(updated);
                                }}
                              />
                            </div>
                          ))}

                          <button
                            type="button"
                            className="subtle-button"
                            style={{ fontSize: '11px', padding: '4px 8px' }}
                            onClick={() => handleAddCourseToTerm(tIdx)}
                          >
                            + Add Course
                          </button>
                        </div>
                      ))}

                      <button
                        type="button"
                        className="subtle-button"
                        style={{ fontSize: '11px', padding: '5px 10px', marginTop: '4px' }}
                        onClick={handleAddPlanTerm}
                      >
                        + Add Another Term
                      </button>
                    </div>
                  </div>
                )}

                <div className="form-group">
                  <label>
                    Reason / Justification
                    <textarea
                      rows={3}
                      placeholder="Explain why you are requesting this exception…"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      required
                    />
                  </label>
                </div>
              </div>

              <div className="advising-modal-footer">
                <button
                  type="button"
                  className="subtle-button"
                  onClick={handleCloseModal}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={submitting}
                >
                  {submitting ? 'Submitting…' : 'Submit Request'}
                </button>
              </div>
            </form>
          </div>
        </WorkspacePage>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Staff View

export function StaffAdvisingRequests({ onOpenStudent }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [advisorFilter, setAdvisorFilter] = useState('');
  const [advisorOptions, setAdvisorOptions] = useState([]);

  const { user } = useAuth();
  const isCoordinator = user?.role === 'COORDINATOR' || user?.role === 'ADMINISTRATOR';

  // Decision Modal
  const [activeItem, setActiveItem] = useState(null);
  const [decision, setDecision] = useState('Approved');
  const [responseNote, setResponseNote] = useState('');
  const [approvedHours, setApprovedHours] = useState(3);
  const [deciding, setDeciding] = useState(false);
  const [decisionError, setDecisionError] = useState('');

  // Load advisor filter options for Coordinators
  useEffect(() => {
    if (!isCoordinator) return;
    const controller = new AbortController();
    getAdvisingStudentFilters(controller.signal)
      .then((res) => {
        if (res?.advisors) setAdvisorOptions(res.advisors);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isCoordinator]);

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadStaffRequests = useCallback(async (signal) => {
    try {
      setLoading(true);
      setError('');
      const filters = {};
      if (typeFilter) filters.requestType = typeFilter;
      if (statusFilter) filters.status = statusFilter;
      if (search.trim()) filters.q = search.trim();
      if (isCoordinator && advisorFilter) filters.advisorId = advisorFilter;

      const res = await getAdvisingRequestsStaff(filters, signal);
      setRequests(res || []);
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message || 'Failed to load requests.');
    } finally {
      setLoading(false);
    }
  }, [typeFilter, statusFilter, search, advisorFilter, isCoordinator]);

  useEffect(() => {
    const controller = new AbortController();
    loadStaffRequests(controller.signal);
    return () => controller.abort();
  }, [loadStaffRequests]);

  const activeFilterCount =
    Number(Boolean(typeFilter)) +
    Number(Boolean(statusFilter)) +
    Number(Boolean(advisorFilter)) +
    Number(Boolean(searchInput.trim()));

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setTypeFilter('');
    setStatusFilter('');
    setAdvisorFilter('');
  };

  const handleOpenDecision = (item, dec) => {
    setActiveItem(item);
    setDecision(dec);
    setResponseNote('');
    setApprovedHours(item.requestedHours || 3);
    setDecisionError('');
  };

  const handleCloseDecision = () => {
    setActiveItem(null);
    setDecisionError('');
  };

  const handleConfirmDecision = async (e) => {
    e.preventDefault();
    if (!activeItem) return;

    try {
      setDeciding(true);
      setDecisionError('');

      await decideAdvisingRequestStaff(activeItem._id, {
        decision,
        responseNote: responseNote.trim(),
        approvedHours: activeItem.requestType === 'Extra Hours' ? Number(approvedHours) : undefined,
      });

      handleCloseDecision();
      loadStaffRequests();
    } catch (err) {
      setDecisionError(err.message || 'Failed to submit decision.');
    } finally {
      setDeciding(false);
    }
  };

  return (
    <section className="directory-panel slot-change-inbox staff-advising-requests" aria-labelledby="exception-requests-inbox-title">
      <div className="advisor-panel-head slot-change-heading">
        <div>
          <h3 id="exception-requests-inbox-title">Advising exception requests</h3>
          <p>Review and decide on student requests for mandatory course removal, extra credit hours, exit exams, and graduation plans.</p>
        </div>
        <button
          type="button"
          className="subtle-button"
          onClick={() => loadStaffRequests()}
          disabled={loading}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </div>

      <p className="slot-change-scope">
        <ShieldCheck size={14} />
        Advisors see requests from their assigned students. Coordinators see all advising-student requests.
      </p>

      {/* Filter toolbar matching native slot-request-filter-panel */}
      <div className="slot-request-filter-panel" aria-label="Search and filter exception requests">
        <label className="slot-request-search">
          <Search size={15} />
          <input
            type="text"
            placeholder="Search student ID, name, or email"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search by student ID, name, or email"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearchInput('');
                setSearch('');
              }}
            >
              <X size={13} />
            </button>
          )}
        </label>

        <label>
          <span>Request type</span>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by request type"
          >
            <option value="">All request types</option>
            {REQUEST_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>

        <label>
          <span>Request status</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by request status"
          >
            <option value="">All statuses</option>
            <option value="Pending">Pending</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Rejected</option>
            <option value="Withdrawn">Withdrawn</option>
          </select>
        </label>

        {isCoordinator ? (
          <label>
            <span>Advisor</span>
            <select
              value={advisorFilter}
              onChange={(e) => setAdvisorFilter(e.target.value)}
              aria-label="Filter by Advisor"
            >
              <option value="">All Advisors</option>
              {advisorOptions.map((adv) => (
                <option key={adv._id} value={adv._id}>
                  {adv.fullName}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="slot-request-own-scope">
            <span>Advisor scope</span>
            <b>Assigned students</b>
          </div>
        )}

        <button
          type="button"
          className="slot-request-clear-filters"
          onClick={clearFilters}
          disabled={!activeFilterCount}
        >
          Clear filters{activeFilterCount ? ` · ${activeFilterCount}` : ''}
        </button>
      </div>

      {error && (
        <div className="slot-change-error" role="alert" style={{ margin: '14px 18px' }}>
          <AlertCircle size={16} />
          <div><b>{error}</b></div>
          <button type="button" className="text-button" onClick={() => loadStaffRequests()}>Retry</button>
        </div>
      )}

      {loading && !requests.length && (
        <div className="empty-state" role="status" style={{ padding: '28px 0' }}>
          <RefreshCw size={18} className="spin" />
          <b>Loading requests</b>
          <span>Fetching exception requests…</span>
        </div>
      )}

      {!loading && !requests.length && (
        <div className="slot-change-empty" style={{ padding: '36px 18px', textAlign: 'center' }}>
          <b>{activeFilterCount ? 'No requests match these filters' : 'No exception requests yet'}</b>
          <span>{activeFilterCount ? 'Adjust or clear the filters to view more requests.' : 'New exception requests submitted by advising students will appear here.'}</span>
        </div>
      )}

      {/* List of cards */}
      {requests.length > 0 && (
        <div className="staff-requests-grid" style={{ padding: '16px 18px' }}>
          {requests.map((item) => (
            <article className="staff-request-card" key={item._id}>
              <div className="staff-request-header">
                <div>
                  <b className="student-name">{item.student?.fullName || 'Student'}</b>
                  <span className="student-meta">
                    {item.student?.studentId} · {item.student?.major} Sem {item.student?.semester} · GPA: {item.student?.gpa ?? 'N/A'}
                  </span>
                </div>
                <span className={`workflow-label ${item.status === 'Approved' ? 'green' : item.status === 'Pending' ? 'gold' : 'gray'}`}>
                  <i /> {item.status}
                </span>
              </div>

              <div className="staff-request-content">
                <div>
                  <span className="request-type-pill">{item.requestType}</span>
                  {item.courseCode && <strong> {item.courseCode}</strong>}
                  {item.requestedHours && <strong> +{item.requestedHours} Credit Hours</strong>}
                  <span className="term-pill"> · {item.academicTerm?.name}</span>
                </div>

                <p className="request-reason-text">"{item.reason}"</p>

                {item.responseNote && (
                  <p className="response-note-text">
                    <strong>Decision Note:</strong> {item.responseNote}
                    {item.respondedBy?.fullName && <small> ({item.respondedBy.fullName})</small>}
                  </p>
                )}
              </div>

              <div className="staff-request-actions">
                <small>Submitted {dateLabel(item.createdAt)}</small>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {item.status === 'Pending' ? (
                    <>
                      <button
                        type="button"
                        className="btn-primary-compact"
                        onClick={() => handleOpenDecision(item, 'Approved')}
                      >
                        <Check size={13} /> Approve
                      </button>
                      <button
                        type="button"
                        className="subtle-button-danger"
                        onClick={() => handleOpenDecision(item, 'Rejected')}
                      >
                        <X size={13} /> Reject
                      </button>
                    </>
                  ) : (
                    onOpenStudent && item.student?.studentId && (
                      <button
                        type="button"
                        className="subtle-button"
                        onClick={() => onOpenStudent(item.student.studentId)}
                      >
                        View Student <ChevronRight size={13} />
                      </button>
                    )
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="table-footer">
        <span>{error ? 'Request list unavailable' : `Showing ${requests.length} requests`}</span>
        <span>Review student exception requests and record advisor decisions</span>
      </div>

      {/* Decision Modal */}
      {activeItem && (
        <WorkspacePage title="Academic services" onBack={handleCloseDecision}>
          <div className="advising-modal">
            <div className="advising-modal-header">
              <h4>
                {decision === 'Approved' ? 'Approve' : 'Reject'} {activeItem.requestType}
              </h4>
              <button
                type="button"
                className="close-btn"
                onClick={handleCloseDecision}
                disabled={deciding}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleConfirmDecision}>
              <div className="advising-modal-body">
                {decisionError && (
                  <p className="api-error" role="alert">
                    <span>{decisionError}</span>
                  </p>
                )}

                <div style={{ fontSize: '12px', background: 'var(--surface, #141414)', padding: '10px', borderRadius: '6px' }}>
                  <div><strong>Student:</strong> {activeItem.student?.fullName} ({activeItem.student?.studentId})</div>
                  <div><strong>Request:</strong> {activeItem.requestType} {activeItem.courseCode || ''}</div>
                  <div><strong>Reason:</strong> "{activeItem.reason}"</div>
                </div>

                {activeItem.requestType === 'Extra Hours' && decision === 'Approved' && (
                  <div className="form-group">
                    <label>
                      Approved Credit Hours
                      <input
                        type="number"
                        min="1"
                        max="12"
                        value={approvedHours}
                        onChange={(e) => setApprovedHours(e.target.value)}
                        required
                      />
                    </label>
                    <small className="field-hint">
                      Student requested +{activeItem.requestedHours} hours. You may grant up to this or specify an alternative allowance.
                    </small>
                  </div>
                )}

                <div className="form-group">
                  <label>
                    Decision Note / Feedback
                    <textarea
                      rows={3}
                      placeholder={
                        decision === 'Approved'
                          ? 'Optional approval note or terms…'
                          : 'Provide the reason for rejection (required)…'
                      }
                      value={responseNote}
                      onChange={(e) => setResponseNote(e.target.value)}
                      required={decision === 'Rejected'}
                    />
                  </label>
                </div>
              </div>

              <div className="advising-modal-footer">
                <button
                  type="button"
                  className="subtle-button"
                  onClick={handleCloseDecision}
                  disabled={deciding}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={decision === 'Approved' ? 'btn-primary' : 'subtle-button-danger'}
                  disabled={deciding}
                >
                  {deciding ? 'Recording…' : `Confirm ${decision}`}
                </button>
              </div>
            </form>
          </div>
        </WorkspacePage>
      )}
    </section>
  );
}
