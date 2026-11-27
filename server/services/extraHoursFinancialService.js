// Reqs 98-102: Coordinator / Administrator extra-hours financial records, search, filter, details,
// and atomic refund (paid -> wallet credit) or deferred-charge cancellation (unpaid deferred -> no wallet credit).
import mongoose from 'mongoose';
import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import Student from '../models/Student.js';
import { postWalletTransaction } from './walletLedger.js';
import { inTransaction } from './advisingSlots.js';
import { revokeExtraHours } from './extraHoursActivation.js';
import { buildStatusEvents, getExtraHoursDisplayStatus, historyEntry, HISTORY_EVENTS } from './extraHoursStatus.js';
import { SettlementError } from './extraHoursErrors.js';
import { CURRENCY, egpToWalletUnits, assertRequestId } from './extraHoursSettlement.js';
import { notifyExtraHoursRefund } from './extraHoursNotifications.js';
import { notifyCoordinatorsOfWorkflowTransition, logNoActiveCoordinatorRecipients } from './coordinatorWorkflowNotifications.js';

export const WALLET_REFUND_SOURCE_TYPE = 'EXTRA_HOURS_REFUND';
export const walletRefundEventId = (requestId) => `extra-hours:${requestId}:refund`;

const METHOD_LABELS = Object.freeze({
  WALLET: 'Wallet',
  GATEWAY: 'Card Gateway',
  NEXT_INSTALLMENT: 'Next Installment',
});

const METHOD_ALIASES = Object.freeze({
  WALLET: 'WALLET',
  GATEWAY: 'GATEWAY',
  'CARD GATEWAY': 'GATEWAY',
  'IMMEDIATE PAYMENT': 'GATEWAY',
  NEXT_INSTALLMENT: 'NEXT_INSTALLMENT',
  'NEXT INSTALLMENT': 'NEXT_INSTALLMENT',
});

const VALID_STATUSES = ['PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'OUTSTANDING', 'REFUNDED'];

const isId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const err = (status, code, message, hint) => new SettlementError(status, code, message, hint);

export function assertSettlementId(settlementId) {
  if (!isId(settlementId)) {
    throw err(400, 'INVALID_SETTLEMENT_ID', 'The financial record ID is not valid.', 'Select a record from the financial records list.');
  }
}

function normalizeMethodFilter(raw) {
  if (!raw || raw === 'All') return null;
  const normalized = METHOD_ALIASES[String(raw).trim().toUpperCase()];
  if (!normalized) {
    throw err(400, 'INVALID_SETTLEMENT_OPTION', `Unsupported settlement option filter "${raw}".`, 'Use WALLET, GATEWAY, or NEXT_INSTALLMENT.');
  }
  return normalized;
}

function normalizeStatusFilter(raw) {
  if (!raw || raw === 'All') return null;
  const normalized = String(raw).trim().toUpperCase();
  if (!VALID_STATUSES.includes(normalized)) {
    throw err(400, 'INVALID_STATUS_FILTER', `Unsupported status filter "${raw}".`, `Use one of: ${VALID_STATUSES.join(', ')}.`);
  }
  return normalized;
}

function parseDateBound(raw, endOfDay = false) {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw err(400, 'INVALID_DATE_FILTER', `Invalid date filter "${raw}".`, 'Use YYYY-MM-DD format.');
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    if (endOfDay) parsed.setUTCHours(23, 59, 59, 999);
    else parsed.setUTCHours(0, 0, 0, 0);
  }
  return parsed;
}

function relevantDateOf(settlement) {
  return settlement.paidAt || settlement.confirmedAt || settlement.createdAt || null;
}

