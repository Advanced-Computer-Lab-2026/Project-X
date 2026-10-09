import { Router } from 'express';
import { login, me, logout, profile } from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';
import { requestPasswordReset, verifyPasswordReset, confirmPasswordReset } from '../controllers/passwordResetController.js';

const router = Router();
router.post('/login', login);
router.post('/password-reset/request', requestPasswordReset);
router.post('/password-reset/verify', verifyPasswordReset);
router.post('/password-reset/confirm', confirmPasswordReset);
router.get('/me', requireAuth, me);
router.get('/profile', requireAuth, profile);
router.post('/logout', requireAuth, logout);

export default router;
