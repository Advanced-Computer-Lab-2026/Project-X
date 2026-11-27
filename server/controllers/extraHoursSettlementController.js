// HTTP layer of the extra-hours settlement (Reqs 90-95). Failure: { success: false, error: { code, message, hint } }.
// Success: { success: true, data }. Student endpoints take the student from the login (req.auth.id), never from the URL.
// Domain errors carry safe messages only; anything unexpected goes to next(error) (central handler, no stack traces).
import { WalletLedgerError } from '../services/walletLedger.js';
import { SettlementError } from '../services/extraHoursErrors.js';
import { PaymentGatewayError, getPaymentGateway } from '../services/paymentGateway.js';
import { InstallmentValidationError } from '../services/installmentDates.js';
import { exportFinancialRecords } from '../services/extraHoursFinancialExport.js';
import {
  recordSettlementChoice, getSettlementSummary, payWithWallet, startGatewayPayment, retryGatewayPayment,
  getGatewayResult, cancelGatewayAttempt, handleGatewayNotification, confirmDeferral, getReceipt,
  getOwnHistory, getStaffHistory, assertAttemptId, assertRequestId,
} from '../services/extraHoursSettlement.js';
import {
  listFinancialRecords, getFinancialRecordById, reverseFinancialRecord,
  requestFinancialReversal, rejectFinancialReversalRequest, assertSettlementId,
} from '../services/extraHoursFinancialService.js';

const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

const KNOWN_ERRORS = [SettlementError, PaymentGatewayError, WalletLedgerError, InstallmentValidationError];

// Known domain errors answer themselves; everything else is handed to the central error handler.
const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (KNOWN_ERRORS.some((type) => error instanceof type)) {
      return fail(res, error.status || 500, error.code, error.message, error.hint);
    }
    return next(error);
  }
};

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Req 90 - PUT /me/extra-hours-requests/:requestId/settlement-choice   body { option: 'PAY_NOW' | 'DEFER' }
export const putSettlementChoice = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  const option = isPlainObject(req.body) ? req.body.option : undefined;
  ok(res, await recordSettlementChoice(req.auth.id, req.params.requestId, option));
});

// GET /me/extra-hours-requests/:requestId/settlement
export const getSettlement = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  ok(res, await getSettlementSummary(req.auth.id, req.params.requestId));
});

// Req 91 - POST /me/extra-hours-requests/:requestId/pay/wallet
export const postPayWithWallet = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  ok(res, await payWithWallet(req.auth.id, req.params.requestId), 201);
});

// Req 91 - POST /me/extra-hours-requests/:requestId/pay/gateway
export const postPayWithGateway = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  ok(res, await startGatewayPayment(req.auth.id, req.params.requestId), 201);
});

// Req 93 - POST /me/extra-hours-requests/:requestId/pay/gateway/retry
export const postRetryGateway = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  ok(res, await retryGatewayPayment(req.auth.id, req.params.requestId), 201);
});

// The provider's redirect parameters, forwarded unmodified by the client as this request's query string.
const CALLBACK_MARKERS = ['hmac', 'success', 'id', 'pending'];

// GET /me/extra-hours-requests/:requestId/pay/gateway/:attemptId/result?<provider redirect params>
export const getGatewayAttemptResult = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  assertAttemptId(req.params.attemptId);
  const query = req.query || {};
  let verified = false;
  if (CALLBACK_MARKERS.some((key) => Object.hasOwn(query, key))) {
    // The browser redirect is only accepted when its signature is genuine; the payment itself is still confirmed
    // server-to-server inside getGatewayResult.
    const check = getPaymentGateway().verifyCallback(query, { source: 'redirect' });
    if (!check.valid) {
      return fail(res, 400, 'INVALID_CALLBACK_SIGNATURE', 'The payment confirmation could not be verified.',
        'Do not edit the payment link. Go back to your extra-hours request and check its payment status, or try again.');
    }
    verified = true;
  }
  const result = await getGatewayResult(req.auth.id, req.params.requestId, req.params.attemptId, { verified });
  if (result.activationPending) {
    return fail(res, 409, 'PAID_ACTIVATION_PENDING', 'Your payment was received, but your extra hours could not be activated yet.',
      'Ask your Advisor to reopen your schedule, then open the payment again to finish activating your hours. Do not pay again.');
  }
  ok(res, result);
});

// POST /me/extra-hours-requests/:requestId/pay/gateway/:attemptId/cancel
export const postCancelGatewayAttempt = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  assertAttemptId(req.params.attemptId);
  const result = await cancelGatewayAttempt(req.auth.id, req.params.requestId, req.params.attemptId);
  if (result.activationPending) {
    return fail(res, 409, 'PAID_ACTIVATION_PENDING', 'Your payment was received, so it cannot be cancelled, but your extra hours could not be activated yet.',
      'Contact your Advisor and ask them to reopen your schedule. Do not pay again.');
  }
  ok(res, result);
});

