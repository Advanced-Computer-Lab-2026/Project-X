import { Router } from 'express';
import { Student } from '../../models/Student.js';
import { ROLES } from '../../constants/identity.js';
import { requireAuth, requireRoles } from '../../middleware/auth.js';

const router = Router();
router.get('/me/advisor', requireAuth, requireRoles(ROLES.ADVISING_STUDENT), async (req, res, next) => {
  try {
    const student = await Student.findById(req.auth.id).populate('advisor', 'fullName email').lean();
    if (!student) return res.status(404).json({ success: false, error: { code: 'STUDENT_NOT_FOUND', message: 'Your student profile could not be found.', hint: 'Sign out and sign back in; contact support if it continues.' } });
    const advisor = student.advisor ? { fullName: student.advisor.fullName, email: student.advisor.email } : null;
    return res.json({ success: true, data: { advisor } });
  } catch (error) { return next(error); }
});

export default router;