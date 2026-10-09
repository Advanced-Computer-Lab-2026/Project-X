import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';
import { RevokedToken } from '../models/RevokedToken.js';
import { getAuthConfig } from '../config/jwt.js';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { ACCOUNT_STATUS, STAFF_ROLES, STUDENT_ROLES } from '../constants/identity.js';

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const match = typeof header === 'string' && /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return res.status(401).json({ message: 'Send your login token using Authorization: Bearer <token>.' });

  let payload;
  try {
    const { secret } = getAuthConfig();
    payload = jwt.verify(match[1], secret, { algorithms: ['HS256'] });
  } catch (error) {
    if (error.name === 'JWTConfigurationError') return next(error);
    return res.status(401).json({ message: 'Invalid or expired token. Please log in again.' });
  }
  const isStudent = STUDENT_ROLES.includes(payload.role);
  if (typeof payload.id !== 'string' || !/^[a-f\d]{24}$/i.test(payload.id) ||
      !Number.isFinite(payload.exp) || !Number.isSafeInteger(payload.authVersion ?? 0) ||
      (payload.authVersion ?? 0) < 0 || (payload.jti !== undefined &&
        (typeof payload.jti !== 'string' || !payload.jti)) ||
      (!isStudent && !STAFF_ROLES.includes(payload.role))) {
    return res.status(401).json({ message: 'Invalid token identity. Please log in again.' });
  }

  try {
    const tokenId = payload.jti !== undefined ? `jti:${payload.jti}` :
      `sha256:${createHash('sha256').update(match[1]).digest('hex')}`;
    if (await RevokedToken.exists({ tokenId, expiresAt: { $gt: new Date() } })) {
      return res.status(401).json({ message: 'You have logged out. Please log in again.' });
    }
    const Model = isStudent ? Student : User;
    const account = await Model.findById(payload.id).select('fullName email role accountStatus authVersion advisingStatus');
    if (!account) return res.status(401).json({ message: 'Account no longer exists. Please contact an Administrator.' });
    if ((payload.authVersion ?? 0) !== (account.authVersion ?? 0)) {
      return res.status(401).json({ message: 'Your password has changed. Please log in again.' });
    }
    if (account.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
      return res.status(403).json({ message: 'Your account is not active. Contact an Administrator about account access.' });
    }
    const roles = isStudent ? STUDENT_ROLES : STAFF_ROLES;
    const domain = isStudent ? /^[^\s@]+@student\.guc\.edu\.eg$/ : /^[^\s@]+@guc\.edu\.eg$/;
    if (!roles.includes(account.role) || typeof account.email !== 'string' || !domain.test(account.email)) {
      return res.status(403).json({ message: 'Your account role and GUC email do not match. Contact an Administrator to correct your account.' });
    }
    // Current database values, rather than potentially outdated role/name claims.
    req.user = {
      id: account._id.toString(), fullName: account.fullName,
      email: account.email, role: account.role, accountStatus: account.accountStatus,
      advisingStatus: account.advisingStatus,
    };
    req.auth = {
      tokenId, expiresAt: new Date(payload.exp * 1000),
      id: req.user.id, role: req.user.role, advisingStatus: req.user.advisingStatus,
      identity: req.user, identityType: isStudent ? 'Student' : 'User',
    };
    return next();
  } catch (error) { return next(error); }
}

export const requireRoles = (...roles) => (req,res,next) => { if(!req.auth||!roles.includes(req.auth.role)) return res.status(403).json({success:false,error:{code:'FORBIDDEN',message:'You do not have permission to perform this action.',hint:'Sign in with an account that has the required role.'}}); return next(); };

export const requireAdvisingMembership = (req, res, next) => {
  // Older advisor documents have no membership field and remain active. New or
  // explicitly removed advisors must be active members to access advising work.
  if (req.auth?.role === 'ADVISOR' && req.auth.advisingStatus === 'REMOVED') {
    return res.status(403).json({
      success: false,
      error: {
        code: 'ADVISOR_MEMBERSHIP_REMOVED',
        message: 'Your advising-system membership is inactive.',
        hint: 'Ask the Coordinator to add you back to the advising system.',
      },
    });
  }
  return next();
};
