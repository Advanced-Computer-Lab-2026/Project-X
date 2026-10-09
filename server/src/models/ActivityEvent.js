import mongoose from 'mongoose';

const activityEventSchema = new mongoose.Schema({
  targetType: { type: String, required: true, enum: ['Student', 'Advisor'] },
  targetId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  action: { type: String, required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, required: true },
  actorRole: { type: String, required: true },
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true });
activityEventSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

export const ActivityEvent = mongoose.models.ActivityEvent || mongoose.model('ActivityEvent', activityEventSchema);