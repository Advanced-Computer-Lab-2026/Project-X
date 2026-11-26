import express from 'express';
import { requireAuth, requireRoles, requireAdvisingMembership } from '../middleware/auth.js';
import { getStaffDashboard } from '../controllers/dashboardController.js';

const router = express.Router();
router.get('/staff', requireAuth, requireRoles('ADMINISTRATOR', 'COORDINATOR', 'ADVISOR'), requireAdvisingMembership, getStaffDashboard);
export default router;
