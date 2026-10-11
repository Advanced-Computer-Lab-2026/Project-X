import mongoose from 'mongoose';

// This is a balance projection for the immutable wallet ledger. It is created
// only when the first ledger entry is posted; a missing projection means zero.
const walletSchema = new mongoose.Schema({
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Student',
    required: true,
    unique: true,
    immutable: true,
    index: true,
  },
  // Amounts are stored in the application's smallest monetary unit. The
  // project has not defined a currency or display scale yet.
  balance: {
    type: Number,
    required: true,
    default: 0,
    min: 0,
    validate: {
      validator: Number.isSafeInteger,
      message: 'Wallet balance must be a safe integer.',
    },
  },
}, { timestamps: true });

export const Wallet = mongoose.models.Wallet || mongoose.model('Wallet', walletSchema);
export default Wallet;
