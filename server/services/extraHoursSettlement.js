// Reqs 90-95: settling an APPROVED extra-hours request - choice, wallet payment, gateway payment (+ retry), deferral to
// the next installment, receipt and history. Business logic only; the controller does the HTTP.
//
// Every function takes the student id from the login (never from the URL) and loads the request with BOTH the request
// id and the student id, so somebody else's request and a request that does not exist look exactly the same (404).
// Clock, gateway and models are injectable/stubbable: options { now, gateway }.
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExtraHoursSettlement, { ACTIVE_SETTLEMENT_STATUSES } from '../models/ExtraHoursSettlement.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Wallet from '../models/Wallet.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { postWalletTransaction, WalletLedgerError } from './walletLedger.js';
import { inTransaction } from './advisingSlots.js';
import { assertCanActivate, activateExtraHours } from './extraHoursActivation.js';
import { findNextInstallment, installmentPreview } from './tuitionInstallments.js';
import { getPaymentGateway } from './paymentGateway.js';
import { getExtraHoursDisplayStatus, buildStatusEvents, historyEntry, HISTORY_EVENTS } from './extraHoursStatus.js';
import { SettlementError, ACTIVATION_NOT_POSSIBLE } from './extraHoursErrors.js';
import { notifyExtraHoursSettlement } from './extraHoursNotifications.js';

// ---- Money scale. 1 wallet unit = 1 EGP. This is the ONLY place that converts EGP to wallet units.
export const WALLET_UNITS_PER_EGP = 1;
export const egpToWalletUnits = (totalCost) => Math.round(Number(totalCost) * WALLET_UNITS_PER_EGP);

export const CURRENCY = 'EGP';
export const CANCELLED_WHILE_PENDING_REASON = 'You cancelled this payment before the payment provider finished processing it.';
export const CANCELLED_WHILE_PENDING_NOTE = "Your earlier payment was cancelled. If Paymob still completes it, we'll match it to your request automatically; do not pay twice unless the first fails.";
export const WALLET_SOURCE_TYPE = 'EXTRA_HOURS_PAYMENT';
export const walletEventId = (requestId) => `extra-hours:${requestId}:payment`;
export const CHOICE_OPTIONS = Object.freeze({ PAY_NOW: 'Immediate Payment', DEFER: 'Next Installment' });
const SETTLED_STATUSES = ['Settled', 'Deferred'];
const CLOSED_ATTEMPT_STATUSES = ['FAILED', 'CANCELLED'];
const STUDENT_ROLE = 'ADVISING_STUDENT';
const isActiveSettlementKeyConflict = (error) => error?.code === 11000
  && Object.prototype.hasOwnProperty.call(error.keyPattern || {}, 'activeKey');

const err = (status, code, message, hint) => new SettlementError(status, code, message, hint);
const isId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);
const sess = (query, session) => (session ? query.session(session) : query);
const actorOf = (studentId) => ({ id: studentId, role: STUDENT_ROLE });

async function runTransaction(work) {
  try {
    return await inTransaction(work);
  } catch (error) {
    if (error?.message?.includes('Transaction numbers are only allowed')) {
      throw err(503, 'SETTLEMENT_TRANSACTION_UNAVAILABLE', 'Payments need MongoDB transaction support, which is unavailable on this database deployment.',
        'Please try again later. If it keeps happening, contact support.');
    }
    throw error;
  }
}

