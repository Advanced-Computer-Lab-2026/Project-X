import { Router } from 'express';
import { User } from '../../models/User.js';
import { Student } from '../../models/Student.js';
import { Session } from '../../models/Session.js';
import { ACCOUNT_STATUS } from '../../constants/identity.js';
import { comparePassword } from '../utils/password.js';
import { clearLoginCookie, createLoginSession, requireAuth, SESSION_COOKIE, tokenHashForCookie } from '../../middleware/auth.js';

const router = Router();
const publicIdentity = (identity, identityType) => ({
  id: String(identity._id),
  fullName: identity.fullName,
  email: identity.email,
  role: identity.role,
  accountStatus: identity.accountStatus,
  identityType,
  ...(identityType === 'Student' ? { studentId: identity.studentId, type: identity.type } : {}),
});

router.post('/login', async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password || !/^[^\s@]+@(?:student\.)?guc\.edu\.eg$/.test(email)) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_LOGIN_INPUT', message: 'Enter a valid GUC email and password.', hint: 'Students use @student.guc.edu.eg; staff use @guc.edu.eg.' } });
    }
    let identity = await User.findOne({ email }).select('+passwordHash');
    let identityType = 'User';
    if (!identity) {
      identity = await Student.findOne({ email }).select('+passwordHash');
      identityType = 'Student';
    }
    if (!identity || !(await comparePassword(password, identity.passwordHash))) {
      return res.status(401).json({ success: false, error: { code: 'INVALID_CREDENTIALS', message: 'The email or password is incorrect.', hint: 'Check both fields and try again.' } });
    }
    if (identity.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
      return res.status(403).json({ success: false, error: { code: 'ACCOUNT_INACTIVE', message: 'This account is inactive.', hint: 'Contact the Coordinator or Administrator for help.' } });
    }
    await createLoginSession(identity, identityType, res);
    return res.json({ success: true, data: { user: publicIdentity(identity, identityType) } });
  } catch (error) { return next(error); }
});

router.post('/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) await Session.deleteOne({ tokenHash: tokenHashForCookie(token) });
    clearLoginCookie(res);
    return res.json({ success: true, data: { message: 'You have signed out.' } });
  } catch (error) { return next(error); }
});

router.get('/me', requireAuth, (req, res) => res.json({ success: true, data: { user: publicIdentity(req.auth.identity, req.auth.identityType) } }));

export default router;