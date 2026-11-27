import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import React, { useState, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  X,
  Check,
  ChevronRight,
  Search,
  AlertCircle,
  ShieldCheck,
  Info,
  Clock3,
} from 'lucide-react';
import {
  createMandatoryRemovalRequest,
  getAdvisingRequestsStaff,
  getAdvisingRequestByIdStaff,
  decideAdvisingRequestStaff,
  getAdvisingStudentFilters,
  getMyExtraHoursRequests,
  requestExtraHoursReversal,
} from './api.js';
import { dateLabel, timeLabel } from './format.js';
import { ExtraHoursSettlementModal, ExtraHoursReceiptModal } from './ExtraHoursSettlement.jsx';
import { ExtraHoursHistoryModal, DisplayStatusPill } from './ExtraHoursHistory.jsx';
import { useAuth } from '../hooks/useAuth.js';
import './slotChangeRequests.css';
import './advisingRequests.css';

export const MANDATORY_REMOVAL_REASON_CATEGORIES = [
  {
    value: 'Incorrect Mandatory Designation (First Makeup Eligibility)',
    label: 'Incorrect mandatory designation · First makeup eligibility',
    hint: 'Students always receive a first makeup attempt when eligible.',
  },
  {
    value: 'Incorrect Mandatory Designation (Second Makeup Eligibility)',
    label: 'Incorrect mandatory designation · Second makeup eligibility',
    hint: 'A second makeup is available only when the student has 1 or 2 failed courses.',
  },
  {
    value: 'Deferral (Completed > 157 Credit Hours)',
    label: 'Deferral · Completed more than 157 credit hours',
    hint: 'Applicable when deferring a mandatory course after completing over 157 hours.',
  },
  {
    value: 'Deferral (Restricted CS/Math/Physics Course Pair)',
    label: 'Deferral · Restricted CS, Math, or Physics course pair',
    hint: 'Applicable when two restricted CS, Math, or Physics courses fall in the same term.',
  },
  {
    value: 'Other Academic Justification',
    label: 'Other valid academic justification',
    hint: 'Provide a clear academic explanation for Coordinator review.',
  },
];

// ---------------------------------------------------------------- Student View (Extra Hours Settlement & History)

export function StudentAdvisingRequests({ termId }) {
  const [extraHoursRequests, setExtraHoursRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [settleRequest, setSettleRequest] = useState(null);
  const [receiptId, setReceiptId] = useState(null);
  const [historyId, setHistoryId] = useState(null);
  const [reversalTarget, setReversalTarget] = useState(null);
  const [reversalReason, setReversalReason] = useState('');
  const [reversalSubmitting, setReversalSubmitting] = useState(false);
  const [reversalError, setReversalError] = useState('');

  const loadRequests = useCallback(async (signal) => {
    if (!termId) return;
    try {
      setLoading(true);
      setError('');
      const extraRes = await getMyExtraHoursRequests({ termId }, signal);
      setExtraHoursRequests(Array.isArray(extraRes) ? extraRes : (extraRes?.data || []));
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message || 'Failed to load extra-hours requests.');
    } finally {
      setLoading(false);
    }
  }, [termId]);

  useEffect(() => {
    const controller = new AbortController();
    loadRequests(controller.signal);
    return () => controller.abort();
  }, [loadRequests]);

  if (!loading && !error && extraHoursRequests.length === 0) {
    return null;
  }

  return (
    <div className="directory-panel schedule-block advising-requests-card print-hide" aria-label="Extra credit hours requests">
      <div className="section-heading" style={{ marginBottom: '14px' }}>
        <div>
          <div className="eyebrow">ACADEMIC ADVISING · EXTRA HOURS</div>
          <h3>Extra credit hours requests</h3>
          <p style={{ margin: '3px 0 0', color: 'var(--muted)', fontSize: 10 }}>
            Advisor-submitted extra credit hour requests with itemized course costs and settlement status.
          </p>
        </div>
        <button
          type="button"
          className="subtle-button"
          onClick={() => loadRequests()}
          disabled={loading}
          title="Refresh extra-hours requests"
        >
          <RefreshCw size={13} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </div>

      {error && (
        <p className="api-error" role="alert" style={{ marginBottom: '12px' }}>
          <span>{error}</span>
        </p>
      )}

      {loading && !extraHoursRequests.length && <p role="status">Loading extra-hours requests…</p>}

      {extraHoursRequests.length > 0 && (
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
                    {req.coordinatorDecision}
                  </span>
                  <span className="request-status-badge">
                    Settlement: {req.settlementStatus}
                  </span>
                </div>
              </div>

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
      )}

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
    </div>
  );
}

