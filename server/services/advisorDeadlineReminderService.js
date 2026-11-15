import { randomUUID } from 'node:crypto';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { User } from '../models/User.js';
import { AdvisorDeadlineReminder } from '../models/AdvisorDeadlineReminder.js';
import { createNotification } from './notificationService.js';
import { sendAdvisorDeadlineEmail } from './advisorDeadlineMailer.js';
import { getAdvisorDeadlineReminderConfig, localCalendarDate, reminderTargetDate } from '../config/advisorDeadlineReminders.js';

export const ELIGIBLE_REMINDER_SCHEDULE_STATUSES = Object.freeze(['Draft', 'Ready for Student Review']);
const ACTIVE = 'ACTIVE';
const LEASE_MS = 2 * 60 * 1000;
const RETRY_BASE_MS = 5 * 60 * 1000;
const RETRY_MAX_MS = 6 * 60 * 60 * 1000;

const idString = (value) => value == null ? '' : String(value._id || value).toLowerCase();
const later = (value, now) => !value || new Date(value) <= now;
const retryDelay = (attempt) => Math.min(RETRY_BASE_MS * (2 ** Math.max(0, attempt - 1)), RETRY_MAX_MS);
const SAFE_ERROR_CODES = new Set([
  'SMTP_NOT_CONFIGURED', 'SMTP_RECIPIENT_REJECTED', 'SMTP_ACCEPTANCE_UNCONFIRMED',
  'SMTP_OUTCOME_UNKNOWN', 'SMTP_SEND_FAILED', 'ECONNECTION', 'ETIMEDOUT', 'EAUTH',
  'EENVELOPE', 'ESOCKET', 'EMAIL_STATE_UNCONFIRMED', 'DELIVERY_FAILED',
]);
const safeErrorCode = (error) => SAFE_ERROR_CODES.has(String(error?.code || '').toUpperCase())
  ? String(error.code).toUpperCase() : 'DELIVERY_FAILED';

export function groupEligibleAdvisingSchedules(schedules) {
  const advisorCounts = new Map();
  let total = 0;
  for (const schedule of schedules || []) {
    const student = schedule.student;
    if (!student || student.type !== 'Advising' || !ELIGIBLE_REMINDER_SCHEDULE_STATUSES.includes(schedule.status)) continue;
    total += 1;
    const advisorId = idString(student.advisor);
    if (advisorId) advisorCounts.set(advisorId, (advisorCounts.get(advisorId) || 0) + 1);
  }
  return { advisorCounts, total };
}

export function buildReminderContent(termName, deadline, scheduleCount, recipientRole, leadDays = 7) {
  const scheduleLabel = scheduleCount === 1 ? 'schedule' : 'schedules';
  const audience = recipientRole === 'COORDINATOR'
    ? `open advising ${scheduleLabel} across the term`
    : `open ${scheduleLabel} for your assigned advising students`;
  return {
    type: 'ADVISING_DEADLINE_REMINDER',
    title: `Advising deadline in ${leadDays} days: ${termName}`,
    message: `You have ${scheduleCount} ${audience} for ${termName}. Please review them before the advising deadline on ${deadline}.`,
  };
}

function eligibleScheduleQuery(StudentScheduleModel, academicTermId) {
  return StudentScheduleModel.find({ academicTerm: academicTermId, status: { $in: ELIGIBLE_REMINDER_SCHEDULE_STATUSES } })
    .select('student status')
    .populate({ path: 'student', select: '_id type advisor' })
    .lean();
}

async function assignedAdvisorUsers(UserModel, advisorIds) {
  if (!advisorIds.length) return [];
  return UserModel.find({
    _id: { $in: advisorIds },
    role: 'ADVISOR',
    accountStatus: ACTIVE,
  }).select('_id role email notificationEmail').lean();
}

async function recipientsForTerm(academicTermId, models) {
  const schedules = await eligibleScheduleQuery(models.StudentScheduleModel, academicTermId);
  const { advisorCounts, total } = groupEligibleAdvisingSchedules(schedules);
  if (!total) return [];

  const advisorUsers = await assignedAdvisorUsers(models.UserModel, [...advisorCounts.keys()]);
  const coordinators = await models.UserModel.find({ role: 'COORDINATOR', accountStatus: ACTIVE })
    .select('_id role email notificationEmail').lean();
  const recipients = advisorUsers.map((user) => ({
    recipientId: user._id,
    recipientRole: 'ADVISOR',
    scheduleCount: advisorCounts.get(idString(user._id)) || 0,
  })).filter((recipient) => recipient.scheduleCount > 0);
  for (const coordinator of coordinators) {
    recipients.push({ recipientId: coordinator._id, recipientRole: 'COORDINATOR', scheduleCount: total });
  }
  return recipients;
}

