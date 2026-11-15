import express from 'express';
import { ROLES } from '../constants/identity.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { getGlobalScheduleHistory, getStudentScheduleHistory } from '../controllers/advisingScheduleHistoryController.js';

const router = express.Router();
router.use(requireAuth, requireRoles(ROLES.COORDINATOR, ROLES.ADMINISTRATOR));
router.get('/', getGlobalScheduleHistory);
router.get('/students/:studentId', getStudentScheduleHistory);

export default router;
