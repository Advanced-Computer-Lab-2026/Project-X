import { createHash, randomBytes } from 'node:crypto';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { ACCOUNT_STATUS } from '../constants/identity.js';

export const SESSION_COOKIE = 'projectx_session';
const SESSION_HOURS = 8;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export async function createLoginSession(identity, identityType, res) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000);
  await Session.create({ tokenHash: hashToken(token), identityId: identity._id, identityType, expiresAt });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_HOURS * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearLoginCookie(res) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
}

export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Sign in to continue.', hint: 'Use your GUC email and password.' } });
    const session = await Session.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }).lean();
    if (!session) {
      clearLoginCookie(res);
      return res.status(401).json({ success: false, error: { code: 'SESSION_EXPIRED', message: 'Your session has expired.', hint: 'Sign in again to continue.' } });
    }
    const Model = session.identityType === 'Student' ? Student : User;
    const identity = await Model.findById(session.identityId).lean();
    if (!identity || identity.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
      await Session.deleteOne({ _id: session._id });
      clearLoginCookie(res);
      return res.status(403).json({ success: false, error: { code: 'ACCOUNT_INACTIVE', message: 'This account is inactive.', hint: 'Contact the Coordinator or Administrator for help.' } });
    }
    req.auth = { identity, identityType: session.identityType, id: String(identity._id), role: identity.role };
    return next();
  } catch (error) {
    return next(error);
  }
}

export const requireRoles = (...roles) => (req, res, next) => {
  if (!req.auth || !roles.includes(req.auth.role)) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'You do not have permission to perform this action.', hint: 'Sign in with an account that has the required role.' } });
  }
  return next();
};

export const tokenHashForCookie = (token) => hashToken(token);