async function currentRecipientContext(reminder, models) {
  const userFilter = {
    _id: reminder.recipientId,
    role: reminder.recipientRole,
    accountStatus: ACTIVE,
  };
  const user = await models.UserModel.findOne(userFilter).select('_id role email notificationEmail').lean();
  if (!user) return { user: null, scheduleCount: 0 };
  const schedules = await eligibleScheduleQuery(models.StudentScheduleModel, reminder.academicTerm);
  const { advisorCounts, total } = groupEligibleAdvisingSchedules(schedules);
  const scheduleCount = reminder.recipientRole === 'COORDINATOR' ? total : advisorCounts.get(idString(reminder.recipientId)) || 0;
  return { user, scheduleCount };
}

async function upsertReminder(ReminderModel, term, recipient, config, targetDate) {
  const identity = { academicTerm: term._id, recipientId: recipient.recipientId };
  const values = {
    recipientRole: recipient.recipientRole,
    deadlineAt: term.advisingDeadline,
    targetLocalDate: targetDate,
    leadDays: config.leadDays,
    timeZone: config.timeZone,
    scheduleCount: recipient.scheduleCount,
  };
  try {
    return await ReminderModel.findOneAndUpdate(identity, { $setOnInsert: values }, {
      upsert: true,
      new: true,
      runValidators: true,
      setDefaultsOnInsert: true,
    }).lean();
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await ReminderModel.findOne(identity).lean();
    if (existing) return existing;
    throw error;
  }
}

async function updateReminder(ReminderModel, id, update) {
  await ReminderModel.updateOne({ _id: id }, update);
}

async function synchronizeDeadline(reminder, term, config, now, ReminderModel) {
  const targetDate = reminderTargetDate(term.advisingDeadline, config.leadDays, config.timeZone);
  const changed = new Date(reminder.deadlineAt).getTime() !== new Date(term.advisingDeadline).getTime()
    || reminder.targetLocalDate !== targetDate
    || reminder.leadDays !== config.leadDays
    || reminder.timeZone !== config.timeZone;
  if (!changed) return { targetDate, changed: false };
  await updateReminder(ReminderModel, reminder._id, { $set: {
    deadlineAt: term.advisingDeadline,
    targetLocalDate: targetDate,
    leadDays: config.leadDays,
    timeZone: config.timeZone,
  } });
  return { targetDate, changed: true };
}

async function skipPendingChannels(ReminderModel, reminder) {
  await ReminderModel.updateOne({ _id: reminder._id, 'inApp.status': { $in: ['PENDING', 'FAILED'] } }, {
    $set: { 'inApp.status': 'SKIPPED', 'inApp.lastErrorCode': 'NO_LONGER_ELIGIBLE' },
  });
  await ReminderModel.updateOne({ _id: reminder._id, 'email.status': { $in: ['PENDING', 'FAILED'] } }, {
    $set: { 'email.status': 'SKIPPED', 'email.lastErrorCode': 'NO_LONGER_ELIGIBLE', 'email.nextAttemptAt': null },
  });
}

async function deliverInApp(reminder, context, term, dependencies, now) {
  if (!['PENDING', 'FAILED'].includes(reminder.inApp?.status) || !later(reminder.inApp?.nextAttemptAt, now)) return false;
  if (!context.user || !context.scheduleCount) {
    await dependencies.ReminderModel.updateOne({ _id: reminder._id, 'inApp.status': { $in: ['PENDING', 'FAILED'] } }, {
      $set: { 'inApp.status': 'SKIPPED', 'inApp.lastErrorCode': 'NO_LONGER_ELIGIBLE' },
    });
    return false;
  }
  const deadline = new Date(term.advisingDeadline).toLocaleDateString('en-GB', { timeZone: dependencies.config.timeZone });
  const content = buildReminderContent(term.name, deadline, context.scheduleCount, reminder.recipientRole, dependencies.config.leadDays);
  try {
    await dependencies.createNotice({
      recipientId: reminder.recipientId,
      recipientModel: 'User',
      ...content,
      message: content.message,
      relatedEntityId: term._id,
      sourceEventId: reminder._id,
    });
    await dependencies.ReminderModel.updateOne({ _id: reminder._id, 'inApp.status': { $ne: 'SENT' } }, {
      $set: { 'inApp.status': 'SENT', 'inApp.sentAt': now, 'inApp.lastAttemptAt': now, 'inApp.nextAttemptAt': null, 'inApp.lastErrorCode': '' },
      $inc: { 'inApp.attempts': 1 },
    });
    return true;
  } catch (error) {
    const attempts = Number(reminder.inApp?.attempts || 0) + 1;
    await dependencies.ReminderModel.updateOne({ _id: reminder._id, 'inApp.status': { $ne: 'SENT' } }, {
      $set: {
        'inApp.status': 'FAILED',
        'inApp.lastAttemptAt': now,
        'inApp.nextAttemptAt': new Date(now.getTime() + retryDelay(attempts)),
        'inApp.lastErrorCode': safeErrorCode(error),
      },
      $inc: { 'inApp.attempts': 1 },
    });
    return false;
  }
}

