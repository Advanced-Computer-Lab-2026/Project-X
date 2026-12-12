import { Router } from 'express';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { ROLES } from '../constants/identity.js';
import { convertGpa, gradingKey } from '../services/gpaConversion.js';

const router = Router();
router.use(requireAuth, requireRoles(...Object.values(ROLES)));
router.get('/key', (_req, res) => res.json({ success: true, data: gradingKey }));
router.post('/convert', (req, res, next) => {
  try {
    const result = convertGpa(req.body?.gpa);
    return res.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof RangeError) return res.status(400).json({ success: false, error: {
      code: 'INVALID_GPA', message: error.message,
      hint: 'Use a numeric GPA on the German scale (lower is better), then try again. Values are rounded to two decimal places.',
    } });
    return next(error);
  }
});
export default router;
