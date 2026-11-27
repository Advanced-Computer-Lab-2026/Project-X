import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  SlidersHorizontal,
  X,
  ChevronDown,
  Check,
  AlertCircle,
  ShieldCheck,
  ArrowRight,
  Clock3,
  CalendarClock,
  CircleDollarSign,
  Info,
} from 'lucide-react';
import { getExtraHoursRequests, decideExtraHoursRequest, getAdvisingStudentFilters, withdrawExtraHoursRequest } from './api.js';
import { useAuth } from '../hooks/useAuth.js';
import { dateLabel, timeLabel } from './format.js';
import { ExtraHoursHistory, ApiErrorPanel, fullDateTime } from './ExtraHoursHistory.jsx';
import './extraHoursRequests.css';

export function ExtraHoursRequests({ onOpenStudent }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filters and search
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [advisorFilter, setAdvisorFilter] = useState('');
  const [decisionFilter, setDecisionFilter] = useState('All');
  const [settlementOptionFilter, setSettlementOptionFilter] = useState('All');
  const [settlementStatusFilter, setSettlementStatusFilter] = useState('All');
  const [advisorOptions, setAdvisorOptions] = useState([]);

  // Modal and Decision state
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [responseNote, setResponseNote] = useState('');
  const [rejectionError, setRejectionError] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [toast, setToast] = useState(null);
  const [confirmWithdrawal, setConfirmWithdrawal] = useState(false);

  const { user } = useAuth();
  const isCoordinator = user?.role === 'COORDINATOR' || user?.role === 'ADMINISTRATOR';

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    window.setTimeout(() => setToast(null), 4000);
  };

  // Load advisors for filters
  useEffect(() => {
    if (!isCoordinator) return;
    const controller = new AbortController();
    getAdvisingStudentFilters(controller.signal)
      .then((data) => {
        if (data?.advisors) setAdvisorOptions(data.advisors);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isCoordinator]);

  // Debounce search input (Req 85)
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadRequests = useCallback(async (signal) => {
    try {
      setLoading(true);
      setError(null);
      const params = {};
      if (search) params.studentId = search;
      if (isCoordinator && advisorFilter) params.advisorId = advisorFilter;
      if (decisionFilter !== 'All') params.decision = decisionFilter;
      if (settlementOptionFilter !== 'All') params.settlementOption = settlementOptionFilter;
      if (settlementStatusFilter !== 'All') params.settlementStatus = settlementStatusFilter;

      const res = await getExtraHoursRequests(params, signal);
      const data = res?.requests ? res : (res?.data || { requests: [] });
      setRequests(data.requests || []);
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message || 'Failed to load requests.');
    } finally {
      setLoading(false);
    }
  }, [search, advisorFilter, decisionFilter, settlementOptionFilter, settlementStatusFilter, isCoordinator]);

  useEffect(() => {
    const controller = new AbortController();
    loadRequests(controller.signal);
    return () => controller.abort();
  }, [loadRequests]);

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setAdvisorFilter('');
    setDecisionFilter('All');
    setSettlementOptionFilter('All');
    setSettlementStatusFilter('All');
  };

  useEffect(() => {
    setRejectionError('');
  }, [selectedRequest?._id]);

  const handleDecision = async (decision) => {
    if (!selectedRequest) return;
    if (decision === 'Rejected' && !responseNote.trim()) {
      const msg = 'A response note is required when rejecting an extra-hours request.';
      setRejectionError(msg);
      showToast(msg, 'error');
      return;
    }

    try {
      setDeciding(true);
      await decideExtraHoursRequest(selectedRequest._id, {
        decision,
        responseNote: responseNote.trim(),
      });
      showToast(`Request ${decision.toLowerCase()} successfully.`);
      setSelectedRequest(null);
      setResponseNote('');
      setRejectionError('');
      loadRequests();
    } catch (err) {
      showToast(err.message || `Failed to ${decision.toLowerCase()} request.`, 'error');
    } finally {
      setDeciding(false);
    }
  };

  return (
    <div className="directory-panel extra-hours-panel">
      <div className="advisor-panel-head">
        <div>
          <h3>Extra-hours requests</h3>
          <p>Review advisor-submitted extra credit hour requests with itemized costs and eligibility verification.</p>
        </div>
        <span className="member-count">{requests.length} REQUESTS</span>
      </div>

      {/* Toolbar / Filters (Req 85 & 86) */}
      <div className="extra-hours-toolbar">
        <label>
          SEARCH BY STUDENT ID OR NAME
          <div className="slot-request-search">
            <Search size={14} />
            <input
              type="text"
              placeholder="e.g. 64-12345 or student name"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            {searchInput && (
              <button type="button" onClick={() => setSearchInput('')}>
                <X size={12} />
              </button>
            )}
          </div>
        </label>

        {isCoordinator && (
          <label>
            REQUESTING ADVISOR
            <select value={advisorFilter} onChange={(e) => setAdvisorFilter(e.target.value)}>
              <option value="">All advisors</option>
              {advisorOptions.map((adv) => (
                <option key={adv._id} value={adv._id}>
                  {adv.fullName}
                </option>
              ))}
            </select>
          </label>
        )}

        <label>
          REVIEW STATUS
          <select value={decisionFilter} onChange={(e) => setDecisionFilter(e.target.value)}>
            <option value="All">All decisions</option>
            <option value="Pending">Pending</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Rejected</option>
            <option value="Withdrawn">Withdrawn</option>
          </select>
        </label>

        <label>
          SETTLEMENT OPTION
          <select value={settlementOptionFilter} onChange={(e) => setSettlementOptionFilter(e.target.value)}>
            <option value="All">All options</option>
            <option value="None">None</option>
            <option value="Next Installment">Next Installment</option>
            <option value="Immediate Payment">Immediate Payment</option>
            <option value="Wallet">Wallet</option>
          </select>
        </label>

        <label>
          SETTLEMENT STATUS
          <select value={settlementStatusFilter} onChange={(e) => setSettlementStatusFilter(e.target.value)}>
            <option value="All">All statuses</option>
            <option value="Unsettled">Unsettled</option>
            <option value="Settled">Settled</option>
            <option value="Deferred">Deferred</option>
          </select>
        </label>

        <button
          type="button"
          className="slot-request-clear-filters"
          onClick={clearFilters}
          disabled={!searchInput && !advisorFilter && decisionFilter === 'All' && settlementOptionFilter === 'All' && settlementStatusFilter === 'All'}
        >
          Reset
        </button>
      </div>

      {/* Cards List (Req 84) */}
      {loading ? (
        <div className="empty-state">
          <Clock3 size={20} />
          <b>Loading extra-hours requests...</b>
        </div>
      ) : error ? (
        <div className="slot-change-error" role="alert">
          <AlertCircle size={16} />
          <div>
            <b>Failed to load requests</b>
            <span>{error}</span>
          </div>
        </div>
      ) : requests.length === 0 ? (
        <div className="empty-state">
          <CalendarClock size={22} />
          <b>No extra-hours requests match your filters.</b>
          <span>Adjust the search term or clear active filters.</span>
        </div>
      ) : (
        <div className="extra-hours-cards">
          {requests.map((item) => (
            <div key={item._id} className="extra-hours-card">
              <div className="extra-hours-card-top">
                <div>
                  <h4>
                    {item.student?.fullName}{' '}
                    <span style={{ color: 'var(--muted)', fontWeight: 400 }}>({item.student?.studentId})</span>
                  </h4>
                  <p>
                    Requested by Advisor <b>{item.advisor?.fullName || 'Academic Advisor'}</b> · Term:{' '}
                    {item.academicTerm?.name || 'Current Term'}
                  </p>
                </div>
                <div className="extra-hours-badges">
                  <span className={`extra-hours-badge badge-${item.withdrawnAt ? 'withdrawn' : item.coordinatorDecision.toLowerCase()}`}>
                    {item.withdrawnAt ? 'Withdrawn' : item.coordinatorDecision}
                  </span>
                  <span className="extra-hours-badge">
                    Settlement: {item.settlementStatus}
                  </span>
                </div>
              </div>

              <div className="extra-hours-grid">
                <div>
                  <dt>Extra hours requested</dt>
                  <dd>+{item.requestedHours} hrs</dd>
                </div>
                <div>
                  <dt>Total hours</dt>
                  <dd>{item.totalHours} hrs <small style={{ color: 'var(--muted)', fontWeight: 400 }}>({item.standardAllowance}h base)</small></dd>
                </div>
                <div>
                  <dt>Courses</dt>
                  <dd>{item.courses?.length || 0} course{item.courses?.length === 1 ? '' : 's'}</dd>
                </div>
                <div>
                  <dt>Total cost</dt>
                  <dd className="extra-hours-cost">EGP {item.totalCost?.toLocaleString()}</dd>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ font: '9px DM Mono, monospace', color: 'var(--muted)' }}>
                  Submitted: {dateLabel(item.createdAt)}
                  {item.graduatingWithinOneYear && (
                    <span style={{ marginLeft: 8, color: 'var(--teal)' }}>· Graduating in 1 year</span>
                  )}
                </span>
                <button
                  type="button"
                  className="slot-request-view-btn"
                  onClick={() => {
                    setSelectedRequest(item);
                    setResponseNote(item.responseNote || '');
                  }}
                >
                  View details & decision <ArrowRight size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Details & Decision Modal (Req 84 & Req 87) */}
      {selectedRequest && (
        <WorkspacePage title="Extra-hours request details" pageClassName="extra-hours-request-details-page" onBack={() => setSelectedRequest(null)}>
          <div className="extra-hours-modal" onClick={(e) => e.stopPropagation()}>
            <div className="extra-hours-modal-head">
              <div>
                <div className="eyebrow">EXTRA CREDIT HOURS REQUEST DETAILS</div>
                <h3>{selectedRequest.student?.fullName}</h3>
                <p className="extra-hours-detail-meta">
                  ID: {selectedRequest.student?.studentId} · Major: {selectedRequest.student?.major} · Semester {selectedRequest.student?.semester} · Advisor: {selectedRequest.advisor?.fullName}
                </p>
              </div>
              <button
                type="button"
                className="extra-hours-modal-close"
                onClick={() => setSelectedRequest(null)}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>

            <div className="extra-hours-modal-body">
              {/* Eligibility Verification Card */}
              <div className="extra-hours-eligibility-box">
                <b className="extra-hours-eligibility-title"><ShieldCheck size={17} /> Eligibility checks verified</b>
                <div className="extra-hours-eligibility-metrics">
                  <div><span>Standard allowance</span><strong>{selectedRequest.standardAllowance}h</strong></div>
                  <div><span>Extra hours requested</span><strong>+{selectedRequest.requestedHours}h</strong></div>
                  <div><span>Total hours · 34h maximum</span><strong>{selectedRequest.totalHours}h</strong></div>
                </div>
                <span className="extra-hours-eligibility-note">
                  {selectedRequest.eligibilityChecks?.remarks || 'Student is in good standing and meets credit progression requirements.'}
                </span>
              </div>

              {/* Itemized Courses & Costs Table (Req 84 & 88) */}
              <section className="extra-hours-detail-section">
                <h4 className="extra-hours-detail-section-title">
                  Courses and cost breakdown
                </h4>
                <DataTable className="extra-hours-table">
                  <thead>
                    <tr>
                      <th>Course</th>
                      <th>Type</th>
                      <th>Credit Hours</th>
                      <th>Hourly Rate</th>
                      <th>Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selectedRequest.itemizedCost || selectedRequest.courses || []).map((c, idx) => (
                      <tr key={idx}>
                        <td>
                          <b>{c.courseCode}</b>
                          {c.courseName && <div className="extra-hours-course-name">{c.courseName}</div>}
                        </td>
                        <td>
                          <span className={`extra-hours-badge ${c.isRepeated ? 'badge-repeated' : 'badge-new'}`}>
                            {c.isRepeated ? 'Repeated' : 'New course'}
                          </span>
                        </td>
                        <td>{c.creditHours} h</td>
                        <td>EGP {c.pricePerHour?.toLocaleString()} / h</td>
                        <td style={{ fontWeight: 600 }}>EGP {c.subtotal?.toLocaleString()}</td>
                      </tr>
                    ))}
                    <tr className="total-row">
                      <td colSpan={2}>Total extra hours</td>
                      <td><b>{selectedRequest.requestedHours} h</b></td>
                      <td>Total cost</td>
                      <td className="extra-hours-cost">
                        EGP {selectedRequest.totalCost?.toLocaleString()}
                      </td>
                    </tr>
                  </tbody>
                </DataTable>
              </section>

              {selectedRequest.reason && (
                <section className="extra-hours-detail-section extra-hours-rationale-section">
                  <h4 className="extra-hours-detail-section-title">Advisor rationale</h4>
                  <p className="extra-hours-rationale-note">
                    {selectedRequest.reason}
                  </p>
                </section>
              )}

              {/* Coordinator Decision Box (Req 87) */}
              {isCoordinator && !selectedRequest.withdrawnAt && selectedRequest.coordinatorDecision === 'Pending' ? (
                <div className="extra-hours-decision-box">
                  <div className="extra-hours-decision-title">
                    <Info size={17} />
                    <b>Coordinator decision</b>
                  </div>
                  <p className="extra-hours-decision-copy">
                    Approving confirms the eligibility rules and itemized cost, and makes the request available for the student to settle. Approval alone does not activate the extra hours or add the courses to the usable schedule.
                  </p>

                  <label className="extra-hours-response-field">
                    Response note {selectedRequest.coordinatorDecision === 'Pending' && <span style={{ fontWeight: 400, color: 'var(--muted)' }}>(Required for rejection)</span>}
                    <textarea
                      placeholder="Enter optional feedback for approval, or required rationale if rejecting..."
                      value={responseNote}
                      required
                      aria-invalid={Boolean(rejectionError)}
                      className={rejectionError ? 'is-invalid' : undefined}
                      onChange={(e) => {
                        setResponseNote(e.target.value);
                        if (rejectionError) setRejectionError('');
                      }}
                    />
                  </label>
                  {rejectionError && (
                    <div className="extra-hours-inline-error" role="alert">
                      <AlertCircle size={16} aria-hidden="true" />
                      <span>{rejectionError}</span>
                    </div>
                  )}

                  <div className="extra-hours-actions">
                    <button
                      type="button"
                      className="btn-danger subtle-button"
                      style={{ color: 'var(--red)', borderColor: 'var(--red)' }}
                      onClick={() => handleDecision('Rejected')}
                      disabled={deciding}
                    >
                      Reject request
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => handleDecision('Approved')}
                      disabled={deciding}
                    >
                      Approve for settlement
                    </button>
                  </div>
                </div>
              ) : (
                <div className="extra-hours-eligibility-box extra-hours-status-box">
                  <b className="extra-hours-status-title">Request status <span className={`extra-hours-badge badge-${selectedRequest.withdrawnAt ? 'withdrawn' : selectedRequest.coordinatorDecision.toLowerCase()}`}>{selectedRequest.withdrawnAt ? 'Withdrawn' : selectedRequest.coordinatorDecision}</span></b>
                  {selectedRequest.withdrawnAt && <span>Withdrawn by the submitting Advisor on {fullDateTime(selectedRequest.withdrawnAt)}. This request is closed and cannot receive a Coordinator decision.</span>}
                  {selectedRequest.responseNote && (
                    <span style={{ marginTop: 4 }}>Note: {selectedRequest.responseNote}</span>
                  )}
                  {selectedRequest.decidedAt && (
                    <span className="extra-hours-status-meta">
                      Decided on {dateLabel(selectedRequest.decidedAt)} at {timeLabel(selectedRequest.decidedAt)} by Coordinator {selectedRequest.coordinator?.fullName || ''}
                    </span>
                  )}
                </div>
              )}

              {user?.role === 'ADVISOR' && selectedRequest.canWithdraw && <div className="extra-hours-actions">
                <button type="button" className="subtle-button" onClick={() => setConfirmWithdrawal(true)}>Withdraw request</button>
              </div>}

              {/* Req 95: status events, decision and payment attempts (403 is shown by the history panel) */}
              <ExtraHoursHistory key={`${selectedRequest._id}-${selectedRequest.withdrawnAt || ''}`} requestId={selectedRequest._id} staff collapsible />
            </div>
          </div>
        </WorkspacePage>
      )}

      {confirmWithdrawal && selectedRequest && <WithdrawalConfirmation request={selectedRequest} onClose={() => setConfirmWithdrawal(false)} onSaved={updated => {
        setConfirmWithdrawal(false);
        setSelectedRequest(current => ({ ...current, ...updated }));
        showToast('Request withdrawn. Its details and history have been retained.');
        loadRequests();
      }} />}

      {/* Toast */}
      {toast && (
        <div className={`extra-hours-toast toast-${toast.type}`}>
          {toast.type === 'success' ? <Check size={14} /> : <AlertCircle size={14} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default ExtraHoursRequests;

function WithdrawalConfirmation({ request, onClose, onSaved }) {
  const dialog = useRef(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(null);
  useEffect(() => { const element = dialog.current; element.showModal(); return () => element.close(); }, []);
  const withdraw = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try { onSaved(await withdrawExtraHoursRequest(request._id)); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  return createPortal(<dialog ref={dialog} className="extra-hours-modal eh-withdraw-dialog" aria-labelledby="extra-hours-withdraw-title" aria-describedby="extra-hours-withdraw-description" aria-busy={busy} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="extra-hours-modal-head"><h3 id="extra-hours-withdraw-title">Withdraw extra-hours request?</h3></div>
    <div className="extra-hours-modal-body">
      <p id="extra-hours-withdraw-description">Withdraw the pending request for {request.student?.fullName} ({request.student?.studentId}) in {request.academicTerm?.name}? It will be closed before Coordinator review. Its details and history will remain available.</p>
      <p>You can submit a new request later. Approved, rejected, paid or deferred requests cannot be withdrawn.</p>
      <ApiErrorPanel error={error}/>
    </div>
    <div className="extra-hours-modal-footer"><button type="button" autoFocus className="subtle-button" disabled={busy} onClick={onClose}>Keep request</button><button type="button" className="danger-button" disabled={busy} onClick={withdraw}>{busy ? 'Withdrawing…' : 'Withdraw request'}</button></div>
  </dialog>, document.body);
}
