import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  tokenId: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
});
// MongoDB removes expired records asynchronously. Authentication still checks expiry.
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RevokedToken = mongoose.models.RevokedToken || mongoose.model('RevokedToken', schema);