async function claimEmail(ReminderModel, reminder, now) {
  const leaseToken = randomUUID();
  const claimed = await ReminderModel.findOneAndUpdate({
    _id: reminder._id,
    'email.status': { $in: ['PENDING', 'FAILED'] },
    $or: [
      { 'email.nextAttemptAt': null },
      { 'email.nextAttemptAt': { $exists: false } },
      { 'email.nextAttemptAt': { $lte: now } },
    ],
  }, {
    $set: {
      'email.status': 'SENDING',
      'email.leaseToken': leaseToken,
      'email.leaseUntil': new Date(now.getTime() + LEASE_MS),
      'email.lastAttemptAt': now,
    },
    $inc: { 'email.attempts': 1 },
  }, { new: true }).lean();
  return claimed ? { reminder: claimed, leaseToken } : null;
}

async function deliverEmail(reminder, term, dependencies, now) {
  const claim = await claimEmail(dependencies.ReminderModel, reminder, now);
  if (!claim) return false;
  const leaseFilter = { _id: reminder._id, 'email.status': 'SENDING', 'email.leaseToken': claim.leaseToken };
  let sendStarted = false;
  try {
    const current = await currentRecipientContext(claim.reminder, dependencies);
    if (!current.user || !current.scheduleCount) {
      await dependencies.ReminderModel.updateOne(leaseFilter, { $set: {
        'email.status': 'SKIPPED', 'email.lastErrorCode': 'NO_LONGER_ELIGIBLE',
        'email.nextAttemptAt': null, 'email.leaseToken': '', 'email.leaseUntil': null,
      } });
      return false;
    }
    await dependencies.ReminderModel.updateOne(leaseFilter, { $set: { scheduleCount: current.scheduleCount } });
    const deadline = new Date(term.advisingDeadline).toLocaleDateString('en-GB', { timeZone: dependencies.config.timeZone });
    sendStarted = true;
    await dependencies.sendEmail({
      to: current.user.notificationEmail || current.user.email,
      termName: term.name,
      deadline,
      scheduleCount: current.scheduleCount,
      recipientRole: reminder.recipientRole,
      leadDays: dependencies.config.leadDays,
    });
    const updated = await dependencies.ReminderModel.updateOne(leaseFilter, { $set: {
      'email.status': 'SENT', 'email.sentAt': now, 'email.nextAttemptAt': null,
      'email.lastErrorCode': '', 'email.leaseToken': '', 'email.leaseUntil': null,
    } });
    if (updated.matchedCount !== 1) {
      const error = new Error('Email acceptance could not be persisted.');
      error.code = 'EMAIL_STATE_UNCONFIRMED';
      error.outcome = 'UNKNOWN';
      throw error;
    }
    return true;
  } catch (error) {
    const outcome = !sendStarted || error?.outcome === 'NOT_ACCEPTED' ? 'FAILED' : 'UNKNOWN';
    const attempt = Number(claim.reminder.email?.attempts || 1);
    await dependencies.ReminderModel.updateOne(leaseFilter, { $set: {
      'email.status': outcome,
      'email.nextAttemptAt': outcome === 'FAILED' ? new Date(now.getTime() + retryDelay(attempt)) : null,
      'email.lastErrorCode': safeErrorCode(error),
      'email.leaseToken': '',
      'email.leaseUntil': null,
    } });
    return false;
  }
}

