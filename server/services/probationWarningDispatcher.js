import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';
import { assessProbationWarningEligibility, warningBelongsToEpisode } from './academicStandingRules.js';
import { takeStudentWriteFence } from './academicStandingHistory.js';
import { sendProbationWarningEmail } from './probationWarningMailer.js';

const CLAIM_MS = 2 * 60 * 1000;
const BASE_RETRY_MS = 5 * 60 * 1000;
const MAX_RETRY_MS = 6 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RETRYABLE_CODES = new Set(['SMTP_NOT_CONFIGURED', 'SMTP_RECIPIENT_REJECTED', 'SMTP_SEND_FAILED', 'ECONNECTION', 'ETIMEDOUT', 'EAUTH', 'EENVELOPE', 'ESOCKET']);
const isDue = (now) => ({ $or: [{ nextAttemptAt: null }, { nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: now } }] });
const safeCode = (error) => RETRYABLE_CODES.has(String(error?.code || '').toUpperCase())
  ? String(error.code).toUpperCase() : 'DELIVERY_FAILED';

async function withTransaction(callback, startSession = () => mongoose.startSession()) {
  const session = await startSession();
  try {
    let value;
    await session.withTransaction(async () => { value = await callback(session); });
    return value;
  } finally { await session.endSession(); }
}

function dependencies(overrides) {
  return {
    StandingModel: overrides.StandingModel || StudentSemesterStanding,
    WarningModel: overrides.WarningModel || ProbationWarning,
    startSession: overrides.startSession || (() => mongoose.startSession()),
    takeStudentWriteFence: overrides.takeStudentWriteFence || takeStudentWriteFence,
    sendEmail: overrides.sendEmail || sendProbationWarningEmail,
    logger: overrides.logger || console,
  };
}

async function settleExpiredClaims(WarningModel, now) {
  const [unknown, retryable] = await Promise.all([
    WarningModel.updateMany({ status: 'SENDING', sendStartedAt: { $ne: null }, leaseUntil: { $lte: now } }, {
      $set: { status: 'UNKNOWN', lastErrorCode: 'DELIVERY_OUTCOME_UNKNOWN_AFTER_INTERRUPTION', nextAttemptAt: null, leaseToken: '', leaseUntil: null,
        'attemptsHistory.$[attempt].completedAt': now,
        'attemptsHistory.$[attempt].outcome': 'UNKNOWN',
        'attemptsHistory.$[attempt].errorCode': 'DELIVERY_OUTCOME_UNKNOWN_AFTER_INTERRUPTION' },
    }, { arrayFilters: [{ 'attempt.completedAt': null, 'attempt.outcome': 'UNKNOWN' }] }),
    WarningModel.updateMany({ status: 'SENDING', sendStartedAt: null, leaseUntil: { $lte: now } }, {
      $set: { status: 'RETRYABLE', nextAttemptAt: now, lastErrorCode: 'CLAIM_EXPIRED_BEFORE_SEND', leaseToken: '', leaseUntil: null },
    }),
  ]);
  return (unknown.modifiedCount || 0) + (retryable.modifiedCount || 0);
}

async function claimWarning(WarningModel, warning, now) {
  const leaseToken = randomUUID();
  const claimed = await WarningModel.findOneAndUpdate({
    _id: warning._id,
    status: { $in: ['PENDING', 'RETRYABLE'] },
    attempts: { $lt: MAX_ATTEMPTS },
    ...isDue(now),
  }, {
    $set: { status: 'SENDING', leaseToken, leaseUntil: new Date(now.getTime() + CLAIM_MS), lastAttemptAt: now, sendStartedAt: null },
    $inc: { attempts: 1 },
  }, { new: true }).lean();
  return claimed ? { warning: claimed, leaseToken } : null;
}

async function prepareSend(claim, deps, now) {
  return withTransaction(async (session) => {
    const student = await deps.takeStudentWriteFence(claim.warning.student, session);
    const records = await deps.StandingModel.find({ student: student._id }).sort({ periodSequence: 1 }).session(session).lean();
    const eligibility = assessProbationWarningEligibility(student, records);
    if (!eligibility.eligible || !warningBelongsToEpisode(claim.warning, eligibility)) {
      await deps.WarningModel.updateOne({
        _id: claim.warning._id, status: 'SENDING', leaseToken: claim.leaseToken, sendStartedAt: null,
      }, {
        $set: { status: 'CANCELLED', nextAttemptAt: null, lastErrorCode: 'ELIGIBILITY_INVALIDATED', leaseToken: '', leaseUntil: null },
        $push: { attemptsHistory: { attempt: claim.warning.attempts, startedAt: now, completedAt: now, outcome: 'CANCELLED', errorCode: 'ELIGIBILITY_INVALIDATED' } },
      }, { session });
      return { cancelled: true };
    }
    const marked = await deps.WarningModel.updateOne({
      _id: claim.warning._id, status: 'SENDING', leaseToken: claim.leaseToken, sendStartedAt: null,
    }, {
      $set: { sendStartedAt: now, lastErrorCode: '' },
      $push: { attemptsHistory: { attempt: claim.warning.attempts, startedAt: now, outcome: 'UNKNOWN', errorCode: 'SMTP_IN_PROGRESS' } },
    }, { session });
    if (marked.matchedCount !== 1) return { cancelled: true };
    return { student, recipient: eligibility.email };
  }, deps.startSession);
}