export function formatFinancialRecord(doc) {
  const reqDoc = doc.request && typeof doc.request === 'object' ? doc.request : null;
  const studentDoc = doc.student && typeof doc.student === 'object' ? doc.student : null;
  const termDoc = doc.academicTerm && typeof doc.academicTerm === 'object' ? doc.academicTerm : null;
  const reversedByDoc = doc.reversedBy && typeof doc.reversedBy === 'object' ? doc.reversedBy : null;

  const displayStatus = reqDoc ? getExtraHoursDisplayStatus(reqDoc) : null;
  const transactionOrDeferredRef =
    doc.method === 'NEXT_INSTALLMENT'
      ? doc.reference
      : doc.gatewayTransactionId || doc.walletTransactionId || doc.reference;

  return {
    id: String(doc._id),
    reference: doc.reference,
    transactionOrDeferredRef,
    attempt: doc.attempt,
    method: doc.method,
    settlementOption: METHOD_LABELS[doc.method] || doc.method,
    status: doc.status,
    amount: doc.amount,
    currency: CURRENCY,
    relevantDate: relevantDateOf(doc),
    paidAt: doc.paidAt ?? null,
    confirmedAt: doc.confirmedAt ?? null,
    createdAt: doc.createdAt ?? null,
    walletTransactionId: doc.walletTransactionId ?? null,
    gatewayTransactionId: doc.gatewayTransactionId ?? null,
    installmentLabel: doc.installmentLabel ?? null,
    installmentDeadline: doc.installmentDeadline ?? null,
    failureReason: doc.failureReason ?? null,
    anomaly: doc.anomaly ?? null,
    reversible: doc.status === 'SUCCEEDED' || doc.status === 'OUTSTANDING',
    reversedAt: doc.reversedAt ?? null,
    reversedBy: reversedByDoc
      ? { id: String(reversedByDoc._id), fullName: reversedByDoc.fullName, email: reversedByDoc.email }
      : null,
    reversalReason: doc.reversalReason || '',
    refundWalletTransactionId: doc.refundWalletTransactionId ?? null,
    reversalRequest: doc.reversalRequest
      ? {
          status: doc.reversalRequest.status || 'NONE',
          reason: doc.reversalRequest.reason || '',
          requestedAt: doc.reversalRequest.requestedAt ?? null,
          decidedAt: doc.reversalRequest.decidedAt ?? null,
          decisionNote: doc.reversalRequest.decisionNote || '',
        }
      : { status: 'NONE', reason: '', requestedAt: null, decidedAt: null, decisionNote: '' },
    student: studentDoc
      ? {
          id: String(studentDoc._id),
          studentId: studentDoc.studentId,
          fullName: studentDoc.fullName,
          email: studentDoc.email,
          major: studentDoc.major,
          semester: studentDoc.semester,
        }
      : { id: String(doc.student) },
    term: termDoc ? { id: String(termDoc._id), name: termDoc.name } : null,
    request: reqDoc
      ? {
          id: String(reqDoc._id),
          requestedHours: reqDoc.requestedHours,
          standardAllowance: reqDoc.standardAllowance,
          totalHours: reqDoc.totalHours,
          totalCost: reqDoc.totalCost,
          coordinatorDecision: reqDoc.coordinatorDecision,
          settlementStatus: reqDoc.settlementStatus,
          settlementOption: reqDoc.settlementOption,
          displayStatus: displayStatus?.displayStatus ?? reqDoc.settlementStatus,
          courses: reqDoc.courses || [],
          itemizedCost: reqDoc.itemizedCost || [],
          reason: reqDoc.reason || '',
          responseNote: reqDoc.responseNote || '',
        }
      : { id: String(doc.request) },
  };
}

