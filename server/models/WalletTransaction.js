import mongoose from 'mongoose';

const safePositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const safeNonNegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0;

// Wallet entries are an append-only financial ledger. Source fields stay
// intentionally generic so payment and refund modules can integrate later
// without this module defining their business entities.
const walletTransactionSchema = new mongoose.Schema({
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Student',
    required: true,
    immutable: true,
    index: true,
  },
  direction: {
    type: String,
    required: true,
    enum: ['CREDIT', 'DEBIT'],
    immutable: true,
  },
  // Stored in the system's smallest monetary unit; no currency/scale has been
  // defined by the project requirements yet.
  amount: {
    type: Number,
    required: true,
    immutable: true,
    validate: { validator: safePositiveInteger, message: 'Amount must be a positive safe integer.' },
  },
  sourceType: { type: String, required: true, trim: true, maxlength: 80, immutable: true },
  sourceReference: { type: String, required: true, trim: true, maxlength: 200, immutable: true },
  // Unique per student so a producer can safely retry the same source event.
  sourceEventId: { type: String, required: true, trim: true, maxlength: 200, immutable: true },
  balanceAfter: {
    type: Number,
    required: true,
    min: 0,
    immutable: true,
    validate: { validator: safeNonNegativeInteger, message: 'Resulting balance must be a safe non-negative integer.' },
  },
  occurredAt: { type: Date, required: true, default: Date.now, immutable: true },
}, { timestamps: true });

walletTransactionSchema.index({ student: 1, sourceEventId: 1 }, { unique: true });
walletTransactionSchema.index({ student: 1, occurredAt: -1, _id: -1 });
walletTransactionSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany'], function () {
  throw new Error('Wallet transactions are append-only and cannot be changed or deleted.');
});

export const WalletTransaction = mongoose.models.WalletTransaction || mongoose.model('WalletTransaction', walletTransactionSchema);
export default WalletTransaction;
