import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Check,
  CircleDollarSign,
  CreditCard,
  Download,
  LoaderCircle,
  RotateCcw,
  Search,
  ShieldAlert,
  Wallet,
  X,
} from 'lucide-react';
import DataTable from '../components/ui/DataTable.jsx';
import {
  getExtraHoursFinancialRecords,
  getExtraHoursFinancialRecordById,
  exportExtraHoursFinancialRecords,
  reverseExtraHoursFinancialRecord,
  rejectExtraHoursReversalRequest,
} from './api.js';
import { ExtraHoursHistory, fullDateTime, money } from './ExtraHoursHistory.jsx';
import './extraHoursRequests.css';
import './financial-records.css';

const STATUS_META = {
  SUCCEEDED: { label: 'Paid', tone: 'green' },
  OUTSTANDING: { label: 'Deferred', tone: 'gold' },
  REFUNDED: { label: 'Refunded', tone: 'gray' },
  CANCELLED: { label: 'Cancelled', tone: 'gray' },
  PENDING: { label: 'Pending', tone: 'gold' },
  FAILED: { label: 'Failed', tone: 'red' },
};

function StatusBadge({ status }) {
  const meta = STATUS_META[status] || { label: status || 'Unknown', tone: 'gray' };
  return (
    <span className={`workflow-label ${meta.tone}`}>
      <i />
      {meta.label}
    </span>
  );
}

function MethodIcon({ method }) {
  if (method === 'WALLET') return <Wallet size={13} color="var(--teal)" />;
  if (method === 'GATEWAY') return <CreditCard size={13} color="var(--teal)" />;
  return <CalendarClock size={13} color="#c39a58" />;
}