// Reqs 98, 99, 100: list, search & filter extra-hours financial records
export async function listFinancialRecords({ q, search, dateFrom, dateTo, method, settlementOption, status, reversalStatus } = {}) {
  const query = {};
  const methodFilter = normalizeMethodFilter(method ?? settlementOption);
  const statusFilter = normalizeStatusFilter(status);
  const fromDate = parseDateBound(dateFrom, false);
  const toDate = parseDateBound(dateTo, true);

  if (methodFilter) query.method = methodFilter;
  if (statusFilter) query.status = statusFilter;
  if (reversalStatus && reversalStatus !== 'All') {
    const normRev = String(reversalStatus).trim().toUpperCase();
    if (!['NONE', 'PENDING', 'APPROVED', 'REJECTED'].includes(normRev)) {
      throw err(400, 'INVALID_REVERSAL_STATUS_FILTER', `Unsupported reversalStatus filter "${reversalStatus}".`, 'Use NONE, PENDING, APPROVED, or REJECTED.');
    }
    query['reversalRequest.status'] = normRev;
  }

  const searchTerm = String(q ?? search ?? '').trim();
  if (searchTerm.startsWith('#')) {
    const requestId = searchTerm.slice(1).trim();
    if (!/^[a-f\d]{1,24}$/i.test(requestId)) {
      throw err(400, 'INVALID_REQUEST_ID_SEARCH', 'Enter a valid request ID after #.', 'Use the short ID shown in the Request ID column, such as #A1B2C3, or the full 24-character request ID.');
    }
    if (isId(requestId)) query.request = requestId;
    else query.$expr = { $regexMatch: { input: { $toString: '$request' }, regex: `${requestId}$`, options: 'i' } };
  } else if (searchTerm) {
    const rx = new RegExp(escapeRegex(searchTerm), 'i');
    const matchingStudents = await Student.find({
      type: 'Advising',
      $or: [{ studentId: rx }, { fullName: rx }, { email: rx }],
    }).select('_id').lean();
    const studentIds = matchingStudents.map((s) => s._id);

    const orClauses = [
      { reference: rx },
      { walletTransactionId: rx },
      { gatewayTransactionId: rx },
    ];
    if (studentIds.length > 0) orClauses.push({ student: { $in: studentIds } });
    if (isId(searchTerm)) orClauses.push({ request: searchTerm }, { _id: searchTerm });

    query.$or = orClauses;
  }

  const docs = await ExtraHoursSettlement.find(query)
    .populate('student', 'studentId fullName email major semester')
    .populate('academicTerm', 'name')
    .populate('reversedBy', 'fullName email')
    .populate('request', 'requestedHours standardAllowance totalHours totalCost coordinatorDecision settlementStatus settlementOption courses itemizedCost reason responseNote createdAt decidedAt settledAt statusHistory advisor coordinator')
    .sort({ createdAt: -1 })
    .lean();

  let records = docs.map(formatFinancialRecord);

  if (fromDate || toDate) {
    records = records.filter((rec) => {
      const dt = rec.relevantDate ? new Date(rec.relevantDate) : null;
      if (!dt || Number.isNaN(dt.getTime())) return false;
      if (fromDate && dt < fromDate) return false;
      if (toDate && dt > toDate) return false;
      return true;
    });
  }

  const summary = records.reduce(
    (acc, rec) => {
      acc.totalCount += 1;
      if (rec.status === 'SUCCEEDED') {
        acc.paidCount += 1;
        acc.paidAmount += rec.amount || 0;
      } else if (rec.status === 'OUTSTANDING') {
        acc.deferredCount += 1;
        acc.deferredAmount += rec.amount || 0;
      } else if (rec.status === 'REFUNDED' || rec.status === 'CANCELLED') {
        acc.reversedCount += 1;
        acc.reversedAmount += rec.amount || 0;
      }
      if (rec.reversalRequest?.status === 'PENDING') {
        acc.pendingReversalCount += 1;
      }
      return acc;
    },
    { totalCount: 0, paidCount: 0, paidAmount: 0, deferredCount: 0, deferredAmount: 0, reversedCount: 0, reversedAmount: 0, pendingReversalCount: 0 },
  );

  return { records, count: records.length, summary };
}

