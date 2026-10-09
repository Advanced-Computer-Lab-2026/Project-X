import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { ResetRateLimit } from '../models/ResetRateLimit.js';
import { ACCOUNT_STATUS, STAFF_ROLES, STUDENT_ROLES } from '../constants/identity.js';
import { hashPassword } from '../utils/password.js';
import { getPasswordResetConfig } from '../config/passwordReset.js';
import { resetMailer } from '../services/resetMailer.js';

const MINUTE = 60000;
const ACK = 'If this is an eligible active GUC account, a reset code will be sent. Check your inbox and spam folder. If no code arrives, wait at least 60 seconds before trying again.';
const INVALID = 'The reset code is invalid, expired, already used, or has reached its attempt limit. Check the code or request a new one.';
function parseEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@(student\.guc\.edu\.eg|guc\.edu\.eg)$/.test(email) ? email : null;
}
function accountFor(email) {
  const student = email.endsWith('@student.guc.edu.eg');
  return { Model: student ? Student : User,
    filter: { email, accountStatus: ACCOUNT_STATUS.ACTIVE, role: { $in: student ? STUDENT_ROLES : STAFF_ROLES } } };
}
export function otpDigest(secret, email, challengeId, otp) {
  return createHmac('sha256', secret).update(JSON.stringify([email, challengeId, otp])).digest('hex');
}

// Fixed windows are identified explicitly; TTL cleanup timing cannot reset limits.
async function limited(scope, value, limit, windowMs, now, secret) {
  const window = Math.floor(now.getTime() / windowMs);
  const key = createHmac('sha256', secret).update(JSON.stringify([scope, value, window])).digest('hex');
  const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 1) * windowMs) } };
  let counter;
  try { counter = await ResetRateLimit.findOneAndUpdate({ _id: key }, update, { upsert: true, new: true }); }
  catch (error) {
    if (error.code !== 11000) throw error;
    counter = await ResetRateLimit.findOneAndUpdate({ _id: key }, { $inc: { count: 1 } }, { new: true });
  }
  return !counter || counter.count > limit;
}
function fail(res, status, message) { return res.status(status).json({ message }); }

export function createPasswordResetHandlers({ getConfig = getPasswordResetConfig, mailer = resetMailer,
  now = () => new Date(), makeOtp = () => String(randomInt(0, 1000000)).padStart(6, '0') } = {}) {
  async function request(req, res, next) {
    try {
      res.set('Cache-Control', 'no-store');
      const email = parseEmail(req.body?.email);
      if (!email) return fail(res, 400, 'Enter your GUC email ending in @guc.edu.eg or @student.guc.edu.eg.');
      const config = getConfig();
      const time = now();
      if (await limited('request-ip', req.ip, 20, 60 * MINUTE, time, config.secret) ||
          await limited('request-account', email, 5, 60 * MINUTE, time, config.secret)) {
        res.set('Retry-After', String(Math.ceil((60 * MINUTE - time.getTime() % (60 * MINUTE)) / 1000)));
        return fail(res, 429, 'Too many reset requests. Wait until the request limit resets, then try again.');
      }
      const { Model, filter } = accountFor(email);
      const otp = makeOtp();
      const challengeId = randomUUID();
      const account = await Model.findOneAndUpdate({ ...filter, $or: [
        { 'passwordReset.requestedAt': { $exists: false } },
        { 'passwordReset.requestedAt': { $lte: new Date(time.getTime() - MINUTE) } },
      ] }, { $set: { passwordReset: {
        challengeId, digest: otpDigest(config.secret, email, challengeId, otp),
        requestedAt: time, expiresAt: new Date(time.getTime() + 10 * MINUTE),
        attempts: 0, consumedAt: null, delivered: false,
      } } }, { new: true }).select('_id');
      if (account) {
        try {
          await mailer.send({ email, otp, config });
          await Model.updateOne({ _id: account._id, 'passwordReset.challengeId': challengeId },
            { $set: { 'passwordReset.delivered': true } });
        } catch {
          // Keep responses identical to avoid exposing account eligibility.
          // An undelivered challenge cannot be confirmed. No OTP or SMTP error is logged.
          console.error('Password reset delivery could not be confirmed. Check SMTP configuration and service availability.');
        }
      }
      return res.json({ message: ACK });
    } catch (error) {
      if (error.name === 'PasswordResetConfigurationError') return fail(res, 503, error.message);
      return next(error);
    }
  }

  async function confirm(req, res, next) {
    try {
      res.set('Cache-Control', 'no-store');
      const email = parseEmail(req.body?.email);
      const { otp, newPassword } = req.body || {};
      if (!email || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
        return fail(res, 400, 'Enter your GUC email and the six-digit code from your email.');
      }
      // bcrypt only uses the first 72 bytes. Do not silently truncate passwords.
      if (typeof newPassword !== 'string' || newPassword.length < 12 || Buffer.byteLength(newPassword, 'utf8') > 72) {
        return fail(res, 400, 'Use a password of at least 12 characters and at most 72 UTF-8 bytes. Spaces are preserved.');
      }
      const config = getConfig();
      const time = now();
      if (await limited('confirm-ip', req.ip, 100, 10 * MINUTE, time, config.secret)) {
        res.set('Retry-After', String(Math.ceil((10 * MINUTE - time.getTime() % (10 * MINUTE)) / 1000)));
        return fail(res, 429, 'Too many code checks. Wait until the verification limit resets, then try again.');
      }
      const { Model, filter } = accountFor(email);
      const activeChallenge = { ...filter, 'passwordReset.delivered': true,
        'passwordReset.consumedAt': null, 'passwordReset.expiresAt': { $gt: time } };
      // Reserve an attempt atomically, before comparing; concurrent requests cannot bypass five attempts.
      const account = await Model.findOneAndUpdate({ ...activeChallenge, 'passwordReset.attempts': { $lt: 5 } },
        { $inc: { 'passwordReset.attempts': 1 } }, { new: true }).select('+passwordReset authVersion');
      if (!account) return fail(res, 400, INVALID);
      const challenge = account.passwordReset;
      const digest = otpDigest(config.secret, email, challenge.challengeId, otp);
      const stored = Buffer.from(challenge.digest, 'hex');
      const candidate = Buffer.from(digest, 'hex');
      if (stored.length !== candidate.length || !timingSafeEqual(stored, candidate)) return fail(res, 400, INVALID);
      const passwordHash = await hashPassword(newPassword);
      const result = await Model.updateOne({ ...activeChallenge, _id: account._id,
        'passwordReset.challengeId': challenge.challengeId, 'passwordReset.digest': digest,
        'passwordReset.expiresAt': { $gt: now() },
      }, { $set: { passwordHash, 'passwordReset.consumedAt': now() }, $inc: { authVersion: 1 } });
      if (result.modifiedCount !== 1) return fail(res, 400, INVALID);
      return res.json({ message: 'Password reset complete. Log in with your new password.' });
    } catch (error) {
      if (error.name === 'PasswordResetConfigurationError') return fail(res, 503, error.message);
      return next(error);
    }
  }
  return { request, confirm };
}

const handlers = createPasswordResetHandlers();
export const requestPasswordReset = handlers.request;
export const confirmPasswordReset = handlers.confirm;
