import { Notification } from '../models/Notification.js';

const owner = (req) => ({ recipientId: req.auth.id, recipientModel: req.auth.identityType });
const publicFields = '_id type title message relatedEntityId readAt createdAt';
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });

export async function listNotifications(req, res, next) {
  res.set('Cache-Control', 'no-store');
  const page = req.query.page ?? '1';
  if (typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page)) {
    return fail(res, 400, 'INVALID_PAGE', 'The notification page is invalid.', 'Use a positive page number.');
  }
  try {
    const pageSize = 20;
    const [rows, unreadCount] = await Promise.all([
      Notification.find(owner(req)).select(publicFields)
        .sort({ createdAt: -1, _id: -1 }).skip((Number(page) - 1) * pageSize).limit(pageSize + 1).lean(),
      Notification.countDocuments({ ...owner(req), readAt: null }),
    ]);
    return res.json({ notifications: rows.slice(0, pageSize), unreadCount, page: Number(page), hasMore: rows.length > pageSize });
  } catch (error) { return next(error); }
}

export async function markNotificationRead(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) {
    return fail(res, 400, 'INVALID_NOTIFICATION_ID', 'The notification ID is invalid.', 'Refresh your inbox and select a notification.');
  }
  try {
    const filter = { ...owner(req), _id: req.params.id };
    // Conditional update preserves the first read time, including concurrent requests.
    await Notification.updateOne({ ...filter, readAt: null }, { $set: { readAt: new Date() } });
    const notification = await Notification.findOne(filter).select(publicFields).lean();
    if (!notification) return fail(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.', 'Refresh your inbox; you can only update your own notifications.');
    return res.json({ notification });
  } catch (error) { return next(error); }
}
