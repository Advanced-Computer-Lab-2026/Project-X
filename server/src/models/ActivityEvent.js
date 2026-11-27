import mongoose from 'mongoose';

const activityEventSchema = new mongoose.Schema({
  targetType: { type: String, required: true, enum: ['Student', 'Advisor'] },
  targetId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  action: { type: String, required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, required: true },
  actorRole: { type: String, required: true },
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
  idempotencyKey: { type: String, trim: true, maxlength: 128, default: undefined },
  notificationStatus: { type: String, enum: ['PENDING', 'SENT', 'SUPERSEDED', 'NO_RECIPIENTS'] },
}, { timestamps: true });
activityEventSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
activityEventSchema.index({ targetType: 1, targetId: 1, idempotencyKey: 1 }, {
  unique: true,
  partialFilterExpression: { idempotencyKey: { $type: 'string' } },
});

export const ActivityEvent = mongoose.models.ActivityEvent || mongoose.model('ActivityEvent', activityEventSchema);