export function ExtraHoursFinancialRecords({ onOpenStudent }) {
  const [records, setRecords] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Req 99 & 100: search & filters
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [methodFilter, setMethodFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [reversalStatusFilter, setReversalStatusFilter] = useState('All');
  const [exporting, setExporting] = useState(false), [loadedFilters, setLoadedFilters] = useState(null);
  const filters = useMemo(() => ({ ...(search ? { q: search } : {}), ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}), ...(methodFilter !== 'All' ? { method: methodFilter } : {}),
    ...(statusFilter !== 'All' ? { status: statusFilter } : {}),
    ...(reversalStatusFilter !== 'All' ? { reversalStatus: reversalStatusFilter } : {}) }),
    [search, dateFrom, dateTo, methodFilter, statusFilter, reversalStatusFilter]);

  // Req 101 & 102: detail modal & reversal workflow
  const [selected, setSelected] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reversalReason, setReversalReason] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [rejectNote, setRejectNote] = useState('');
  const [reversing, setReversing] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    window.setTimeout(() => setToast(null), 4500);
  };

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadRecords = useCallback(async (signal) => {
    try {
      setLoading(true);
      setError(null);
      const data = await getExtraHoursFinancialRecords(filters, signal);
      if (signal?.aborted) return;
      setRecords(data?.records || []);
      setSummary(data?.summary || null);
      setLoadedFilters(filters);
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message || 'Failed to load financial records.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    const controller = new AbortController();
    loadRecords(controller.signal);
    return () => controller.abort();
  }, [loadRecords]);

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setDateFrom('');
    setDateTo('');
    setMethodFilter('All');
    setStatusFilter('All');
    setReversalStatusFilter('All');
  };

  const exportReady = !loading && !error && !exporting && records.length > 0 && loadedFilters === filters && searchInput.trim() === search;
  const downloadCsv = async () => {
    if (!exportReady) return;
    setExporting(true);
    try {
      const blob = await exportExtraHoursFinancialRecords(loadedFilters);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = `extra-hours-financial-records-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Financial records exported using the displayed search and filters.');
    } catch (failure) { showToast(`${failure.message} ${failure.hint || 'Reload the records and try again.'}`.trim(), 'error'); }
    finally { setExporting(false); }
  };

  const openDetails = async (rec) => {
    setSelected({ record: rec, history: [] });
    setReversalReason('');
    setConfirmText('');
    setRejectNote('');
    try {
      setDetailLoading(true);
      const full = await getExtraHoursFinancialRecordById(rec.id);
      if (full?.record) setSelected(full);
    } catch (err) {
      showToast(err.message || 'Could not refresh record details.', 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleReverse = async () => {
    if (!selected?.record) return;
    const cleanReason = reversalReason.trim();
    if (!cleanReason) {
      showToast('Enter a reason before confirming the refund or cancellation.', 'error');
      return;
    }
    if (confirmText.trim() !== selected.record.reference) {
      showToast(`Type "${selected.record.reference}" to confirm this action.`, 'error');
      return;
    }

    try {
      setReversing(true);
      const res = await reverseExtraHoursFinancialRecord(selected.record.id, cleanReason);
      setSelected({ record: res.record, history: res.history || [] });
      setConfirmText('');
      setReversalReason('');
      showToast(
        res.reversal?.action === 'REFUNDED_TO_WALLET'
          ? `Refunded ${money(res.record.amount)} to student wallet and revoked extra hours.`
          : 'Cancelled deferred charge from next installment and revoked extra hours.',
      );
      loadRecords();
    } catch (err) {
      showToast(`${err.message}${err.hint ? ` ${err.hint}` : ''}`, 'error');
    } finally {
      setReversing(false);
    }
  };

  const handleRejectReversal = async () => {
    if (!selected?.record) return;
    const cleanNote = rejectNote.trim();
    if (!cleanNote) {
      showToast('Enter a rejection note before rejecting this reversal request.', 'error');
      return;
    }
    try {
      setReversing(true);
      const res = await rejectExtraHoursReversalRequest(selected.record.id, cleanNote);
      setSelected({ record: res.record, history: res.history || [] });
      setRejectNote('');
      showToast('Financial-reversal request rejected; charge remains active.');
      loadRecords();
    } catch (err) {
      showToast(`${err.message}${err.hint ? ` ${err.hint}` : ''}`, 'error');
    } finally {
      setReversing(false);
    }
  };

  const hasFilters = Boolean(search || dateFrom || dateTo || methodFilter !== 'All' || statusFilter !== 'All' || reversalStatusFilter !== 'All');
  const activeRecord = selected?.record || null;

  return (
    <div className="extra-hours-panel">
      {/* KPI Summary Strip */}
      {summary && (
        <div className="eh-fin-kpis" aria-label="Extra-hours financial totals">
          <div className="eh-fin-kpi">
            <small>RECORDS IN VIEW</small>
            <b>{summary.totalCount}</b>
            <span>Matching current search &amp; filters</span>
          </div>
          <div className="eh-fin-kpi kpi-paid">
            <small>PAID (WALLET / GATEWAY)</small>
            <b>{money(summary.paidAmount)}</b>
            <span>{summary.paidCount} settled record{summary.paidCount === 1 ? '' : 's'}</span>
          </div>
          <div className="eh-fin-kpi kpi-deferred">
            <small>DEFERRED (NEXT INSTALLMENT)</small>
            <b>{money(summary.deferredAmount)}</b>
            <span>{summary.deferredCount} outstanding charge{summary.deferredCount === 1 ? '' : 's'}</span>
          </div>
          <div className="eh-fin-kpi kpi-reversed">
            <small>REFUNDED / CANCELLED</small>
            <b>{money(summary.reversedAmount)}</b>
            <span>{summary.reversedCount} reversed record{summary.reversedCount === 1 ? '' : 's'}</span>
          </div>
        </div>
      )}

      <div className="directory-panel">
        <div className="eh-fin-export-actions"><span className="table-muted">Export includes all matching records across table pages.</span><button type="button" className="subtle-button" disabled={!exportReady} onClick={downloadCsv}><Download size={15}/>{exporting ? 'Exporting…' : 'Export CSV'}</button></div>
        {/* Search & Filter Toolbar (Reqs 99 & 100) */}
        <div className="eh-fin-toolbar">
          <label>
            SEARCH STUDENT ID, #REQUEST ID, OR REFERENCE
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="e.g. 60-55555, #A1B2C3, WAL-..."
                aria-label="Search extra-hours financial records"
                style={{ paddingLeft: 28, paddingRight: searchInput ? 26 : 9 }}
              />
              <Search size={13} style={{ position: 'absolute', left: 9, color: 'var(--muted)', pointerEvents: 'none' }} />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => { setSearchInput(''); setSearch(''); }}
                  aria-label="Clear search"
                  style={{ position: 'absolute', right: 6, background: 'none', border: 0, color: 'var(--muted)', cursor: 'pointer', display: 'flex' }}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </label>

          <label>
            FROM DATE
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="From date" />
          </label>

          <label>
            TO DATE
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="To date" />
          </label>

          <label>
            SETTLEMENT OPTION
            <select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)} aria-label="Settlement option">
              <option value="All">All options</option>
              <option value="WALLET">Wallet</option>
              <option value="GATEWAY">Card Gateway</option>
              <option value="NEXT_INSTALLMENT">Next Installment</option>
            </select>
          </label>

          <label>
            STATUS
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Financial status">
              <option value="All">All statuses</option>
              <option value="SUCCEEDED">Paid</option>
              <option value="OUTSTANDING">Deferred (Outstanding)</option>
              <option value="REFUNDED">Refunded</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="PENDING">Pending</option>
              <option value="FAILED">Failed</option>
            </select>
          </label>

          <label>
            REVERSAL REQUESTS
            <select value={reversalStatusFilter} onChange={(e) => setReversalStatusFilter(e.target.value)} aria-label="Reversal request status">
              <option value="All">All records</option>
              <option value="PENDING">Pending review{summary?.pendingReversalCount ? ` (${summary.pendingReversalCount})` : ''}</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </label>

          <button
            type="button"
            className="subtle-button"
            onClick={clearFilters}
            disabled={!hasFilters}
            style={{ height: 34, fontSize: 10 }}
          >
            Clear
          </button>
        </div>

        {error && (
          <div className="api-error" role="alert" style={{ margin: 16 }}>
            <b>Could not load financial records</b>
            <span>{error}</span>
            <button type="button" className="text-button" onClick={() => loadRecords()}>Retry</button>
          </div>
        )}

        {loading ? (
          <div className="empty-state" role="status">
            <LoaderCircle size={22} />
            <b>Loading extra-hours financial records…</b>
            <span>Fetching payments, deferred charges, and reversal history.</span>
          </div>
        ) : records.length === 0 ? (
          <div className="empty-state">
            <CircleDollarSign size={22} />
            <b>{hasFilters ? 'No financial records match these filters' : 'No extra-hours financial records yet'}</b>
            <span>
              {hasFilters
                ? 'Try adjusting the date range, settlement option, status, or search term.'
                : 'Financial records appear once an advising student initiates payment or confirms deferral.'}
            </span>
            {hasFilters && <button type="button" className="text-button" onClick={clearFilters}>Clear filters</button>}
          </div>
        ) : (
          <div className="student-table-wrap">
            <DataTable className="student-table financial-records-table" aria-label="Extra credit hours financial records" pageSize={10}>
              <thead>
                <tr>
                  <th>STUDENT</th>
                  <th>REQUEST ID</th>
                  <th>SETTLEMENT OPTION</th>
                  <th>REFERENCE</th>
                  <th>AMOUNT</th>
                  <th>RELEVANT DATE</th>
                  <th>STATUS</th>
                  <th><span className="sr-only">Details</span></th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec) => (
                  <tr
                    key={rec.id}
                    tabIndex={0}
                    onClick={() => openDetails(rec)}
                    onKeyDown={(e) => e.key === 'Enter' && openDetails(rec)}
                  >
                    <td>
                      <div className="person-cell">
                        <span>
                          <b>{rec.student?.fullName || 'Unknown Student'}</b>
                          <small>{rec.student?.studentId || '—'}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <div>
                        <b style={{ fontFamily: "'DM Mono', monospace", fontSize: 10 }}>
                          #{String(rec.request?.id || '').slice(-6).toUpperCase()}
                        </b>
                        <small className="blocker-label">
                          {rec.term?.name || 'Term'} · +{rec.request?.requestedHours ?? '—'}h
                        </small>
                      </div>
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                        <MethodIcon method={rec.method} />
                        {rec.settlementOption}
                      </span>
                    </td>
                    <td>
                      <span className="eh-ref-pill">{rec.transactionOrDeferredRef}</span>
                    </td>
                    <td>
                      <b className="extra-hours-cost">{money(rec.amount, rec.currency)}</b>
                    </td>
                    <td>
                      <span className="date-label">{fullDateTime(rec.relevantDate)}</span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                        <StatusBadge status={rec.status} />
                        {rec.reversalRequest?.status === 'PENDING' && (
                          <span className="workflow-label gold" style={{ fontSize: 9 }}>
                            <i />Reversal Requested
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="row-open"
                        aria-label={`Open financial record ${rec.reference}`}
                        onClick={(e) => { e.stopPropagation(); openDetails(rec); }}
                      >
                        <ArrowRight size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
        )}
      </div>

      {/* Financial Record Detail & Reversal Modal (Reqs 101 & 102) */}
      {activeRecord && (
        <div className="extra-hours-modal-overlay" onClick={() => setSelected(null)}>
          <div className="extra-hours-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Financial record details">
            <div className="extra-hours-modal-head">
              <div>
                <div className="eyebrow">EXTRA-HOURS FINANCIAL RECORD · {activeRecord.reference}</div>
                <h3>{activeRecord.student?.fullName || 'Student Financial Record'}</h3>
                <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 11 }}>
                  ID: {activeRecord.student?.studentId || '—'} · Request #{String(activeRecord.request?.id || '').slice(-6).toUpperCase()} · {activeRecord.term?.name || 'Term'}
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <StatusBadge status={activeRecord.status} />
                <button
                  type="button"
                  className="extra-hours-modal-close"
                  onClick={() => setSelected(null)}
                  aria-label="Close details"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="extra-hours-modal-body">
              {detailLoading && (
                <div className="table-muted" style={{ fontSize: 10 }}>Refreshing latest record state…</div>
              )}

              {/* Key Metadata Grid */}
              <dl className="extra-hours-grid" style={{ margin: 0 }}>
                <div>
                  <dt>AMOUNT</dt>
                  <dd className="extra-hours-cost">{money(activeRecord.amount, activeRecord.currency)}</dd>
                </div>
                <div>
                  <dt>SETTLEMENT OPTION</dt>
                  <dd>{activeRecord.settlementOption}</dd>
                </div>
                <div>
                  <dt>{activeRecord.method === 'NEXT_INSTALLMENT' ? 'DEFERRED REFERENCE' : 'TRANSACTION REFERENCE'}</dt>
                  <dd><span className="eh-ref-pill">{activeRecord.transactionOrDeferredRef}</span></dd>
                </div>
                <div>
                  <dt>RELEVANT DATE</dt>
                  <dd>{fullDateTime(activeRecord.relevantDate)}</dd>
                </div>
              </dl>

              {activeRecord.method === 'NEXT_INSTALLMENT' && activeRecord.installmentLabel && (
                <div className="extra-hours-eligibility-box">
                  <b><CalendarClock size={14} color="#c39a58" /> Linked Installment</b>
                  <span>
                    {activeRecord.installmentLabel}
                    {activeRecord.installmentDeadline ? ` · Due ${fullDateTime(activeRecord.installmentDeadline)}` : ''}
                  </span>
                </div>
              )}

              {/* Itemized Courses */}
              {(activeRecord.request?.itemizedCost || activeRecord.request?.courses || []).length > 0 && (
                <div>
                  <div className="drawer-section-title" style={{ marginBottom: 6 }}>ITEMIZED COURSES &amp; HOURS</div>
                  <table className="extra-hours-table">
                    <thead>
                      <tr>
                        <th>Course</th>
                        <th>Type</th>
                        <th>Hours</th>
                        <th>Rate</th>
                        <th>Subtotal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(activeRecord.request?.itemizedCost || activeRecord.request?.courses || []).map((c, idx) => (
                        <tr key={idx}>
                          <td><b>{c.courseCode}</b> {c.courseName ? `· ${c.courseName}` : ''}</td>
                          <td>
                            <span className={`extra-hours-badge ${c.isRepeated ? 'badge-repeated' : 'badge-new'}`}>
                              {c.isRepeated ? 'Repeated' : 'New'}
                            </span>
                          </td>
                          <td>{c.creditHours}h</td>
                          <td>{money(c.pricePerHour)}/h</td>
                          <td><b>{money(c.subtotal)}</b></td>
                        </tr>
                      ))}
                      <tr className="total-row">
                        <td colSpan={4}>Total</td>
                        <td className="extra-hours-cost">{money(activeRecord.amount)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {/* Reversal Status Banner (if already Refunded or Cancelled) */}
              {['REFUNDED', 'CANCELLED'].includes(activeRecord.status) && (
                <div className="eh-reversal-done" role="status">
                  <b style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--ink)' }}>
                    <Check size={14} color="#4f8867" />
                    {activeRecord.status === 'REFUNDED'
                      ? 'Refunded to Student Wallet (Cannot be refunded twice)'
                      : 'Deferred Charge Cancelled (Removed from next installment without wallet credit)'}
                  </b>
                  <span style={{ color: 'var(--muted)' }}>
                    Reversed on {fullDateTime(activeRecord.reversedAt)}
                    {activeRecord.reversedBy?.fullName ? ` by ${activeRecord.reversedBy.fullName}` : ''}
                  </span>
                  {activeRecord.reversalReason && (
                    <span>Reason: &ldquo;{activeRecord.reversalReason}&rdquo;</span>
                  )}
                  {activeRecord.refundWalletTransactionId && (
                    <span style={{ color: 'var(--muted)' }}>
                      Wallet Credit Tx: <span className="eh-ref-pill">{activeRecord.refundWalletTransactionId}</span>
                    </span>
                  )}
                </div>
              )}

              {/* Student Pending Financial-Reversal Request Review (pre-requisite for FR-120) */}
              {activeRecord.reversalRequest?.status === 'PENDING' && (
                <div className="extra-hours-decision-box" role="region" aria-label="Pending student reversal request">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <b style={{ color: '#c39a58', fontSize: 11, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <AlertCircle size={14} /> Student Requested Financial Reversal
                    </b>
                    <span className="table-muted" style={{ fontSize: 9 }}>
                      Requested {fullDateTime(activeRecord.reversalRequest.requestedAt)}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 11, color: 'var(--ink)', background: 'var(--paper)', padding: '8px 10px', borderRadius: 4 }}>
                    &ldquo;{activeRecord.reversalRequest.reason}&rdquo;
                  </p>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 10, fontWeight: 600, color: 'var(--ink)' }}>
                    Reject Reversal Request <span style={{ fontWeight: 400, color: 'var(--muted)' }}>(Provide a note if rejecting; otherwise approve &amp; execute below)</span>
                    <textarea
                      value={rejectNote}
                      onChange={(e) => setRejectNote(e.target.value)}
                      placeholder="Explain why the student's refund/cancellation request is rejected..."
                    />
                  </label>
                  <div className="extra-hours-actions">
                    <button
                      type="button"
                      className="subtle-button"
                      onClick={handleRejectReversal}
                      disabled={reversing || !rejectNote.trim()}
                    >
                      {reversing ? 'Rejecting…' : 'Reject Reversal Request'}
                    </button>
                  </div>
                </div>
              )}

              {/* Req 102: Eligible Reversal Action Box */}
              {activeRecord.reversible && (
                <div className="eh-reversal-box">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldAlert size={15} color="var(--red)" />
                    <b style={{ color: 'var(--ink)', fontSize: 11 }}>
                      {activeRecord.status === 'SUCCEEDED'
                        ? 'Refund Paid Extra-Hours Charge'
                        : 'Cancel Unpaid Deferred Charge'}
                    </b>
                  </div>
                  <p style={{ margin: 0, color: 'var(--muted)', fontSize: 10, lineHeight: 1.5 }}>
                    {activeRecord.status === 'SUCCEEDED'
                      ? `Refunding credits ${money(activeRecord.amount)} back to the student's GUC Wallet, revokes +${activeRecord.request?.requestedHours ?? 0} extra hours, and removes unapplied extra-hours courses from the student's Draft schedule.`
                      : `Cancelling removes this ${money(activeRecord.amount)} charge from the next university installment without crediting the wallet, revokes +${activeRecord.request?.requestedHours ?? 0} extra hours, and removes unapplied extra-hours courses from the Draft schedule.`}
                  </p>

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 10, fontWeight: 600, color: 'var(--ink)' }}>
                    Cancellation / Reversal Reason <span style={{ fontWeight: 400, color: 'var(--muted)' }}>(Required)</span>
                    <textarea
                      value={reversalReason}
                      onChange={(e) => setReversalReason(e.target.value)}
                      placeholder="Explain why this request is being cancelled and refunded/removed..."
                    />
                  </label>

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 10, fontWeight: 600, color: 'var(--ink)' }}>
                    <span>
                      To confirm, type <span className="eh-ref-pill">{activeRecord.reference}</span> below
                    </span>
                    <input
                      type="text"
                      value={confirmText}
                      onChange={(e) => setConfirmText(e.target.value)}
                      placeholder={activeRecord.reference}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label={`Type ${activeRecord.reference} to confirm`}
                    />
                  </label>

                  <div className="extra-hours-actions">
                    <button
                      type="button"
                      className="danger-button"
                      onClick={handleReverse}
                      disabled={
                        reversing ||
                        !reversalReason.trim() ||
                        confirmText.trim() !== activeRecord.reference
                      }
                    >
                      <RotateCcw size={13} style={{ marginRight: 6 }} />
                      {reversing
                        ? 'Processing reversal…'
                        : activeRecord.status === 'SUCCEEDED'
                          ? `Refund ${money(activeRecord.amount)} to Student Wallet`
                          : 'Cancel Deferred Charge'}
                    </button>
                  </div>
                </div>
              )}

              {/* Full Status & Reversal History */}
              {activeRecord.request?.id && (
                <ExtraHoursHistory key={`${activeRecord.id}-${activeRecord.status}`} requestId={activeRecord.request.id} staff collapsible />
              )}
            </div>

            <div className="extra-hours-modal-footer">
              {onOpenStudent && activeRecord.student?.id && (
                <button
                  type="button"
                  className="subtle-button"
                  onClick={() => {
                    const id = activeRecord.student.id;
                    setSelected(null);
                    onOpenStudent(id);
                  }}
                >
                  Open Student Profile
                </button>
              )}
              <button type="button" className="subtle-button" onClick={() => setSelected(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`extra-hours-toast toast-${toast.type}`} role="status">
          {toast.type === 'success' ? <Check size={15} /> : <AlertCircle size={15} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default ExtraHoursFinancialRecords;
