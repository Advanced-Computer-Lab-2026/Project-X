import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { RevokedToken } from '../models/RevokedToken.js';
import { getAuthConfig } from '../config/jwt.js';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { comparePassword } from '../utils/password.js';
import { readProfileScheduleStatus, ProfileScheduleError } from '../services/profileScheduleStatus.js';
import { isStudentEmail, isLoginEmail, isAllowedIdentityEmail } from '../config/identityEmail.js';
import { ACCOUNT_STATUS, ROLES, STAFF_ROLES, STUDENT_ROLES } from '../constants/identity.js';

// POST /api/auth/login
export async function login(req, res, next) {
  try {
    const { value, error } = validateLoginInput(req.body);
    if (error) return res.status(400).json({ message: error });

    const studentDomain = isStudentEmail(value.email);
    const advisor = studentDomain
      ? await User.findOne({ email: value.email, role: ROLES.ADVISOR }).select('+passwordHash')
      : null;
    const isStudent = studentDomain && !advisor;
    const Model = isStudent ? Student : User;
    const account = advisor || await Model.findOne({ email: value.email }).select('+passwordHash');
    if (!account) {
      return res.status(401).json({ message: 'Invalid credentials. Check your email and password.' });
    }

    const ok = await comparePassword(value.password, account.passwordHash);
    if (!ok) return res.status(401).json({ message: 'Invalid credentials. Check your email and password.' });

    if (account.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
      return res.status(403).json({ message: 'Your account is not active. Contact an Administrator about account access.' });
    }
    const allowedRoles = isStudent ? STUDENT_ROLES : STAFF_ROLES;
    const emailMatchesRole = account.role === ROLES.ADVISOR
      ? isLoginEmail(account.email)
      : isAllowedIdentityEmail(account.email, isStudent, account.role);
    if (!allowedRoles.includes(account.role) || !emailMatchesRole || account.email !== value.email) {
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
  const payload = { id: account._id.toString(), role: account.role, authVersion: account.authVersion ?? 0 };
  return jwt.sign(payload, secret, { expiresIn, algorithm: 'HS256', jwtid: randomUUID() });
}

// Only the current token is revoked; other devices remain signed in.
export async function logout(req, res, next) {
  try {
    await RevokedToken.updateOne(
      { tokenId: req.auth.tokenId },
      { $setOnInsert: { expiresAt: req.auth.expiresAt } },
      { upsert: true },
    );
    return res.status(204).end();
  } catch (error) {
    // Two simultaneous logout requests may race to insert the same unique token.
    if (error.code === 11000) return res.status(204).end();
    return next(error);
  }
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

// GET /api/auth/profile — never accept a target account from the client.
export async function profile(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    if (!STUDENT_ROLES.includes(req.user.role)) {
      return res.json({ user: publicUser(req.user) });
    }
    const student = await Student.findById(req.user.id)
      .select('fullName email role studentId type major semester standing advisor workflowStatus accountStatus')
      .populate('advisor', 'fullName email -_id')
      .lean();
    if (!student) return res.status(401).json({ message: 'Account no longer exists. Contact an Administrator about account access.' });
    if (student.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
      return res.status(403).json({ message: 'Your account is not active. Contact an Administrator about account access.' });
    }
    const scheduleStatus = await readProfileScheduleStatus(student, req.query.academicTermId);
    return res.json({ user: {
      ...publicUser(student),
      studentId: student.studentId,
      type: student.type,
      major: student.major,
      semester: student.semester,
      standing: student.standing,
      advisor: student.advisor ? { fullName: student.advisor.fullName, email: student.advisor.email } : null,
      ...scheduleStatus,
    } });
  } catch (error) {
    if (error instanceof ProfileScheduleError) {
      return res.status(error.status).json({ message: error.message });
    }
    return next(error);
  }
}

// Same validation -> lookup -> comparison structure as the reference, without a new validation package.
function validateLoginInput(body) {
  const { email, password } = body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    return { error: 'Enter your GUC email and password as text.' };
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (!isLoginEmail(normalizedEmail)) {
    return { error: 'Use your GUC email: @student.guc.edu.eg for students or @guc.edu.eg for staff.' };
  }
  return { value: { email: normalizedEmail, password } };
}
