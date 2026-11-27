import mongoose from 'mongoose';

export const SETTLEMENT_METHODS = ['WALLET', 'GATEWAY', 'NEXT_INSTALLMENT'];
export const SETTLEMENT_STATUSES = ['PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'OUTSTANDING', 'REFUNDED'];
// Statuses that mean "this request is settled": at most one such record may exist per request.
export const ACTIVE_SETTLEMENT_STATUSES = ['SUCCEEDED', 'OUTSTANDING'];

// Reqs 90-95: one document per payment ATTEMPT or confirmed charge for an approved extra-hours request.
// Attempts are never overwritten: a retry creates a new document with attempt + 1.
// Card data is never stored here; card entry happens only on the payment provider's hosted page.
const extraHoursSettlementSchema = new mongoose.Schema({
  request: { type: mongoose.Schema.Types.ObjectId, ref: 'ExtraHoursRequest', required: true, immutable: true, index: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, immutable: true, index: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  // EGP. The wallet scale and the gateway's piasters are converted in exactly one place each (see the services).
  amount: { type: Number, required: true, min: 0, immutable: true },
  method: { type: String, required: true, enum: SETTLEMENT_METHODS, immutable: true },
  status: { type: String, required: true, enum: SETTLEMENT_STATUSES, default: 'PENDING', index: true },
  // Receipt/transaction reference (WAL-..., GW-...) or the deferred reference (DEF-<year>-<id>).
  // Gateway attempts also send it to the provider as the unique per-attempt special reference.
  reference: { type: String, required: true, trim: true, immutable: true },
  attempt: { type: Number, required: true, min: 1, immutable: true },
  gatewaySessionId: { type: String, trim: true, default: null },
  gatewayTransactionId: { type: String, trim: true, default: null },
  walletTransactionId: { type: String, trim: true, default: null },
  installment: { type: mongoose.Schema.Types.ObjectId, ref: 'TuitionInstallment', default: null },
  installmentLabel: { type: String, trim: true, default: null },
  installmentDeadline: { type: Date, default: null },
  confirmedAt: { type: Date, default: null },
  paidAt: { type: Date, default: null },
  // Safe, user-facing text only. Raw gateway messages are never stored here.
  failureReason: { type: String, trim: true, default: null },
  // Flags a payment that was taken but needs a person: ACTIVATION_PENDING (money received, hours could not be
  // activated yet) or DUPLICATE_PAYMENT (a second payment arrived for an already-settled request).
  anomaly: { type: String, enum: ['ACTIVATION_PENDING', 'DUPLICATE_PAYMENT', null], default: null },
  // The student cancelled while the provider still reported the payment as PENDING. The attempt stays watchable: a late
  // success is matched to the request by the webhook or by reconciling (see reconcileAttempt).
  cancelledWhilePending: { type: Boolean, default: false },
  // = the request id while the record is SUCCEEDED/OUTSTANDING, absent otherwise. The unique sparse index below is
  // what guarantees a request can never be paid twice, or paid AND deferred.
  activeKey: { type: String, default: undefined },
  // Req 102: reversal audit metadata (populated when refunded or deferred charge cancelled).
  reversedAt: { type: Date, default: null },
  reversedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reversalReason: { type: String, trim: true, default: '' },
  refundWalletTransactionId: { type: String, trim: true, default: null },
  // Student-submitted financial-reversal request lifecycle (pre-requisite hook for FR-120).
  reversalRequest: {
    status: { type: String, enum: ['NONE', 'PENDING', 'APPROVED', 'REJECTED'], default: 'NONE', index: true },
    reason: { type: String, trim: true, default: '' },
    requestedAt: { type: Date, default: null },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', default: null },
    requestVersion: { type: Number, min: 0, default: 0 },
    decidedAt: { type: Date, default: null },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decisionNote: { type: String, trim: true, default: '' },
  },
}, { timestamps: true });

extraHoursSettlementSchema.index({ reference: 1 }, { unique: true });
extraHoursSettlementSchema.index({ request: 1, attempt: 1 }, { unique: true });
extraHoursSettlementSchema.index({ status: 1, method: 1, createdAt: -1 });
extraHoursSettlementSchema.index({ 'reversalRequest.status': 1, createdAt: -1 });
extraHoursSettlementSchema.index({ activeKey: 1 }, { unique: true, partialFilterExpression: { activeKey: { $exists: true } } });

export const ExtraHoursSettlement = mongoose.models.ExtraHoursSettlement || mongoose.model('ExtraHoursSettlement', extraHoursSettlementSchema);
export default ExtraHoursSettlement;
