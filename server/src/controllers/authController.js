import jwt from 'jsonwebtoken';
import { getAuthConfig } from '../../config/jwt.js';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { comparePassword } from '../utils/password.js';
import { ACCOUNT_STATUS, STAFF_ROLES, STUDENT_ROLES } from '../constants/identity.js';

// POST /api/auth/login
export async function login(req, res, next) {
  try {
    const { value, error } = validateLoginInput(req.body);
    if (error) return res.status(400).json({ message: error });

    const isStudent = value.email.endsWith('@student.guc.edu.eg');
    const Model = isStudent ? Student : User;
    const account = await Model.findOne({ email: value.email }).select('+passwordHash');
    if (!account) {
      return res.status(401).json({ message: 'Invalid credentials. Check your email and password.' });
    }

    const ok = await comparePassword(value.password, account.passwordHash);
    if (!ok) return res.status(401).json({ message: 'Invalid credentials. Check your email and password.' });

    if (account.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
      return res.status(403).json({ message: 'Your account is not active. Contact an Administrator about account access.' });
    }
    const allowedRoles = isStudent ? STUDENT_ROLES : STAFF_ROLES;
    const expectedDomain = isStudent ? 'student.guc.edu.eg' : 'guc.edu.eg';
    const parts = typeof account.email === 'string' ? account.email.split('@') : [];
    if (!allowedRoles.includes(account.role) || parts.length !== 2 ||
        !/^[^\s@]+$/.test(parts[0]) || parts[1] !== expectedDomain || account.email !== value.email) {
      return res.status(403).json({ message: 'Your account role and GUC email do not match. Contact an Administrator to correct your account.' });
    }

    const token = signToken(account);
    return res.json({ token, user: publicUser(account) });
  } catch (error) {
    return next(error);
  }
}

function signToken(account) {
  const { secret, expiresIn } = getAuthConfig();
  const payload = { id: account._id.toString(), role: account.role };
  return jwt.sign(payload, secret, { expiresIn, algorithm: 'HS256' });
}

function publicUser(account) {
  return {
    id: account._id?.toString() || account.id,
    fullName: account.fullName,
    email: account.email,
    role: account.role,
  };
}

// GET /api/auth/me — requireAuth has already loaded the current account.
export function me(req, res) {
  return res.json({ user: publicUser(req.user) });
}

// Same validation -> lookup -> comparison structure as the reference, without a new validation package.
function validateLoginInput(body) {
  const { email, password } = body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    return { error: 'Enter your GUC email and password as text.' };
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@(student\.guc\.edu\.eg|guc\.edu\.eg)$/.test(normalizedEmail)) {
    return { error: 'Use your GUC email: @student.guc.edu.eg for students or @guc.edu.eg for staff.' };
  }
  return { value: { email: normalizedEmail, password } };
}
