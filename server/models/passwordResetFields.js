import mongoose from 'mongoose';

// Embedded in the account so consuming a challenge and changing credentials
// can be one atomic MongoDB update, without a multi-document transaction.
const challengeSchema = new mongoose.Schema({
  challengeId: { type: String, required: true },
  digest: { type: String, required: true },
  requestedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  delivered: { type: Boolean, default: false },
  consumedAt: { type: Date, default: null },
}, { _id: false });

export const passwordResetFields = {
  authVersion: { type: Number, default: 0, min: 0 },
  passwordReset: { type: challengeSchema, select: false },
};