// ---------------------------------------------------------------- FR 64: Advisor Request Removal Modal

export function MandatoryCourseRemovalModal({ student, course, termId = '', onClose, onSubmitted }) {
  const [reasonCategory, setReasonCategory] = useState(MANDATORY_REMOVAL_REASON_CATEGORIES[0].value);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const selectedCategoryMeta = MANDATORY_REMOVAL_REASON_CATEGORIES.find(
    (item) => item.value === reasonCategory
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('Provide a reason explaining why this mandatory course should be removed.');
      return;
    }

    try {
      setSubmitting(true);
      setError('');
      const res = await createMandatoryRemovalRequest({
        studentId: student._id,
        academicTermId: termId || undefined,
        courseCode: course.courseCode,
        reasonCategory,
        reason: reason.trim(),
      });
      onSubmitted?.(res);
      onClose();
    } catch (err) {
      setError(err?.message || 'Failed to submit mandatory-course removal request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <WorkspacePage title="Mandatory course removal" onBack={onClose}>
      <div className="advising-modal" onClick={(e) => e.stopPropagation()}>
        <div className="advising-modal-header">
          <div>
            <div className="eyebrow">MANDATORY COURSE REMOVAL</div>
            <h4>Request removal for {course.courseCode}</h4>
          </div>
          <button
            type="button"
            className="close-btn"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="advising-modal-body">
            {error && (
              <div className="slot-change-error" role="alert" style={{ margin: 0 }}>
                <AlertCircle size={15} />
                <div><b>{error}</b></div>
              </div>
            )}

            <div className="removal-summary-box">
              <div>
                <span>Student</span>
                <b>{student.fullName} · {student.studentId}</b>
              </div>
              <div>
                <span>Mandatory course</span>
                <b>{course.courseCode}{course.courseName ? ` — ${course.courseName}` : ''}</b>
              </div>
              {course.status && (
                <div>
                  <span>Record status</span>
                  <b style={{ textTransform: 'capitalize' }}>
                    {course.status}{course.grade ? ` (${course.grade})` : ''}
                  </b>
                </div>
              )}
            </div>

            <div className="form-group">
              <label>
                Reason category
                <select
                  value={reasonCategory}
                  onChange={(e) => setReasonCategory(e.target.value)}
                >
                  {MANDATORY_REMOVAL_REASON_CATEGORIES.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </label>
              {selectedCategoryMeta && (
                <small className="field-hint">{selectedCategoryMeta.hint}</small>
              )}
            </div>

            <div className="form-group">
              <label>
                Reason / Academic justification
                <textarea
                  rows={3}
                  placeholder="Explain the makeup eligibility, completed credit hours (> 157), or restricted CS/Math/Physics pair..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required
                  maxLength={2000}
                />
              </label>
            </div>
          </div>

          <div className="advising-modal-footer">
            <button
              type="button"
              className="subtle-button"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={submitting}
            >
              {submitting ? 'Submitting…' : 'Submit removal request'}
            </button>
          </div>
        </form>
      </div>
    </WorkspacePage>
  );
}

// ---------------------------------------------------------------- FR 65–69: Staff / Coordinator Queue, Search, Filter, Details & Decision

export function StaffAdvisingRequests({ onOpenStudent }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [advisorFilter, setAdvisorFilter] = useState('');
  const [submittedFrom, setSubmittedFrom] = useState('');
  const [submittedTo, setSubmittedTo] = useState('');
  const [advisorOptions, setAdvisorOptions] = useState([]);

  // Detail & Decision Modal (FR 68–69)
  const [detailItem, setDetailItem] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [responseNote, setResponseNote] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const [toast, setToast] = useState('');

  const { user } = useAuth();
  const isCoordinator = user?.role === 'COORDINATOR';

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

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadStaffRequests = useCallback(async (signal) => {
    try {
      setLoading(true);
      setError('');
      const filters = {};
      if (statusFilter) filters.status = statusFilter;
      if (search.trim()) filters.q = search.trim();
      if (isCoordinator && advisorFilter) filters.advisorId = advisorFilter;
      if (submittedFrom) filters.submittedFrom = submittedFrom;
      if (submittedTo) filters.submittedTo = submittedTo;

      const res = await getAdvisingRequestsStaff(filters, signal);
      setRequests(res || []);
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message || 'Failed to load requests.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, advisorFilter, submittedFrom, submittedTo, isCoordinator]);

  useEffect(() => {
    const controller = new AbortController();
    loadStaffRequests(controller.signal);
    return () => controller.abort();
  }, [loadStaffRequests]);

  const activeFilterCount =
    Number(Boolean(statusFilter)) +
    Number(Boolean(advisorFilter)) +
    Number(Boolean(searchInput.trim())) +
    Number(Boolean(submittedFrom)) +
    Number(Boolean(submittedTo));

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatusFilter('');
    setAdvisorFilter('');
    setSubmittedFrom('');
    setSubmittedTo('');
  };

  const handleOpenDetails = async (item) => {
    setDetailItem(item);
    setResponseNote(item.responseNote || '');
    setDecisionError('');
    setDetailError('');
    setDetailLoading(true);
    try {
      const full = await getAdvisingRequestByIdStaff(item._id);
      if (full) setDetailItem(full);
    } catch (err) {
      setDetailError(err.message || 'Could not refresh request details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCloseDetails = () => {
    setDetailItem(null);
    setDecisionError('');
    setDetailError('');
  };

  const handleDecision = async (decision) => {
    if (!detailItem) return;
    if (!responseNote.trim()) {
      setDecisionError('Please provide a response note before recording your decision.');
      return;
    }

    try {
      setDeciding(true);
      setDecisionError('');
      await decideAdvisingRequestStaff(detailItem._id, {
        decision,
        responseNote: responseNote.trim(),
      });
      setToast(`Request ${decision.toLowerCase()} for ${detailItem.courseCode}.`);
      window.setTimeout(() => setToast(''), 4000);
      handleCloseDetails();
      loadStaffRequests();
    } catch (err) {
      setDecisionError(err.message || 'Failed to record decision.');
    } finally {
      setDeciding(false);
    }
  };

  return (
    <section className="directory-panel slot-change-inbox staff-advising-requests" aria-labelledby="removal-requests-inbox-title">
      <div className="advisor-panel-head slot-change-heading">
        <div>
          <h3 id="removal-requests-inbox-title">Mandatory course removal requests</h3>
          <p>
            Review Advisor requests to remove a mandatory course from the mandatory list and any unprocessed draft schedules.
          </p>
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
        {isCoordinator
          ? 'Coordinators review all Advisor-submitted removal requests. Approval removes the course from the mandatory list and any unprocessed draft schedule.'
          : 'Advisors see mandatory-course removal requests submitted for their assigned students. Coordinator approval is required.'}
      </p>

      {/* Search (FR 66) & Filter Toolbar (FR 67) */}
      <div className="slot-request-filter-panel" aria-label="Search and filter mandatory course removal requests">
        <div className="removal-request-search">
          <Search size={15} />
          <input
            type="text"
            placeholder="Search student ID, course code, or Advisor name/email"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search by student ID, course code, or Advisor name or GUC email"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={(event) => {
                setSearchInput('');
                setSearch('');
                event.currentTarget.parentElement.querySelector('input')?.focus();
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>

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
          </select>
        </label>

        {isCoordinator ? (
          <label>
            <span>Submitting Advisor</span>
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

        <label>
          <span>Submitted from</span>
          <input
            type="date"
            value={submittedFrom}
            max={submittedTo || undefined}
            onChange={(e) => setSubmittedFrom(e.target.value)}
            aria-label="Filter from submission date"
          />
        </label>

        <label>
          <span>Submitted to</span>
          <input
            type="date"
            value={submittedTo}
            min={submittedFrom || undefined}
            onChange={(e) => setSubmittedTo(e.target.value)}
            aria-label="Filter through submission date"
          />
        </label>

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
          <span>Fetching mandatory-course removal requests…</span>
        </div>
      )}

      {!loading && !requests.length && (
        <div className="slot-change-empty" style={{ padding: '36px 18px', textAlign: 'center' }}>
          <b>{activeFilterCount ? 'No requests match these filters' : 'No mandatory-course removal requests yet'}</b>
          <span>
            {activeFilterCount
              ? 'Adjust or clear the search and filter fields to see more requests.'
              : 'Requests submitted by Advisors for mandatory course removals will appear here.'}
          </span>
        </div>
      )}

      {/* Search/Filter Results (FR 65 & FR 68) */}
      {requests.length > 0 && (
        <div className="slot-change-cards" style={{ paddingTop: 14 }}>
          {requests.map((item) => {
            const submittingAdvisor = item.requestedBy?.fullName || 'Not recorded';
            return (
              <article
                className="slot-request-card slot-request-card-selectable"
                key={item._id}
                tabIndex={0}
                onClick={() => handleOpenDetails(item)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    handleOpenDetails(item);
                  }
                }}
                aria-label={`Open removal request details for ${item.student?.fullName || 'student'} · ${item.courseCode}`}
              >
                <div className="slot-request-card-top">
                  <div className="slot-request-person">
                    <b>{item.student?.fullName || 'Student'} · {item.student?.studentId}</b>
                    <span>
                      {item.student?.major} Sem {item.student?.semester} · Requested by {submittingAdvisor}
                      {item.requestedBy?.email ? ` (${item.requestedBy.email})` : ''}
                    </span>
                  </div>
                  <span className={`slot-request-status status-${String(item.status || '').toLowerCase()}`}>
                    <i /> {item.status}
                  </span>
                </div>

                <h4>
                  {item.courseCode}
                  {item.courseName ? ` · ${item.courseName}` : ''}
                  {item.reasonCategory && <span> · {item.reasonCategory}</span>}
                </h4>
                <p>"{item.reason}"</p>

                <div className="slot-request-card-bottom" style={{ marginTop: 10 }}>
                  <span>Submitted {dateLabel(item.createdAt)}</span>
                  <button
                    type="button"
                    className="slot-request-view-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenDetails(item);
                    }}
                  >
                    View details <ChevronRight size={13} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="table-footer">
        <span>{error ? 'Request list unavailable' : `Showing ${requests.length} request${requests.length === 1 ? '' : 's'}`}</span>
        <span>Select any request to inspect details and record Coordinator decisions</span>
      </div>

      {/* Details & Decision Modal (FR 68–69) */}
      {detailItem && (
        <WorkspacePage title="Mandatory course removal details" onBack={handleCloseDetails}>
          <div className="slot-request-modal-container" onClick={(e) => e.stopPropagation()}>
            <div className="slot-request-modal-header">
              <div>
                <div className="eyebrow">MANDATORY COURSE REMOVAL</div>
                <h3>
                  {detailItem.courseCode}
                  {detailItem.courseName ? ` · ${detailItem.courseName}` : ''}
                </h3>
                <p className="slot-request-modal-course-name">
                  Submitted {dateLabel(detailItem.createdAt)} at {timeLabel(detailItem.createdAt)}
                </p>
              </div>
              <div className="slot-request-modal-header-actions">
                <span className={`slot-request-status status-${String(detailItem.status || '').toLowerCase()}`}>
                  <i /> {detailItem.status}
                </span>
                <button
                  type="button"
                  className="slot-request-modal-close"
                  onClick={handleCloseDetails}
                  disabled={deciding}
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="slot-request-modal-body">
              {detailError && (
                <div className="slot-change-error" role="alert" style={{ margin: 0 }}>
                  <AlertCircle size={15} />
                  <div><b>{detailError}</b></div>
                </div>
              )}

              {/* Student Details */}
              <div className="slot-request-modal-section">
                <div className="slot-request-modal-section-title">
                  <h5>Student record</h5>
                  {onOpenStudent && detailItem.student?.studentId && (
                    <button
                      type="button"
                      className="subtle-button slot-request-link-btn"
                      onClick={() => {
                        const targetStudentId = detailItem.student.studentId;
                        handleCloseDetails();
                        onOpenStudent(targetStudentId);
                      }}
                    >
                      Open student record <ChevronRight size={12} />
                    </button>
                  )}
                </div>
                <dl className="slot-request-grid-3">
                  <div><dt>Full Name</dt><dd>{detailItem.student?.fullName || '—'}</dd></div>
                  <div><dt>Student ID</dt><dd>{detailItem.student?.studentId || '—'}</dd></div>
                  <div><dt>GUC Email</dt><dd>{detailItem.student?.email || '—'}</dd></div>
                  <div><dt>Major / Semester</dt><dd>{detailItem.student?.major} · Sem {detailItem.student?.semester}</dd></div>
                  <div><dt>GPA</dt><dd>{detailItem.student?.gpa ?? '—'}</dd></div>
                  <div><dt>Standing</dt><dd>{detailItem.student?.standing || '—'}</dd></div>
                </dl>
              </div>

              {/* Advisor & Reason */}
              <div className="slot-request-modal-section">
                <div className="slot-request-modal-section-title">
                  <h5>Advisor submission & reason</h5>
                </div>
                <dl className="slot-request-grid-2">
                  <div><dt>Submitting Advisor</dt><dd>{detailItem.requestedBy?.fullName || 'Not recorded'}</dd></div>
                  <div><dt>Advisor GUC Email</dt><dd>{detailItem.requestedBy?.email || '—'}</dd></div>
                  {detailItem.reasonCategory && (
                    <div style={{ gridColumn: '1 / -1' }}>
                      <dt>Case / Category</dt>
                      <dd>{detailItem.reasonCategory}</dd>
                    </div>
                  )}
                </dl>
                <div className="slot-request-note-box">
                  <p>{detailItem.reason}</p>
                </div>
              </div>

              {/* Unprocessed draft impact note */}
              {detailItem.status === 'Pending' && (
                <div className="slot-request-notice pending">
                  <Info size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <b>Draft Schedule & Mandatory List Impact</b>
                    {detailLoading
                      ? 'Checking unprocessed draft schedules…'
                      : detailItem.unprocessedDrafts?.length > 0
                        ? `This course is currently in ${detailItem.unprocessedDrafts.map((d) => `${d.termName} (${d.status})`).join(', ')}. Approval will remove it from the mandatory list and from that unprocessed schedule automatically.`
                        : 'Approval removes this course from the student’s mandatory list and any unprocessed draft schedule. Rejection leaves it mandatory.'}
                  </div>
                </div>
              )}

              {/* Coordinator Decision Box (FR 69) */}
              {detailItem.status === 'Pending' ? (
                isCoordinator ? (
                  <div className="slot-request-modal-section">
                    <div className="slot-request-modal-section-title">
                      <h5>Coordinator decision</h5>
                    </div>

                    {decisionError && (
                      <div className="slot-change-error" role="alert" style={{ margin: '0 0 10px' }}>
                        <AlertCircle size={15} />
                        <div><b>{decisionError}</b></div>
                      </div>
                    )}

                    <div className="slot-decision-panel">
                      <label className="slot-decision-note-label">
                        <span>Response note <em>(required)</em></span>
                        <textarea
                          rows={3}
                          placeholder="Explain why this mandatory course removal request is approved or rejected…"
                          value={responseNote}
                          onChange={(e) => setResponseNote(e.target.value)}
                          maxLength={2000}
                        />
                      </label>

                      <div className="slot-decision-actions">
                        <span className="slot-char-count">{responseNote.length}/2000</span>
                        <div className="slot-decision-buttons">
                          <button
                            type="button"
                            className="slot-btn-reject"
                            onClick={() => handleDecision('Rejected')}
                            disabled={deciding}
                          >
                            <X size={13} /> {deciding ? 'Saving…' : 'Reject'}
                          </button>
                          <button
                            type="button"
                            className="btn-primary"
                            onClick={() => handleDecision('Approved')}
                            disabled={deciding}
                          >
                            <Check size={13} /> {deciding ? 'Saving…' : 'Approve removal'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="slot-request-notice">
                    <Clock3 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                    <div>
                      <b>Awaiting Coordinator review</b>
                      Only a Coordinator can approve or reject mandatory-course removal requests.
                    </div>
                  </div>
                )
              ) : (
                <div className={`slot-request-notice ${String(detailItem.status).toLowerCase()}`}>
                  <Check size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <b>Decision recorded: {detailItem.status}</b>
                    <div>{detailItem.responseNote || 'No response note recorded.'}</div>
                    {detailItem.respondedBy?.fullName && (
                      <div style={{ marginTop: 4, opacity: 0.85 }}>
                        By {detailItem.respondedBy.fullName} ({detailItem.respondedBy.email})
                        {detailItem.respondedAt ? ` · ${dateLabel(detailItem.respondedAt)}` : ''}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </WorkspacePage>
      )}

      {toast && (
        <div className="slot-modal-toast slot-change-success" role="status">
          {toast}
        </div>
      )}
    </section>
  );
}