async function finishAttempt(claim, deps, now, { status, code = '', nextAttemptAt = null, sent = false }) {
  const update = {
    $set: {
      status, lastErrorCode: code, nextAttemptAt,
      leaseToken: '', leaseUntil: null,
      ...(status === 'RETRYABLE' || status === 'PERMANENT_FAILURE' ? { sendStartedAt: null } : {}),
      ...(sent ? { sentAt: now } : {}),
    },
  };
  // Update only the open attempt; attempt number is stable across worker retries.
  update.$set['attemptsHistory.$[attempt].completedAt'] = now;
  update.$set['attemptsHistory.$[attempt].outcome'] = sent ? 'ACCEPTED' : status === 'UNKNOWN' ? 'UNKNOWN' : 'NOT_ACCEPTED';
  update.$set['attemptsHistory.$[attempt].errorCode'] = code;
  const result = await deps.WarningModel.updateOne({ _id: claim.warning._id, status: 'SENDING', leaseToken: claim.leaseToken }, update, {
    arrayFilters: [{ 'attempt.attempt': claim.warning.attempts }],
  });
  return result.matchedCount === 1;
}

export function createProbationWarningRunner(overrides = {}) {
  const deps = dependencies(overrides);
  return async function runProbationWarnings({ now = new Date(), limit = 100 } = {}) {
    const stats = { examined: 0, sent: 0, retryable: 0, permanent: 0, unknown: 0, cancelled: 0, expiredClaims: 0 };
    stats.expiredClaims = await settleExpiredClaims(deps.WarningModel, now);
    await deps.WarningModel.updateMany({ status: { $in: ['PENDING', 'RETRYABLE'] }, attempts: { $gte: MAX_ATTEMPTS }, ...isDue(now) }, {
      $set: { status: 'PERMANENT_FAILURE', nextAttemptAt: null, lastErrorCode: 'MAX_ATTEMPTS_REACHED' },
    });
    const due = await deps.WarningModel.find({ status: { $in: ['PENDING', 'RETRYABLE'] }, attempts: { $lt: MAX_ATTEMPTS }, ...isDue(now) })
      .sort({ createdAt: 1 }).limit(Math.min(500, Math.max(1, Number(limit) || 100))).lean();
    for (const warning of due) {
      stats.examined += 1;
      const claim = await claimWarning(deps.WarningModel, warning, now);
      if (!claim) continue;
      let prepared;
      try {
        prepared = await prepareSend(claim, deps, now);
        if (prepared.cancelled) { stats.cancelled += 1; continue; }
      } catch {
        // No SMTP call occurred. Release only this lease for a known-safe retry.
        await deps.WarningModel.updateOne({ _id: warning._id, status: 'SENDING', leaseToken: claim.leaseToken, sendStartedAt: null }, {
          $set: { status: 'RETRYABLE', nextAttemptAt: new Date(now.getTime() + BASE_RETRY_MS), lastErrorCode: 'PRE_SEND_VALIDATION_FAILED', leaseToken: '', leaseUntil: null },
          $push: { attemptsHistory: { attempt: claim.warning.attempts, startedAt: now, completedAt: now, outcome: 'NOT_ACCEPTED', errorCode: 'PRE_SEND_VALIDATION_FAILED' } },
        });
        stats.retryable += 1;
        continue;
      }
      try {
        await deps.sendEmail({ to: prepared.recipient, studentName: prepared.student.fullName });
      } catch (error) {
        const outcome = error?.outcome === 'NOT_ACCEPTED' ? 'NOT_ACCEPTED' : 'UNKNOWN';
        const canRetry = outcome === 'NOT_ACCEPTED' && RETRYABLE_CODES.has(String(error?.code || '').toUpperCase()) && claim.warning.attempts < MAX_ATTEMPTS;
        const status = outcome === 'UNKNOWN' ? 'UNKNOWN' : canRetry ? 'RETRYABLE' : 'PERMANENT_FAILURE';
        const nextAttemptAt = canRetry ? new Date(now.getTime() + Math.min(BASE_RETRY_MS * (2 ** Math.max(0, warning.attempts - 1)), MAX_RETRY_MS)) : null;
        await finishAttempt(claim, deps, now, { status, code: safeCode(error), nextAttemptAt });
        stats[status === 'UNKNOWN' ? 'unknown' : canRetry ? 'retryable' : 'permanent'] += 1;
        continue;
      }
      try {
        const persisted = await finishAttempt(claim, deps, now, { status: 'SENT', sent: true });
        if (!persisted) throw new Error('Accepted delivery state was not matched.');
        stats.sent += 1;
      } catch {
        // SMTP already accepted this message. An unpersisted result is ambiguous,
        // so retain a manual-review state and never automatically resend it.
        try {
          await deps.WarningModel.updateOne({ _id: warning._id, status: 'SENDING', leaseToken: claim.leaseToken }, {
            $set: {
              status: 'UNKNOWN', nextAttemptAt: null, lastErrorCode: 'ACCEPTANCE_STATE_UNCONFIRMED', leaseToken: '', leaseUntil: null,
              'attemptsHistory.$[attempt].completedAt': now,
              'attemptsHistory.$[attempt].outcome': 'UNKNOWN',
              'attemptsHistory.$[attempt].errorCode': 'ACCEPTANCE_STATE_UNCONFIRMED',
            },
          }, { arrayFilters: [{ 'attempt.attempt': claim.warning.attempts }] });
        } catch { /* The existing lease will expire to UNKNOWN; it is never retryable. */ }
        stats.unknown += 1;
      }
    }
    deps.logger.info?.(JSON.stringify({ event: 'FR118_WARNING_RUN', ...stats }));
    return stats;
  };
}

export const runProbationWarnings = createProbationWarningRunner();