// Req 92 - POST /me/extra-hours-requests/:requestId/defer/confirm
export const postConfirmDeferral = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  ok(res, await confirmDeferral(req.auth.id, req.params.requestId), 201);
});

// Req 94 - GET /me/extra-hours-requests/:requestId/receipt
export const getSettlementReceipt = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  ok(res, await getReceipt(req.auth.id, req.params.requestId));
});

// Req 95 - GET /me/extra-hours-requests/:requestId/history
export const getMyHistory = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  ok(res, await getOwnHistory(req.auth.id, req.params.requestId));
});

// Req 95 - GET /extra-hours-requests/:requestId/history  (Advisor: own requests only; Coordinator: any)
export const getStaffRequestHistory = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  ok(res, await getStaffHistory(req.user, req.params.requestId));
});

// Provider "processed" callback - POST /extra-hours-requests/paymob/callback. No login: the HMAC is the authentication.
// A valid signature always gets a fast 200 (the provider retries on anything else), even when we could not act on it;
// the student's own result/cancel/retry calls reconcile the attempt as well. Duplicate deliveries are harmless
// because finalising is idempotent.
export const paymobCallback = async (req, res) => {
  let verified;
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    verified = getPaymentGateway().verifyCallback(body, { source: 'processed', hmac: req.query?.hmac });
  } catch (error) {
    if (error instanceof PaymentGatewayError) return fail(res, error.status, error.code, error.message, error.hint);
    console.error('Payment callback could not be verified:', error?.name || 'Error');
    return fail(res, 400, 'INVALID_CALLBACK_SIGNATURE', 'The callback could not be verified.', 'Send the callback exactly as the payment provider produced it.');
  }
  if (!verified.valid) {
    return fail(res, 400, 'INVALID_CALLBACK_SIGNATURE', 'The callback signature is not valid.', 'Send the callback exactly as the payment provider produced it.');
  }
  try {
    await handleGatewayNotification(verified.reference);
  } catch (error) {
    console.error('Payment callback processing failed:', error?.name || 'Error');
  }
  return res.status(200).json({ success: true, data: { received: true } });
};

// Reqs 98-100 - GET /extra-hours-financial-records (Coordinator / Administrator)
export const getFinancialRecords = handle(async (req, res) => {
  const { q, search, dateFrom, dateTo, method, settlementOption, status } = req.query || {};
  ok(res, await listFinancialRecords({ q, search, dateFrom, dateTo, method, settlementOption, status }));
});

// FR127: export every matching record, independently of client table pagination.
export const getFinancialRecordsExport = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const csv = await exportFinancialRecords(req.query);
    res.attachment(`extra-hours-financial-records-${new Date().toISOString().slice(0, 10)}.csv`);
    return res.type('text/csv; charset=utf-8').send(csv);
  } catch (error) {
    if (error instanceof SettlementError) return fail(res, error.status, error.code, error.message, error.hint);
    return fail(res, 500, 'FINANCIAL_EXPORT_FAILED', 'The financial records could not be exported.', 'Reload the records and retry. If this continues, ask the Administrator to check the connection.');
  }
};

// Req 101 - GET /extra-hours-financial-records/:settlementId (Coordinator / Administrator)
export const getFinancialRecordDetails = handle(async (req, res) => {
  assertSettlementId(req.params.settlementId);
  ok(res, await getFinancialRecordById(req.params.settlementId));
});

// Req 102 - POST /extra-hours-financial-records/:settlementId/reverse (Coordinator / Administrator)
export const postReverseFinancialRecord = handle(async (req, res) => {
  assertSettlementId(req.params.settlementId);
  const reason = isPlainObject(req.body) ? req.body.reason : '';
  const actor = { id: req.user?.id || req.auth?.id, role: req.user?.role || req.auth?.role || 'COORDINATOR' };
  ok(res, await reverseFinancialRecord(req.params.settlementId, { actor, reason }));
});

// Student financial-reversal request (pre-requisite for FR-120)
// POST /me/extra-hours-requests/:requestId/reversal-request
export const postRequestFinancialReversal = handle(async (req, res) => {
  assertRequestId(req.params.requestId);
  const reason = isPlainObject(req.body) ? req.body.reason : '';
  ok(res, await requestFinancialReversal(req.auth.id, req.params.requestId, { reason }), 201);
});

// Coordinator / Administrator rejects a pending financial-reversal request
// POST /extra-hours-financial-records/:settlementId/reject-reversal
export const postRejectFinancialReversal = handle(async (req, res) => {
  assertSettlementId(req.params.settlementId);
  const note = isPlainObject(req.body) ? req.body.note : '';
  const actor = { id: req.user?.id || req.auth?.id, role: req.user?.role || req.auth?.role || 'COORDINATOR' };
  ok(res, await rejectFinancialReversalRequest(req.params.settlementId, { actor, note }));
});
