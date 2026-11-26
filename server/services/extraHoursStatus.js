// One place that decides how an extra-hours request is described to people (Reqs 88-95): the display status,
// the history entries and the history timeline. Pure functions, no database access.

// settlementStatus (stored on the request) -> label shown for an APPROVED request.
const SETTLEMENT_LABELS = Object.freeze({
  Unsettled: 'Awaiting Payment Choice',
  Pending: 'Awaiting Payment Choice',
  Settled: 'Paid',
  Deferred: 'Deferred to Next Installment',
  Failed: 'Failed',
  Cancelled: 'Cancelled',
  Refunded: 'Refunded',
});

// History event names (statusHistory[].status). Generic strings so later requirements (withdrawal, refund) only append.
export const HISTORY_EVENTS = Object.freeze({
  SUBMITTED: 'Submitted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  CHOICE_RECORDED: 'Payment Choice Recorded',
  PAYMENT_PENDING: 'Payment Pending',
  PAID: 'Paid',
  PAYMENT_RECEIVED_ACTIVATION_PENDING: 'Payment Received - Activation Pending',
  DEFERRED: 'Deferred to Next Installment',
  FAILED: 'Failed',
  REVERSAL_REQUESTED: 'Reversal Requested',
  REVERSAL_REJECTED: 'Reversal Request Rejected',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
});

// { decision, settlementLabel, displayStatus }
// Pending and Rejected requests have no settlement label; their display status is the Coordinator decision.
export function getExtraHoursDisplayStatus(request) {
  const decision = request?.coordinatorDecision || 'Pending';
  if (request?.withdrawnAt) return { decision, settlementLabel: null, displayStatus: 'Withdrawn' };
  if (decision !== 'Approved') return { decision, settlementLabel: null, displayStatus: decision };
  const settlementLabel = SETTLEMENT_LABELS[request?.settlementStatus || 'Unsettled'] || SETTLEMENT_LABELS.Unsettled;
  return { decision, settlementLabel, displayStatus: settlementLabel };
}

export function historyEntry(status, { actorId = null, actorRole = '', note = '', at = new Date() } = {}) {
  return { status, at, actorId: actorId || null, actorRole: actorRole || '', note: note || '' };
}

const idOf = (value) => (value && value._id ? value._id : value) ?? null;

// Timeline of a request. Requests created before statusHistory existed get the missing Submitted / decision /
// settled events synthesised from their timestamps, so old and new requests read the same.
export function buildStatusEvents(request) {
  const recorded = (Array.isArray(request?.statusHistory) ? request.statusHistory : []).map((item) => ({
    status: item.status,
    at: item.at,
    actor: { id: item.actorId ? String(item.actorId) : null, role: item.actorRole || null },
    note: item.note || '',
  }));
  const has = (status) => recorded.some((event) => event.status === status);
  const synthesised = [];
  if (request?.createdAt && !has(HISTORY_EVENTS.SUBMITTED)) {
    synthesised.push({ status: HISTORY_EVENTS.SUBMITTED, at: request.createdAt, actor: { id: idOf(request.advisor) ? String(idOf(request.advisor)) : null, role: 'ADVISOR' }, note: '' });
  }
  if (request?.decidedAt && ['Approved', 'Rejected'].includes(request.coordinatorDecision) && !has(request.coordinatorDecision)) {
    synthesised.push({
      status: request.coordinatorDecision, at: request.decidedAt,
      actor: { id: idOf(request.coordinator) ? String(idOf(request.coordinator)) : null, role: 'COORDINATOR' },
      note: request.responseNote || '',
    });
  }
  if (request?.settledAt && ['Settled', 'Deferred'].includes(request.settlementStatus)) {
    const status = request.settlementStatus === 'Settled' ? HISTORY_EVENTS.PAID : HISTORY_EVENTS.DEFERRED;
    if (!has(status)) {
      synthesised.push({ status, at: request.settledAt, actor: { id: request.student ? String(idOf(request.student)) : null, role: 'ADVISING_STUDENT' }, note: '' });
    }
  }
  return [...synthesised, ...recorded].sort((a, b) => new Date(a.at) - new Date(b.at));
}
