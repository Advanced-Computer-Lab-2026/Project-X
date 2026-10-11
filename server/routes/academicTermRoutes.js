import { Router } from 'express';
import { createAcademicTerm, getAcademicTerms, updateAcademicTerm } from '../controllers/academicTermController.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { ROLES } from '../constants/identity.js';

const router = Router();

router.use(requireAuth);
router.route('/').get(getAcademicTerms).post(requireRoles(ROLES.ADMINISTRATOR), createAcademicTerm);
router.patch('/:id', requireRoles(ROLES.ADMINISTRATOR), updateAcademicTerm);

export default router;
