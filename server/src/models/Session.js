import mongoose from 'mongoose';

const sessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true, index: true },
  identityId: { type: mongoose.Schema.Types.ObjectId, required: true },
  identityType: { type: String, required: true, enum: ['User', 'Student'] },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

export const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema);