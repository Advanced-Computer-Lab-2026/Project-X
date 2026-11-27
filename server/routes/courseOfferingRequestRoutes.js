import { Router } from 'express';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { ROLES } from '../constants/identity.js';
import { createCourseOfferingRequest, getCourseOfferingRequestForAdministrator, getMyCourseOfferingRequests } from '../controllers/courseOfferingRequestController.js';

const router = Router();
router.use(requireAuth);
router.get('/mine', requireRoles(ROLES.COORDINATOR), getMyCourseOfferingRequests);
router.post('/', requireRoles(ROLES.COORDINATOR), createCourseOfferingRequest);
router.get('/:id', requireRoles(ROLES.ADMINISTRATOR), getCourseOfferingRequestForAdministrator);

export default router;

