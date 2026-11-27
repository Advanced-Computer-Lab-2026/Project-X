import { Notification } from '../models/Notification.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import Student from '../models/Student.js';

const owner = (req) => ({ recipientId: req.auth.id, recipientModel: req.auth.identityType });
const publicFields = '_id type title message relatedEntityId readAt starred createdAt';
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
const objectId = value => /^[a-f\d]{24}$/i.test(String(value || '')) ? String(value) : null;

// This lookup discloses only identifiers already linked to an owned notice.
// A missing source record yields a page-level fallback, never a guessed target.
export async function getNotificationContext(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (!objectId(req.params.id)) return fail(res, 400, 'INVALID_NOTIFICATION_ID', 'The notification ID is invalid.', 'Refresh your inbox and select a notification.');
  try {
    const notice = await Notification.findOne({ ...owner(req), _id: req.params.id })
      .select('type relatedEntityId sourceEventId').lean();
    if (!notice) return fail(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.', 'Refresh your inbox; you can only open your own notifications.');
    const linkedId = objectId(notice.relatedEntityId);
    const event = notice.sourceEventId
      ? await ActivityEvent.findById(notice.sourceEventId).select('details').lean() : null;
    const details = event?.details || {};
    let recordId = linkedId;
    let academicTermId = objectId(details.academicTermId);
    if (notice.recipientModel === 'User' && req.auth.role === 'ADVISOR' && notice.type === 'ADVISOR_STUDENT_ASSIGNED') {
      const student = linkedId ? await Student.findOne({
        _id: linkedId, type: 'Advising', advisor: req.auth.id, active: true, accountStatus: 'ACTIVE',
      }).select('_id').lean() : null;
      recordId = student ? linkedId : null;
    } else if (notice.recipientModel === 'User' && req.auth.role === 'ADVISOR'
      && ['ADVISING_SLOT_CHANGE_SUBMITTED', 'ADVISING_SLOT_CHANGE_WITHDRAWN'].includes(notice.type)) {
      const assignedStudent = linkedId ? await Student.findOne({
        _id: linkedId, type: 'Advising', advisor: req.auth.id, active: true, accountStatus: 'ACTIVE',
      }).select('_id').lean() : null;
      recordId = null;
      const requestId = objectId(details.requestId);
      if (requestId && assignedStudent) {
        const record = await AdvisingSlotChangeRequest.findOne({ _id: requestId, student: linkedId })
          .select('_id academicTerm').lean();
        if (record) { recordId = requestId; academicTermId = objectId(record.academicTerm); }
      }
      if (!assignedStudent) academicTermId = null;
    } else if (notice.recipientModel === 'Student' && ['ADVISING_SCHEDULE_READY_FOR_REVIEW', 'ADVISING_SCHEDULE_PROCESSED', 'ADVISING_SCHEDULE_REOPENED'].includes(notice.type) && linkedId) {
      const record = await StudentSchedule.findOne({ _id: linkedId, student: req.auth.id }).select('academicTerm').lean();
      academicTermId = objectId(record?.academicTerm);
    } else if (notice.recipientModel === 'Student' && ['ADVISING_SLOT_CHANGE_APPROVED', 'ADVISING_SLOT_CHANGE_REJECTED'].includes(notice.type) && linkedId) {
      const record = await AdvisingSlotChangeRequest.findOne({ _id: linkedId, student: req.auth.id }).select('academicTerm').lean();
      academicTermId = objectId(record?.academicTerm);
    } else if (notice.recipientModel === 'Student' && /^EXTRA_HOURS_/.test(notice.type) && linkedId) {
      const record = await ExtraHoursRequest.findOne({ _id: linkedId, student: req.auth.id }).select('academicTerm').lean();
      academicTermId = objectId(record?.academicTerm);
    }
    return res.json({ recordId, academicTermId });
  } catch (error) { return next(error); }
}

export async function listNotifications(req, res, next) {
  res.set('Cache-Control', 'no-store');
  const page = req.query.page ?? '1';
  if (typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page)) {
    return fail(res, 400, 'INVALID_PAGE', 'The notification page is invalid.', 'Use a positive page number.');
  }
  const { q = '', readStatus = 'all', starred } = req.query;
  if (typeof q !== 'string' || q.length > 100) {
    return fail(res, 400, 'INVALID_SEARCH', 'Search must be text of up to 100 characters.', 'Shorten or clear your search and retry.');
  }
  if (!['all', 'unread'].includes(readStatus)) {
    return fail(res, 400, 'INVALID_READ_STATUS', 'Choose Inbox or Unread.', 'Reset the notification filter and retry.');
  }
  if (starred !== undefined && !['true', 'false'].includes(starred)) {
    return fail(res, 400, 'INVALID_STAR_FILTER', 'The starred filter is invalid.', 'Choose the Starred folder or return to Inbox.');
  }
  try {
    const pageSize = 20;
    const filter = { ...owner(req), ...(readStatus === 'unread' ? { readAt: null } : {}) };
    if (starred !== undefined) filter.starred = starred === 'true' ? true : { $ne: true };
    if (q.trim()) {
      const pattern = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ title: pattern }, { message: pattern }];
    }
    const [rows, unreadCount, total] = await Promise.all([
      Notification.find(filter).select(publicFields)
        .sort({ createdAt: -1, _id: -1 }).skip((Number(page) - 1) * pageSize).limit(pageSize + 1).lean(),
      Notification.countDocuments({ ...owner(req), readAt: null }),
      Notification.countDocuments(filter),
    ]);
    return res.json({ notifications: rows.slice(0, pageSize), unreadCount, total, pageSize, page: Number(page), hasMore: rows.length > pageSize });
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

async function updateOwnedNotification(req, res, next, update) {
  res.set('Cache-Control', 'no-store');
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) {
    return fail(res, 400, 'INVALID_NOTIFICATION_ID', 'The notification ID is invalid.', 'Refresh your inbox and select a notification.');
  }
  try {
    const notification = await Notification.findOneAndUpdate(
      { ...owner(req), _id: req.params.id }, { $set: update }, { new: true, runValidators: true }
    ).select(publicFields).lean();
    if (!notification) return fail(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.', 'Refresh your inbox; you can only update your own notifications.');
    return res.json({ notification });
  } catch (error) { return next(error); }
}

export function markNotificationUnread(req, res, next) {
  return updateOwnedNotification(req, res, next, { readAt: null });
}

export function setNotificationStar(req, res, next) {
  if (typeof req.body?.starred !== 'boolean') {
    return fail(res, 400, 'INVALID_STAR_STATE', 'Choose whether the notification should be starred.', 'Retry using Star or Unstar in your inbox.');
  }
  return updateOwnedNotification(req, res, next, { starred: req.body.starred });
}