// Req 101: view single extra-hours financial record details + status timeline
export async function getFinancialRecordById(settlementId) {
  assertSettlementId(settlementId);
  const doc = await ExtraHoursSettlement.findById(settlementId)
    .populate('student', 'studentId fullName email major semester')
    .populate('academicTerm', 'name')
    .populate('reversedBy', 'fullName email')
    .populate('request')
    .lean();

  if (!doc) {
    throw err(404, 'FINANCIAL_RECORD_NOT_FOUND', 'Extra-hours financial record not found.', 'Refresh the financial records list and try again.');
  }

  const record = formatFinancialRecord(doc);
  const history = doc.request ? buildStatusEvents(doc.request) : [];
  return { record, history };
}

// Req 102: refund a paid charge to the student's wallet OR cancel an unpaid deferred charge
// without crediting the wallet. In both cases, revoke extra hours, pull schedule additions, and retain history.
export async function reverseFinancialRecord(settlementId, { actor = {}, reason = '', now = new Date() } = {}) {
  assertSettlementId(settlementId);
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    throw err(400, 'REVERSAL_REASON_REQUIRED', 'A reversal reason is required.', 'Explain why this charge is being refunded or cancelled.');
  }
  if (cleanReason.length > 500) {
    throw err(400, 'REVERSAL_REASON_TOO_LONG', 'The reversal reason must be 500 characters or fewer.', 'Shorten the reason note and try again.');
  }

  const txResult = await inTransaction(async (session) => {
    const existing = await ExtraHoursSettlement.findById(settlementId).session(session).lean();
    if (!existing) {
      throw err(404, 'FINANCIAL_RECORD_NOT_FOUND', 'Extra-hours financial record not found.', 'Refresh the list and try again.');
    }
    if (existing.status === 'REFUNDED') {
      throw err(409, 'ALREADY_REFUNDED', 'This paid extra-hours charge has already been refunded.', 'A paid charge cannot be refunded twice.');
    }
    if (existing.status === 'CANCELLED') {
      throw err(409, 'ALREADY_CANCELLED', 'This deferred extra-hours charge has already been cancelled.', 'It has already been removed from the next installment.');
    }
    if (!['SUCCEEDED', 'OUTSTANDING'].includes(existing.status)) {
      throw err(409, 'NOT_REVERSIBLE', `Records with status "${existing.status}" cannot be refunded or cancelled.`, 'Only paid (SUCCEEDED) or deferred (OUTSTANDING) records can be reversed.');
    }

    const request = await ExtraHoursRequest.findById(existing.request).session(session).lean();
    if (!request) {
      throw err(404, 'REQUEST_NOT_FOUND', 'The linked extra-hours request no longer exists.', 'Contact support.');
    }

    const isPaid = existing.status === 'SUCCEEDED';
    const nextSettlementStatus = isPaid ? 'REFUNDED' : 'CANCELLED';
    const nextRequestSettlementStatus = isPaid ? 'Refunded' : 'Cancelled';

    // Atomically claim the active record so concurrent requests cannot refund/cancel twice.
    const setFields = {
      status: nextSettlementStatus,
      reversedAt: now,
      reversedBy: actor.id || null,
      reversalReason: cleanReason,
      'reversalRequest.status': 'APPROVED',
      'reversalRequest.decidedAt': now,
      'reversalRequest.decidedBy': actor.id || null,
      'reversalRequest.decisionNote': cleanReason,
    };
    const claimed = await ExtraHoursSettlement.findOneAndUpdate(
      { _id: existing._id, status: existing.status },
      {
        $set: setFields,
        $unset: { activeKey: '' },
      },
      { new: true, session },
    ).lean();

    if (!claimed) {
      throw err(409, isPaid ? 'ALREADY_REFUNDED' : 'ALREADY_CANCELLED', 'This financial record was already reversed.', 'Refresh the record to view its updated status.');
    }

    // Revoke extra hours, pull schedule courses, release offering/slot seats, and append status history.
    const revocation = await revokeExtraHours(request, {
      session,
      settlementStatus: nextRequestSettlementStatus,
      now,
      actor,
      note: isPaid
        ? `Refunded ${CURRENCY} ${existing.amount} to wallet (${existing.reference}): ${cleanReason}`
        : `Cancelled deferred charge (${existing.reference}): ${cleanReason}`,
    });

    // Paid charges are refunded to the student's wallet; unpaid deferred charges do NOT credit the wallet.
    let walletResult = null;
    if (isPaid && existing.amount > 0) {
      walletResult = await postWalletTransaction({
        studentId: String(existing.student),
        direction: 'CREDIT',
        amount: egpToWalletUnits(existing.amount),
        sourceType: WALLET_REFUND_SOURCE_TYPE,
        sourceReference: existing.reference,
        sourceEventId: walletRefundEventId(existing.request),
        occurredAt: now,
      }, { session });

      await ExtraHoursSettlement.updateOne(
        { _id: existing._id },
        { $set: { refundWalletTransactionId: String(walletResult.transaction?._id ?? '') } },
        { session },
      );

      // The successful refund, wallet credit, revocation, audit event, and
      // inbox notification share this transaction. A failed notice aborts all.
      await notifyExtraHoursRefund({
        settlement: { ...claimed, request: existing.request, student: existing.student },
        actorId: actor.id,
        actorRole: actor.role,
        session,
      });
    }

    return {
      action: isPaid ? 'REFUNDED_TO_WALLET' : 'DEFERRED_CHARGE_CANCELLED',
      walletCredited: Boolean(walletResult),
      walletBalance: walletResult ? walletResult.balance : null,
      refundWalletTransactionId: walletResult ? String(walletResult.transaction?._id ?? '') : null,
      removedCourses: revocation.removedCourses,
      workflow: revocation.workflow,
    };
  });

  const details = await getFinancialRecordById(settlementId);
  return { ...details, reversal: txResult };
}