const makeReference = (prefix, now) => `${prefix}-${now.getUTCFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

// ---------------------------------------------------------------- loading and guards
export function assertRequestId(requestId) {
  if (!isId(requestId)) throw err(400, 'INVALID_REQUEST_ID', 'The request id is not valid.', 'Open the request from your extra-hours list instead of typing its id.');
}
export function assertAttemptId(attemptId) {
  if (!isId(attemptId)) throw err(400, 'INVALID_ATTEMPT_ID', 'The payment attempt id is not valid.', 'Use the attempt id returned when the payment was started.');
}

export async function loadOwnRequest(studentId, requestId, { session = null } = {}) {
  assertRequestId(requestId);
  const request = await sess(ExtraHoursRequest.findOne({ _id: requestId, student: studentId }), session).lean();
  if (!request) throw err(404, 'REQUEST_NOT_FOUND', 'Extra-hours request not found.', 'Check the request in your extra-hours list.');
  return request;
}

function assertSettleable(request) {
  if (request.coordinatorDecision !== 'Approved') {
    throw err(409, 'REQUEST_NOT_APPROVED', 'This extra-hours request has not been approved by the Coordinator.', 'You can pay or defer only after the Coordinator approves the request.');
  }
  if (SETTLED_STATUSES.includes(request.settlementStatus)) {
    throw err(409, 'ALREADY_SETTLED', request.settlementStatus === 'Settled' ? 'This request has already been paid.' : 'This request has already been deferred to the next installment.',
      'Open your receipt or confirmation instead.');
  }
  if (request.settlementStatus === 'Refunded') {
    throw err(409, 'REQUEST_NOT_PAYABLE', 'This request was refunded and can no longer be paid.', 'Ask your Advisor to submit a new extra-hours request.');
  }
}

async function findActiveSettlement(requestId, { session = null } = {}) {
  return sess(ExtraHoursSettlement.findOne({ request: requestId, status: { $in: ACTIVE_SETTLEMENT_STATUSES } }), session).lean();
}
async function assertNoActiveSettlement(requestId, opts) {
  if (await findActiveSettlement(requestId, opts)) {
    throw err(409, 'ALREADY_SETTLED', 'This request has already been paid or deferred.', 'Open your receipt or confirmation instead of paying again.');
  }
}
async function latestAttempt(requestId, { session = null } = {}) {
  return sess(ExtraHoursSettlement.findOne({ request: requestId }).sort({ attempt: -1 }), session).lean();
}
const paymentInProgress = () => err(409, 'PAYMENT_IN_PROGRESS', 'A card payment for this request is still open.', 'Finish or cancel your current payment first.');

// ---------------------------------------------------------------- views
export const attemptView = (settlement) => ({
  id: String(settlement._id),
  attempt: settlement.attempt,
  method: settlement.method,
  status: settlement.status,
  reference: settlement.reference,
  amount: settlement.amount,
  currency: CURRENCY,
  createdAt: settlement.createdAt ?? null,
  paidAt: settlement.paidAt ?? null,
  confirmedAt: settlement.confirmedAt ?? null,
  failureReason: settlement.failureReason ?? null,
  installmentLabel: settlement.installmentLabel ?? null,
  installmentDeadline: settlement.installmentDeadline ?? null,
  activationPending: settlement.anomaly === 'ACTIVATION_PENDING',
  cancelledWhilePending: Boolean(settlement.cancelledWhilePending && settlement.status === 'CANCELLED'),
});

export async function requestSummary(request) {
  const term = request.academicTerm ? await AcademicTerm.findById(request.academicTerm).select('name').lean() : null;
  const status = getExtraHoursDisplayStatus(request);
  return {
    id: String(request._id),
    term: term ? { id: String(term._id), name: term.name } : null,
    requestedHours: request.requestedHours,
    coordinatorDecision: request.coordinatorDecision,
    displayStatus: status.displayStatus,
    settlementOption: request.settlementOption,
    settlementStatus: request.settlementStatus,
    settledAt: request.settledAt ?? null,
    courses: (request.courses || []).map((course) => ({ courseCode: course.courseCode, courseName: course.courseName, creditHours: course.creditHours })),
    itemizedCost: (request.itemizedCost || []).map((item) => ({
      courseCode: item.courseCode, courseName: item.courseName, creditHours: item.creditHours,
      isRepeated: item.isRepeated, pricePerHour: item.pricePerHour, subtotal: item.subtotal,
    })),
    totalCost: request.totalCost,
    currency: CURRENCY,
  };
}

const walletBalanceOf = async (studentId) => (await Wallet.findOne({ student: studentId }).lean())?.balance ?? 0;

// ---------------------------------------------------------------- Req 90: choice (confirms nothing)
export async function recordSettlementChoice(studentId, requestId, option, { now = new Date() } = {}) {
  if (!Object.hasOwn(CHOICE_OPTIONS, option)) {
    throw err(400, 'INVALID_SETTLEMENT_OPTION', 'The settlement option must be PAY_NOW or DEFER.', 'Send { "option": "PAY_NOW" } or { "option": "DEFER" }.');
  }
  const request = await loadOwnRequest(studentId, requestId);
  assertSettleable(request);
  await assertNoActiveSettlement(request._id);
  const settlementOption = CHOICE_OPTIONS[option];
  if (request.settlementOption !== settlementOption) {
    await ExtraHoursRequest.updateOne(
      { _id: request._id, settlementStatus: { $nin: SETTLED_STATUSES } },
      { $set: { settlementOption }, $push: { statusHistory: historyEntry(HISTORY_EVENTS.CHOICE_RECORDED, { actorId: studentId, actorRole: STUDENT_ROLE, note: option === 'DEFER' ? 'Chose to defer to the next installment' : 'Chose to pay now', at: now }) } },
    );
  }
  const updated = { ...request, settlementOption };
  return {
    option,
    settlementOption,
    // Nothing is confirmed here: no money moves and the hours are not activated.
    confirmed: false,
    nextInstallment: option === 'DEFER' ? installmentPreview(await findNextInstallment(now)) : null,
    request: await requestSummary(updated),
  };
}

// ---------------------------------------------------------------- settlement summary (used by the modal)
export async function getSettlementSummary(studentId, requestId, { now = new Date(), gateway = getPaymentGateway() } = {}) {
  let request = await loadOwnRequest(studentId, requestId);
  let settlements = await ExtraHoursSettlement.find({ request: request._id }).sort({ attempt: 1 }).lean();
  // A paid request whose activation was held (schedule not open) finishes here, when the student opens the
  // Settle dialog again. Idempotent, and it never fails the summary.
  const held = settlements.find((item) => item.status === 'SUCCEEDED' && item.anomaly === 'ACTIVATION_PENDING');
  if (held) {
    try {
      await retryPendingActivation(held, { now });
      request = await loadOwnRequest(studentId, requestId);
      settlements = await ExtraHoursSettlement.find({ request: request._id }).sort({ attempt: 1 }).lean();
    } catch (error) {
      console.error('Could not finish a held extra-hours activation:', error?.name || 'Error');
    }
  }
  const active = settlements.find((item) => ACTIVE_SETTLEMENT_STATUSES.includes(item.status));
  const latest = settlements[settlements.length - 1] || null;
  const status = getExtraHoursDisplayStatus(request);
  const open = request.coordinatorDecision === 'Approved' && !SETTLED_STATUSES.includes(request.settlementStatus) && request.settlementStatus !== 'Refunded' && !active;

  let activationPossible = true;
  let reason = null;
  let hint = null;
  if (request.coordinatorDecision !== 'Approved') {
    activationPossible = false;
    reason = 'The Coordinator has not approved this request.';
    hint = 'You can pay or defer only after the Coordinator approves the request.';
  } else if (open) {
    try {
      await assertCanActivate(request);
    } catch (error) {
      if (!(error instanceof SettlementError)) throw error;
      activationPossible = false;
      reason = error.message;
      hint = error.hint;
    }
  }
  const openAttempt = latest && latest.status === 'PENDING' ? latest : null;
  return {
    requestId: String(request._id),
    displayStatus: status.displayStatus,
    decision: status.decision,
    choice: request.settlementOption === 'Immediate Payment' ? 'PAY_NOW' : request.settlementOption === 'Next Installment' ? 'DEFER' : null,
    totalCost: request.totalCost,
    currency: CURRENCY,
    settlements: settlements.map(attemptView),
    nextInstallment: installmentPreview(await findNextInstallment(now)),
    walletBalance: await walletBalanceOf(studentId),
    gatewayAvailable: Boolean(gateway?.isConfigured?.()),
    canPay: open && activationPossible,
    activationPossible,
    reason,
    hint,
    cancelledWhilePending: Boolean(latest && latest.status === 'CANCELLED' && latest.cancelledWhilePending && !active),
    ...(latest && latest.status === 'CANCELLED' && latest.cancelledWhilePending && !active ? { note: CANCELLED_WHILE_PENDING_NOTE } : {}),
    paymentInProgress: Boolean(openAttempt),
    openAttemptId: openAttempt ? String(openAttempt._id) : null,
    retryAllowed: open && Boolean(latest) && CLOSED_ATTEMPT_STATUSES.includes(latest.status),
    paymentReceivedActivationPending: Boolean(active && active.anomaly === 'ACTIVATION_PENDING'),
  };
}

// ---------------------------------------------------------------- Req 91: wallet payment (one transaction)
function walletError(error) {
  if (!(error instanceof WalletLedgerError)) return error;
  if (error.code === 'INSUFFICIENT_WALLET_BALANCE') {
    return err(409, 'INSUFFICIENT_WALLET_BALANCE', 'Your wallet balance is not enough to pay for this request.', 'Pay by card through the payment gateway, or defer to the next installment.');
  }
  if (error.code === 'DUPLICATE_WALLET_EVENT') {
    return err(409, 'DUPLICATE_WALLET_EVENT', 'A wallet payment for this request was already recorded.', 'Refresh the request to see its payment status instead of paying again.');
  }
  return err(error.status || 500, error.code, error.message, error.hint);
}

export async function payWithWallet(studentId, requestId, { now = new Date() } = {}) {
  const request = await loadOwnRequest(studentId, requestId);
  assertSettleable(request);
  const units = egpToWalletUnits(request.totalCost);
  if (!Number.isSafeInteger(units) || units <= 0) {
    throw err(409, 'NOTHING_TO_PAY', 'This request has no payable amount.', 'Contact your Advisor to check the request.');
  }
  await assertNoActiveSettlement(request._id);
  const latest = await latestAttempt(request._id);
  if (latest?.status === 'PENDING') throw paymentInProgress();
  await assertCanActivate(request);

  const reference = makeReference('WAL', now);
  let result;
  try {
    result = await runTransaction(async (session) => {
      const fresh = await loadOwnRequest(studentId, requestId, { session });
      assertSettleable(fresh);
      await assertNoActiveSettlement(fresh._id, { session });
      const last = await latestAttempt(fresh._id, { session });
      // Debit first: if anything below fails, the whole transaction (debit included) rolls back.
      const posted = await postWalletTransaction({
        studentId, direction: 'DEBIT', amount: units, sourceType: WALLET_SOURCE_TYPE,
        sourceReference: reference, sourceEventId: walletEventId(fresh._id), occurredAt: now,
      }, { session });
      const [settlement] = await ExtraHoursSettlement.create([{
        request: fresh._id, student: fresh.student, academicTerm: fresh.academicTerm, amount: fresh.totalCost, method: 'WALLET',
        status: 'SUCCEEDED', reference, attempt: (last?.attempt || 0) + 1, confirmedAt: now, paidAt: now,
        walletTransactionId: String(posted.transaction?._id ?? ''), activeKey: String(fresh._id),
      }], { session });
      await activateExtraHours(fresh, {
        session, settlementStatus: 'Settled', settlementOption: 'Immediate Payment', now, actor: actorOf(studentId),
        note: `Paid from wallet (${reference})`,
      });
      await notifyExtraHoursSettlement({ settlement, session });
      return { settlement, balance: posted.balance };
    });
  } catch (error) {
    if (isActiveSettlementKeyConflict(error)) throw err(409, 'ALREADY_SETTLED', 'This request has already been paid or deferred.', 'Open your receipt or confirmation instead of paying again.');
    throw walletError(error);
  }
  const settled = await loadOwnRequest(studentId, requestId);
  return { settlement: attemptView(result.settlement), request: await requestSummary(settled), balance: result.balance };
}

// ---------------------------------------------------------------- Req 91/93: gateway payment
function requireGateway(gateway) {
  const gw = gateway || getPaymentGateway();
  if (!gw?.isConfigured?.()) {
    throw err(503, 'PAYMENT_GATEWAY_UNAVAILABLE', 'Online card payment is not available right now.', 'Pay with your wallet or defer to the next installment, or try again later.');
  }
  return gw;
}

const retryAllowedFor = (request, latest, active) => request.coordinatorDecision === 'Approved'
  && !SETTLED_STATUSES.includes(request.settlementStatus) && request.settlementStatus !== 'Refunded' && !active
  && Boolean(latest) && CLOSED_ATTEMPT_STATUSES.includes(latest.status);

async function createGatewayAttempt(studentId, requestId, { now, gateway, retry }) {
  const gw = requireGateway(gateway);
  const request = await loadOwnRequest(studentId, requestId);
  assertSettleable(request);
  await assertNoActiveSettlement(request._id);

  let latest = await latestAttempt(request._id);
  if (latest?.status === 'PENDING') {
    // The student may have paid and closed the tab: reconcile with the provider before deciding.
    const reconciled = await reconcileAttempt(latest, { gateway: gw, now });
    latest = reconciled.attempt;
    if (latest.status === 'SUCCEEDED') {
      throw err(409, 'ALREADY_SETTLED', 'Your payment was received.', 'Open your receipt instead of paying again.');
    }
    if (latest.status === 'PENDING') throw paymentInProgress();
  }
  if (retry && !(latest && CLOSED_ATTEMPT_STATUSES.includes(latest.status))) {
    throw err(409, 'RETRY_NOT_ALLOWED', 'There is no failed or cancelled card payment to retry for this request.', 'Start a new card payment, pay with your wallet, or defer to the next installment.');
  }
  const units = egpToWalletUnits(request.totalCost);
  if (!Number.isSafeInteger(units) || units <= 0) {
    throw err(409, 'NOTHING_TO_PAY', 'This request has no payable amount.', 'Contact your Advisor to check the request.');
  }
  await assertCanActivate(request);

  const attemptId = new mongoose.Types.ObjectId();
  const reference = makeReference('GW', now);
  const attemptNumber = (latest?.attempt || 0) + 1;
  const student = await Student.findById(studentId).select('fullName email').lean();
  const [firstName, ...rest] = String(student?.fullName || '').trim().split(/\s+/).filter(Boolean);
  // Save the attempt FIRST, so a payment can never complete without a record of it.
  let created;
  try {
    [created] = await ExtraHoursSettlement.create([{
      _id: attemptId, request: request._id, student: request.student, academicTerm: request.academicTerm, amount: request.totalCost,
      method: 'GATEWAY', status: 'PENDING', reference, attempt: attemptNumber,
    }]);
  } catch (error) {
    if (error?.code === 11000) throw paymentInProgress();
    throw error;
  }
  let checkout;
  try {
    checkout = await gw.createCheckout({
      reference, attemptId: String(attemptId), requestId: String(request._id), attempt: attemptNumber, amount: request.totalCost,
      description: 'Extra credit hours',
      items: (request.itemizedCost || []).map((item) => ({
        name: `${item.courseCode} extra hours`, amount: item.subtotal, quantity: 1,
        description: `${item.courseName || item.courseCode} (${item.creditHours} credit hours)`,
      })),
      customer: { firstName: firstName || 'NA', lastName: rest.join(' ') || 'NA', email: student?.email },
    });
  } catch (error) {
    // No checkout page exists: close the attempt as FAILED (a later retry is allowed) and report the gateway error.
    await markAttemptClosed(created, 'FAILED', 'The payment page could not be created.', { now });
    throw error;
  }
  created = (await ExtraHoursSettlement.findOneAndUpdate({ _id: attemptId }, { $set: { gatewaySessionId: checkout.gatewaySessionId || null } }, { new: true }).lean()) || created;
  await ExtraHoursRequest.updateOne(
    { _id: request._id, settlementStatus: { $nin: SETTLED_STATUSES } },
    {
      $set: { settlementStatus: 'Pending', settlementOption: 'Immediate Payment' },
      $push: { statusHistory: historyEntry(HISTORY_EVENTS.PAYMENT_PENDING, { actorId: studentId, actorRole: STUDENT_ROLE, note: `Card payment attempt ${attemptNumber} started (${reference})`, at: now }) },
    },
  );
  return { attemptId: String(attemptId), checkoutUrl: checkout.checkoutUrl, attempt: attemptView(created) };
}

export const startGatewayPayment = (studentId, requestId, { now = new Date(), gateway } = {}) => createGatewayAttempt(studentId, requestId, { now, gateway, retry: false });
// Req 93: a retry is a NEW attempt document (attempt + 1); earlier attempts stay as they are.
export const retryGatewayPayment = (studentId, requestId, { now = new Date(), gateway } = {}) => createGatewayAttempt(studentId, requestId, { now, gateway, retry: true });

async function markAttemptClosed(attempt, status, failureReason, { now, transactionId = null, cancelledWhilePending = false }) {
  const closed = await ExtraHoursSettlement.findOneAndUpdate(
    { _id: attempt._id, status: 'PENDING' },
    { $set: { status, failureReason: failureReason || null, ...(transactionId ? { gatewayTransactionId: transactionId } : {}), ...(cancelledWhilePending ? { cancelledWhilePending: true } : {}) } },
    { new: true },
  ).lean();
  if (!closed) return (await ExtraHoursSettlement.findById(attempt._id).lean()) || attempt; // somebody else finished it first
  const event = status === 'FAILED' ? HISTORY_EVENTS.FAILED : HISTORY_EVENTS.CANCELLED;
  await ExtraHoursRequest.updateOne(
    { _id: attempt.request, settlementStatus: { $nin: SETTLED_STATUSES } },
    {
      $set: { settlementStatus: status === 'FAILED' ? 'Failed' : 'Cancelled' },
      $push: { statusHistory: historyEntry(event, { actorId: attempt.student, actorRole: STUDENT_ROLE, note: failureReason || `Card payment attempt ${attempt.attempt} was cancelled`, at: now }) },
    },
  );
  return closed;
}

// The confirmed gateway payment: attempt -> SUCCEEDED, request -> Settled, courses added and locked, all in ONE transaction.
async function completeGatewayPayment(attempt, { transactionId }, { now }) {
  try {
    return await runTransaction(async (session) => {
      const fresh = await ExtraHoursSettlement.findById(attempt._id).session(session).lean();
      if (!fresh) throw err(404, 'ATTEMPT_NOT_FOUND', 'Payment attempt not found.', 'Start the payment again.');
      if (fresh.status === 'SUCCEEDED') {
        await notifyExtraHoursSettlement({ settlement: fresh, session });
        return { attempt: fresh, activationPending: fresh.anomaly === 'ACTIVATION_PENDING' };
      }
      const request = await ExtraHoursRequest.findById(fresh.request).session(session).lean();
      const other = await ExtraHoursSettlement.findOne({ request: fresh.request, status: { $in: ACTIVE_SETTLEMENT_STATUSES }, _id: { $ne: fresh._id } }).session(session).lean();
      if (other || SETTLED_STATUSES.includes(request?.settlementStatus)) {
        // Settled another way while this card payment was open. Keep the record (the money was taken) and flag it.
        const flagged = await ExtraHoursSettlement.findOneAndUpdate({ _id: fresh._id },
          { $set: { status: 'SUCCEEDED', paidAt: now, gatewayTransactionId: transactionId, failureReason: null, anomaly: 'DUPLICATE_PAYMENT' } }, { new: true, session }).lean();
        await notifyExtraHoursSettlement({ settlement: flagged, session });
        return { attempt: flagged, activationPending: false };
      }
      const succeeded = await ExtraHoursSettlement.findOneAndUpdate({ _id: fresh._id },
        { $set: { status: 'SUCCEEDED', paidAt: now, confirmedAt: now, gatewayTransactionId: transactionId, failureReason: null, anomaly: null, activeKey: String(fresh.request) } },
        { new: true, session }).lean();
      await activateExtraHours(request, {
        session, settlementStatus: 'Settled', settlementOption: 'Immediate Payment', now, actor: { id: fresh.student, role: STUDENT_ROLE },
        note: `Paid by card (${fresh.reference})`,
      });
      await notifyExtraHoursSettlement({ settlement: succeeded, session });
      return { attempt: succeeded, activationPending: false };
    });
  } catch (error) {
    if (error instanceof SettlementError && error.code === ACTIVATION_NOT_POSSIBLE) return recordPaidActivationPending(attempt, { transactionId }, { now });
    if (isActiveSettlementKeyConflict(error)) return recordPaidActivationPending(attempt, { transactionId }, { now, duplicate: true });
    throw error;
  }
}

// MONEY TAKEN BUT THE HOURS CANNOT BE ACTIVATED (e.g. the Advisor processed the schedule meanwhile): the payment is
// never lost. The attempt is recorded SUCCEEDED and flagged ACTIVATION_PENDING (its activeKey blocks a second payment
// or a deferral), the request stays Pending, and finalising again later (result endpoint / webhook) activates it.
async function recordPaidActivationPending(attempt, { transactionId }, { now, duplicate = false }) {
  const anomaly = duplicate ? 'DUPLICATE_PAYMENT' : 'ACTIVATION_PENDING';
  const set = { status: 'SUCCEEDED', paidAt: now, gatewayTransactionId: transactionId, failureReason: null, anomaly };
  if (!duplicate) set.activeKey = String(attempt.request);
  const persist = (values, isDuplicate) => runTransaction(async (session) => {
    const saved = await ExtraHoursSettlement.findOneAndUpdate({ _id: attempt._id }, { $set: values }, { new: true, session }).lean();
    if (!saved) throw err(404, 'ATTEMPT_NOT_FOUND', 'Payment attempt not found.', 'Start the payment again.');
    if (!isDuplicate) {
      await ExtraHoursRequest.updateOne(
        { _id: attempt.request, settlementStatus: { $nin: SETTLED_STATUSES } },
        {
          $set: { settlementStatus: 'Pending' },
          $push: { statusHistory: historyEntry(HISTORY_EVENTS.PAYMENT_RECEIVED_ACTIVATION_PENDING, { actorId: attempt.student, actorRole: STUDENT_ROLE, note: `Card payment received (${attempt.reference}); waiting for the Advisor to reopen the schedule`, at: now }) },
        },
        { session },
      );
    }
    await notifyExtraHoursSettlement({ settlement: saved, session });
    return { attempt: saved, activationPending: !isDuplicate };
  });
  try {
    return await persist(set, duplicate);
  } catch (error) {
    if (!isActiveSettlementKeyConflict(error) || duplicate) throw error;
    delete set.activeKey;
    set.anomaly = 'DUPLICATE_PAYMENT';
    return persist(set, true);
  }
}

// A SUCCEEDED attempt flagged ACTIVATION_PENDING: try the activation again (idempotent).
async function retryPendingActivation(attempt, { now }) {
  try {
    return await runTransaction(async (session) => {
      const fresh = await ExtraHoursSettlement.findById(attempt._id).session(session).lean();
      if (!fresh || fresh.anomaly !== 'ACTIVATION_PENDING') return { attempt: fresh || attempt, activationPending: false };
      const request = await ExtraHoursRequest.findById(fresh.request).session(session).lean();
      if (!SETTLED_STATUSES.includes(request?.settlementStatus)) {
        await activateExtraHours(request, {
          session, settlementStatus: 'Settled', settlementOption: 'Immediate Payment', now, actor: { id: fresh.student, role: STUDENT_ROLE },
          note: `Paid by card (${fresh.reference}); hours activated`,
        });
      }
      const cleared = await ExtraHoursSettlement.findOneAndUpdate({ _id: fresh._id }, { $set: { anomaly: null } }, { new: true, session }).lean();
      await notifyExtraHoursSettlement({ settlement: cleared, session });
      return { attempt: cleared, activationPending: false };
    });
  } catch (error) {
    if (error instanceof SettlementError && error.code === ACTIVATION_NOT_POSSIBLE) return { attempt, activationPending: true };
    throw error;
  }
}

// Confirms an attempt with the payment provider (server-to-server) and finalises it. Idempotent: running it again on
// an attempt that is already SUCCEEDED never activates twice.
//   studentReturned  - the student came back from the hosted page (verified redirect), so "no transaction" = abandoned
//   studentCancelled - the student pressed cancel
//   recheckClosed    - also re-check FAILED/CANCELLED attempts (provider webhook: the card may be retried on the same checkout)
export async function reconcileAttempt(attempt, { gateway, now = new Date(), studentReturned = false, studentCancelled = false, recheckClosed = false } = {}) {
  if (attempt.status === 'SUCCEEDED') {
    return attempt.anomaly === 'ACTIVATION_PENDING' ? retryPendingActivation(attempt, { now }) : { attempt, activationPending: false };
  }
  // A CANCELLED attempt flagged cancelledWhilePending is always watched for a late success.
  const watched = attempt.status === 'CANCELLED' && attempt.cancelledWhilePending;
  if (attempt.method !== 'GATEWAY' || (attempt.status !== 'PENDING' && !watched && !(recheckClosed && CLOSED_ATTEMPT_STATUSES.includes(attempt.status)))) {
    return { attempt, activationPending: false };
  }
  const gw = requireGateway(gateway);
  const result = await gw.getCheckoutResult({ reference: attempt.reference, amount: attempt.amount, currency: CURRENCY });
  switch (result.outcome) {
    case 'SUCCESS':
      return completeGatewayPayment(attempt, { transactionId: result.transactionId || null }, { now });
    case 'FAILED':
    case 'MISMATCH':
      if (attempt.status !== 'PENDING') return { attempt, activationPending: false };
      return { attempt: await markAttemptClosed(attempt, 'FAILED', result.failureReason || 'The payment was not completed.', { now, transactionId: result.transactionId }), activationPending: false };
    case 'NOT_FOUND':
      if (attempt.status === 'PENDING' && (studentReturned || studentCancelled)) {
        return { attempt: await markAttemptClosed(attempt, 'CANCELLED', 'The payment was cancelled before it was completed.', { now }), activationPending: false };
      }
      return { attempt, activationPending: false };
    default: // PENDING: the provider is still processing
      if (attempt.status === 'PENDING' && studentCancelled) {
        // The student may leave a stuck checkout: cancel, but keep watching for a late success.
        return { attempt: await markAttemptClosed(attempt, 'CANCELLED', CANCELLED_WHILE_PENDING_REASON, { now, transactionId: result.transactionId, cancelledWhilePending: true }), activationPending: false };
      }
      return { attempt, activationPending: false };
  }
}

async function loadOwnAttempt(studentId, requestId, attemptId) {
  assertAttemptId(attemptId);
  const request = await loadOwnRequest(studentId, requestId);
  const attempt = await ExtraHoursSettlement.findOne({ _id: attemptId, request: request._id, student: studentId, method: 'GATEWAY' }).lean();
  if (!attempt) throw err(404, 'ATTEMPT_NOT_FOUND', 'Payment attempt not found.', 'Check the attempt id returned when the payment was started.');
  return { request, attempt };
}

async function attemptResult(studentId, requestId, attempt, activationPending) {
  const request = await loadOwnRequest(studentId, requestId);
  const active = await findActiveSettlement(request._id);
  const latest = await latestAttempt(request._id);
  return {
    attemptId: String(attempt._id),
    status: attempt.status,
    ...(attempt.failureReason ? { failureReason: attempt.failureReason } : {}),
    activationPending: Boolean(activationPending),
    ...(attempt.status === 'CANCELLED' && attempt.cancelledWhilePending ? { cancelledWhilePending: true, note: CANCELLED_WHILE_PENDING_NOTE } : {}),
    request: await requestSummary(request),
    retryAllowed: retryAllowedFor(request, latest, active),
  };
}

// Req 91/93: called when the student returns from the hosted page. `verified` is true when the redirect parameters
// passed the HMAC check in the controller.
export async function getGatewayResult(studentId, requestId, attemptId, { verified = false, gateway, now = new Date() } = {}) {
  const { attempt } = await loadOwnAttempt(studentId, requestId, attemptId);
  const outcome = await reconcileAttempt(attempt, { gateway, now, studentReturned: verified });
  return attemptResult(studentId, requestId, outcome.attempt, outcome.activationPending);
}

export async function cancelGatewayAttempt(studentId, requestId, attemptId, { gateway, now = new Date() } = {}) {
  const { attempt } = await loadOwnAttempt(studentId, requestId, attemptId);
  // Reconcile first so a payment that actually went through is never cancelled.
  const outcome = await reconcileAttempt(attempt, { gateway, now, studentCancelled: true });
  const gw = gateway || getPaymentGateway();
  if (outcome.attempt.status === 'CANCELLED') await gw?.cancelCheckout?.(attempt.reference);
  return attemptResult(studentId, requestId, outcome.attempt, outcome.activationPending);
}

// Provider webhook (already HMAC-verified by the caller). Finds the attempt by our reference and reconciles it.
export async function handleGatewayNotification(reference, { gateway, now = new Date() } = {}) {
  if (!reference) return { handled: false };
  const attempt = await ExtraHoursSettlement.findOne({ reference, method: 'GATEWAY' }).lean();
  if (!attempt) return { handled: false };
  const outcome = await reconcileAttempt(attempt, { gateway, now, recheckClosed: true });
  return { handled: true, status: outcome.attempt.status };
}

// ---------------------------------------------------------------- Req 92: defer to the next installment
export async function confirmDeferral(studentId, requestId, { now = new Date() } = {}) {
  const request = await loadOwnRequest(studentId, requestId);
  assertSettleable(request);
  await assertNoActiveSettlement(request._id);
  const latest = await latestAttempt(request._id);
  if (latest?.status === 'PENDING') throw paymentInProgress();
  await assertCanActivate(request);
  const installment = await findNextInstallment(now);
  if (!installment) {
    throw err(409, 'NO_UPCOMING_INSTALLMENT', 'There is no upcoming tuition installment to defer this payment to.',
      'No upcoming tuition installment is configured. Pay now instead, or contact the Student Affairs office.');
  }
  const reference = makeReference('DEF', now);
  let settlement;
  try {
    settlement = await runTransaction(async (session) => {
      const fresh = await loadOwnRequest(studentId, requestId, { session });
      assertSettleable(fresh);
      await assertNoActiveSettlement(fresh._id, { session });
      const last = await latestAttempt(fresh._id, { session });
      // No wallet debit and no gateway call: the charge is simply recorded as outstanding.
      const [created] = await ExtraHoursSettlement.create([{
        request: fresh._id, student: fresh.student, academicTerm: fresh.academicTerm, amount: fresh.totalCost, method: 'NEXT_INSTALLMENT',
        status: 'OUTSTANDING', reference, attempt: (last?.attempt || 0) + 1, confirmedAt: now,
        installment: installment._id, installmentLabel: installment.label, installmentDeadline: installment.deadline,
        activeKey: String(fresh._id),
      }], { session });
      await activateExtraHours(fresh, {
        session, settlementStatus: 'Deferred', settlementOption: 'Next Installment', now, actor: actorOf(studentId),
        note: `Deferred to ${installment.label} (${reference})`,
        deferredNote: `Extra-hours payment is deferred to ${installment.label}`,
      });
      await notifyExtraHoursSettlement({ settlement: created, session });
      return created;
    });
  } catch (error) {
    if (isActiveSettlementKeyConflict(error)) throw err(409, 'ALREADY_SETTLED', 'This request has already been paid or deferred.', 'Open your receipt or confirmation instead.');
    throw error;
  }
  const settled = await loadOwnRequest(studentId, requestId);
  return {
    settlement: attemptView(settlement),
    nextInstallment: installmentPreview(installment),
    request: await requestSummary(settled),
  };
}

// ---------------------------------------------------------------- Req 94: receipt / deferred confirmation
export async function getReceipt(studentId, requestId) {
  const request = await loadOwnRequest(studentId, requestId);
  const settlement = await ExtraHoursSettlement.findOne({ request: request._id, student: studentId, status: { $in: ACTIVE_SETTLEMENT_STATUSES } }).sort({ attempt: -1 }).lean();
  if (!settlement) {
    throw err(404, 'RECEIPT_NOT_AVAILABLE', 'There is no receipt or confirmation for this request yet.', 'Pay for the request or defer it to the next installment first.');
  }
  const student = await Student.findById(studentId).select('fullName studentId').lean();
  const summary = await requestSummary(request);
  const studentView = { fullName: student?.fullName ?? null, studentId: student?.studentId ?? null };
  if (settlement.method === 'NEXT_INSTALLMENT') {
    // A deferral is NOT a payment: this payload deliberately has no paidAt, transactionReference or receiptNumber.
    return {
      kind: 'DEFERRED_CONFIRMATION',
      title: 'Deferred-payment confirmation',
      reference: settlement.reference,
      amountDue: settlement.amount,
      currency: CURRENCY,
      installment: { label: settlement.installmentLabel, deadline: settlement.installmentDeadline },
      confirmedAt: settlement.confirmedAt,
      status: settlement.status,
      student: studentView,
      request: summary,
      itemizedCost: summary.itemizedCost,
      totalCost: summary.totalCost,
    };
  }
  return {
    kind: 'PAID_RECEIPT',
    title: 'Payment receipt',
    receiptNumber: settlement.reference,
    method: settlement.method,
    methodLabel: settlement.method === 'WALLET' ? 'Wallet' : 'Card payment (online gateway)',
    transactionReference: (settlement.method === 'WALLET' ? settlement.walletTransactionId : settlement.gatewayTransactionId) || settlement.reference,
    amount: settlement.amount,
    currency: CURRENCY,
    paidAt: settlement.paidAt,
    student: studentView,
    request: summary,
    itemizedCost: summary.itemizedCost,
    totalCost: summary.totalCost,
  };
}

// ---------------------------------------------------------------- Req 95: history (student and staff)
async function actorNames(ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const [users, students] = await Promise.all([
    User.find({ _id: { $in: unique } }).select('fullName').lean(),
    Student.find({ _id: { $in: unique } }).select('fullName').lean(),
  ]);
  return new Map([...users, ...students].map((person) => [String(person._id), person.fullName]));
}

export async function buildHistory(request) {
  const settlements = await ExtraHoursSettlement.find({ request: request._id }).sort({ attempt: 1 }).lean();
  const events = buildStatusEvents(request);
  const names = await actorNames(events.map((event) => event.actor.id));
  const status = getExtraHoursDisplayStatus(request);
  return {
    requestId: String(request._id),
    displayStatus: status.displayStatus,
    decision: {
      value: request.coordinatorDecision,
      note: request.responseNote || '',
      decidedAt: request.decidedAt ?? null,
      coordinator: request.coordinator?.fullName ? { fullName: request.coordinator.fullName } : null,
    },
    events: events.map((event) => ({
      status: event.status, at: event.at, note: event.note,
      actor: { id: event.actor.id, role: event.actor.role, name: names.get(String(event.actor.id)) || null },
    })),
    // No gateway ids or session ids are ever exposed here.
    settlements: settlements.map((item) => ({
      attempt: item.attempt, method: item.method, status: item.status, reference: item.reference, amount: item.amount,
      createdAt: item.createdAt ?? null, paidAt: item.paidAt ?? null, confirmedAt: item.confirmedAt ?? null,
      failureReason: item.failureReason ?? null, installmentLabel: item.installmentLabel ?? null, installmentDeadline: item.installmentDeadline ?? null,
    })),
  };
}

export async function getOwnHistory(studentId, requestId) {
  assertRequestId(requestId);
  const request = await ExtraHoursRequest.findOne({ _id: requestId, student: studentId }).populate('coordinator', 'fullName').lean();
  if (!request) throw err(404, 'REQUEST_NOT_FOUND', 'Extra-hours request not found.', 'Check the request in your extra-hours list.');
  return buildHistory(request);
}

// Staff: an Advisor only sees requests they own (like getExtraHoursRequestById); a Coordinator sees any.
export async function getStaffHistory(user, requestId) {
  assertRequestId(requestId);
  const request = await ExtraHoursRequest.findById(requestId).populate('coordinator', 'fullName').lean();
  if (!request) throw err(404, 'REQUEST_NOT_FOUND', 'Extra-hours request not found.', 'Check the request ID.');
  if (user?.role === 'ADVISOR' && String(request.advisor?._id || request.advisor) !== String(user.id)) {
    throw err(403, 'FORBIDDEN', 'You can only view extra-hours requests for your assigned students.', 'Open requests for your students.');
  }
  return buildHistory(request);
}
