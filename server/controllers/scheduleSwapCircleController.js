import ScheduleSwapCircle from '../models/ScheduleSwapCircle.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import { requireRule } from '../services/schedulingRules.js';
import { objectId, swapHandler, termById, transaction } from '../services/scheduleSwapRules.js';
import { decideCircle, findCircleForStudent, refreshCircle, serializeCircle } from '../services/scheduleSwapCircles.js';
import { expireOpenRequests } from '../services/scheduleSwapExpiry.js';

export const listMyCircles = swapHandler(async (req, res) => {
  const term = await termById(req.query.termId);
  await expireOpenRequests({ requesterId: req.user.id, termId: term._id });
  const circles = await transaction(async session => {
    const records = await ScheduleSwapCircle.find({ academicTerm: term._id, 'participants.student': req.user.id })
      .sort({ createdAt: -1 }).session(session);
    for (const circle of records) await refreshCircle(circle, session);
    return records;
  });
  const ownRequest = await ScheduleSwapRequest.findOne({ requester: req.user.id, academicTerm: term._id, status: 'Open' }).lean();
  res.json({ success: true, data: { circles: circles.map(circle => serializeCircle(circle, req.user.id)),
    openRequest: ownRequest ? { requestId: String(ownRequest._id), circleOptIn: Boolean(ownRequest.circleOptIn), reserved: Boolean(ownRequest.reservedCircle) } : null } });
});

export const findMyCircle = swapHandler(async (req, res) => {
  objectId(req.body?.termId, 'academic term');
  const circle = await findCircleForStudent(req.user.id, req.body.termId);
  res.json({ success: true, data: { circle: circle ? serializeCircle(circle, req.user.id) : null } });
});

export const respondToCircle = swapHandler(async (req, res) => {
  objectId(req.params.id, 'swap circle');
  requireRule(['accept', 'decline'].includes(req.body?.decision), 'Choose accept or decline.');
  const circle = await decideCircle(req.user.id, req.params.id, req.body.decision);
  res.json({ success: true, data: { circle: serializeCircle(circle, req.user.id) } });
});