// Student-initiated financial-reversal request (authoritative pending request for FR-120 notification trigger).
export async function requestFinancialReversal(studentId, requestId, { reason = '', now = new Date() } = {}) {
  assertRequestId(requestId);
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    throw err(400, 'REVERSAL_REASON_REQUIRED', 'Please provide a reason for your refund or cancellation request.', 'Explain why you want to reverse this extra-hours charge.');
  }
  if (cleanReason.length > 500) {
    throw err(400, 'REVERSAL_REASON_TOO_LONG', 'The reason must be 500 characters or fewer.', 'Shorten your reason and try again.');
  }

  const submission = await inTransaction(async (session) => {
    const request = await ExtraHoursRequest.findOne({ _id: requestId, student: studentId }).session(session).lean();
    if (!request) {
      throw err(404, 'REQUEST_NOT_FOUND', 'Extra-hours request not found.', 'Refresh your extra-hours list and try again.');
    }

    const activeSettlement = await ExtraHoursSettlement.findOne({
      request: request._id,
      student: studentId,
      status: { $in: ['SUCCEEDED', 'OUTSTANDING'] },
    }).session(session).lean();

    if (!activeSettlement) {
      throw err(
        409,
        'NO_REVERSIBLE_SETTLEMENT',
        'Only a paid or deferred extra-hours charge can be requested for reversal.',
        'If this request has not been settled yet, no refund or cancellation is needed.',
      );
    }

    if (activeSettlement.reversalRequest?.status === 'PENDING') {
      throw err(
        409,
        'REVERSAL_ALREADY_PENDING',
        'A financial-reversal request for this charge is already pending Coordinator review.',
        'Wait for the Coordinator to review your existing request.',
      );
    }

    const updated = await ExtraHoursSettlement.findOneAndUpdate(
      {
        _id: activeSettlement._id,
        status: { $in: ['SUCCEEDED', 'OUTSTANDING'] },
        'reversalRequest.status': { $ne: 'PENDING' },
      },
      {
        $set: {
          'reversalRequest.status': 'PENDING',
          'reversalRequest.reason': cleanReason,
          'reversalRequest.requestedAt': now,
          'reversalRequest.requestedBy': studentId,
          'reversalRequest.decidedAt': null,
          'reversalRequest.decidedBy': null,
          'reversalRequest.decisionNote': '',
        },
        $inc: { 'reversalRequest.requestVersion': 1 },
      },
      { new: true, session },
    ).lean();

    if (!updated) {
      throw err(409, 'REVERSAL_ALREADY_PENDING', 'A financial-reversal request is already pending.', 'Refresh the page to see the current status.');
    }

    await ExtraHoursRequest.updateOne(
      { _id: request._id },
      {
        $push: {
          statusHistory: historyEntry(HISTORY_EVENTS.REVERSAL_REQUESTED, {
            actorId: studentId,
            actorRole: 'ADVISING_STUDENT',
            note: cleanReason,
            at: now,
          }),
        },
      },
      { session },
    );

    const requestVersion = updated.reversalRequest.requestVersion;
    const notice = await notifyCoordinatorsOfWorkflowTransition({
      studentId,
      actorId: studentId,
      actorRole: 'ADVISING_STUDENT',
      eventAction: 'FINANCIAL_REVERSAL_REQUEST_SUBMITTED',
      eventKey: `financial-reversal:${updated._id}:request:${requestVersion}`,
      notificationType: 'FINANCIAL_REVERSAL_REQUEST_SUBMITTED',
      title: 'Financial-reversal request submitted',
      message: 'A student submitted a financial-reversal request for Coordinator review. This request has not yet refunded or cancelled the charge.',
      relatedEntityId: updated._id,
      details: { settlementId: String(updated._id), requestId: String(request._id), requestVersion },
      session,
    });

    return { settlementId: String(updated._id), notice };
  });

  logNoActiveCoordinatorRecipients(submission.notice);
  const details = await getFinancialRecordById(submission.settlementId);
  return { ...details, reversalRequested: true };
}