async function markExpiredEmailClaims(ReminderModel, now) {
  const result = await ReminderModel.updateMany({
    'email.status': 'SENDING',
    'email.leaseUntil': { $lte: now },
  }, { $set: {
    'email.status': 'UNKNOWN',
    'email.lastErrorCode': 'DELIVERY_OUTCOME_UNKNOWN_AFTER_INTERRUPTION',
    'email.nextAttemptAt': null,
    'email.leaseToken': '',
    'email.leaseUntil': null,
  } });
  return result.modifiedCount || 0;
}

function dependencySet(overrides = {}) {
  return {
    AcademicTermModel: overrides.AcademicTermModel || AcademicTerm,
    StudentScheduleModel: overrides.StudentScheduleModel || StudentSchedule,
    UserModel: overrides.UserModel || User,
    ReminderModel: overrides.ReminderModel || AdvisorDeadlineReminder,
    createNotice: overrides.createNotice || createNotification,
    sendEmail: overrides.sendEmail || sendAdvisorDeadlineEmail,
    config: overrides.config || getAdvisorDeadlineReminderConfig(overrides.env || process.env),
    logger: overrides.logger || console,
  };
}

export function createAdvisorDeadlineReminderRunner(overrides = {}) {
  const dependencies = dependencySet(overrides);
  return async function runAdvisorDeadlineReminders({ now = new Date() } = {}) {
    const stats = { termsDue: 0, remindersFoundOrCreated: 0, inAppSent: 0, emailSent: 0, failed: 0, unknown: 0, skipped: 0, expiredClaims: 0 };
    const today = localCalendarDate(now, dependencies.config.timeZone);
    stats.expiredClaims = await markExpiredEmailClaims(dependencies.ReminderModel, now);
    const terms = await dependencies.AcademicTermModel.find({ advisingDeadline: { $type: 'date' } })
      .select('_id name advisingDeadline').lean();
    for (const term of terms) {
      const targetDate = reminderTargetDate(term.advisingDeadline, dependencies.config.leadDays, dependencies.config.timeZone);
      if (targetDate !== today) continue;
      stats.termsDue += 1;
      const recipients = await recipientsForTerm(term._id, dependencies);
      for (const recipient of recipients) {
        await upsertReminder(dependencies.ReminderModel, term, recipient, dependencies.config, targetDate);
        stats.remindersFoundOrCreated += 1;
      }
    }

    const pending = await dependencies.ReminderModel.find({
      $or: [
        { 'inApp.status': { $in: ['PENDING', 'FAILED'] } },
        { 'email.status': { $in: ['PENDING', 'FAILED'] } },
      ],
    }).lean();

    for (const reminder of pending) {
      // Always reload the term for pending delivery so a deadline edit made
      // during an overlapping run is honored before another channel is sent.
      const term = await dependencies.AcademicTermModel.findById(reminder.academicTerm)
        .select('_id name advisingDeadline').lean();
      if (!term?.advisingDeadline) {
        await skipPendingChannels(dependencies.ReminderModel, reminder);
        stats.skipped += 1;
        continue;
      }
      const currentTarget = reminderTargetDate(term.advisingDeadline, dependencies.config.leadDays, dependencies.config.timeZone);
      const deadlineState = await synchronizeDeadline(reminder, term, dependencies.config, now, dependencies.ReminderModel);
      // A deadline edit or configuration change may have moved this reminder's
      // target forward on an earlier poll. Keep deferring on every poll until
      // the current target date, not only on the poll that detects the change.
      if (currentTarget > today) continue;
      if (deadlineState.changed && currentTarget < today) {
        await skipPendingChannels(dependencies.ReminderModel, reminder);
        stats.skipped += 1;
        continue;
      }

      const context = await currentRecipientContext(reminder, dependencies);
      if (!context.user || !context.scheduleCount) {
        await skipPendingChannels(dependencies.ReminderModel, reminder);
        stats.skipped += 1;
        continue;
      }

      const inAppSent = await deliverInApp(reminder, context, term, dependencies, now);
      if (inAppSent) stats.inAppSent += 1;
      const emailSent = await deliverEmail(reminder, term, dependencies, now);
      if (emailSent) stats.emailSent += 1;
      const refreshed = await dependencies.ReminderModel.findById(reminder._id).lean();
      if (refreshed?.inApp?.status === 'FAILED' || refreshed?.email?.status === 'FAILED') stats.failed += 1;
      if (refreshed?.email?.status === 'UNKNOWN') stats.unknown += 1;
    }

    dependencies.logger.info?.(JSON.stringify({ event: 'FR121_REMINDER_RUN', ...stats }));
    return stats;
  };
}

export const runAdvisorDeadlineReminders = createAdvisorDeadlineReminderRunner();