// Coordinator / Administrator rejects a student's pending financial-reversal request (keeps charge active).
export async function rejectFinancialReversalRequest(settlementId, { actor = {}, note = '', now = new Date() } = {}) {
  assertSettlementId(settlementId);
  const cleanNote = String(note || '').trim();
  if (!cleanNote) {
    throw err(400, 'REJECTION_NOTE_REQUIRED', 'A decision note is required when rejecting a reversal request.', 'Explain why the refund or cancellation request was rejected.');
  }
  if (cleanNote.length > 500) {
    throw err(400, 'REJECTION_NOTE_TOO_LONG', 'The decision note must be 500 characters or fewer.', 'Shorten the note and try again.');
  }

  await inTransaction(async (session) => {
    const existing = await ExtraHoursSettlement.findById(settlementId).session(session).lean();
    if (!existing) {
      throw err(404, 'FINANCIAL_RECORD_NOT_FOUND', 'Extra-hours financial record not found.', 'Refresh the list and try again.');
    }
    if (existing.reversalRequest?.status !== 'PENDING') {
      throw err(409, 'NO_PENDING_REVERSAL_REQUEST', 'There is no pending financial-reversal request on this record.', 'Refresh the record to see its current status.');
    }

    const claimed = await ExtraHoursSettlement.findOneAndUpdate(
      { _id: existing._id, 'reversalRequest.status': 'PENDING' },
      {
        $set: {
          'reversalRequest.status': 'REJECTED',
          'reversalRequest.decidedAt': now,
          'reversalRequest.decidedBy': actor.id || null,
          'reversalRequest.decisionNote': cleanNote,
        },
      },
      { new: true, session },
    ).lean();

    if (!claimed) {
      throw err(409, 'NO_PENDING_REVERSAL_REQUEST', 'This reversal request was already processed.', 'Refresh the record.');
    }

    await ExtraHoursRequest.updateOne(
      { _id: existing.request },
      {
        $push: {
          statusHistory: historyEntry(HISTORY_EVENTS.REVERSAL_REJECTED, {
            actorId: actor.id,
            actorRole: actor.role || 'COORDINATOR',
            note: cleanNote,
            at: now,
          }),
        },
      },
      { session },
    );
  });

  return getFinancialRecordById(settlementId);
}
