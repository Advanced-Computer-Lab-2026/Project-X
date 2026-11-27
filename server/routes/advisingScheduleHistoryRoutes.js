import express from 'express';
import { ROLES } from '../constants/identity.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  exportGlobalScheduleHistory,
  exportStudentScheduleHistory,
  getGlobalScheduleHistory,
  getStudentScheduleHistory,
} from '../controllers/advisingScheduleHistoryController.js';

const router = express.Router();
router.use(requireAuth, requireRoles(ROLES.COORDINATOR, ROLES.ADMINISTRATOR));
router.get('/export', exportGlobalScheduleHistory);
router.get('/students/:studentId/export', exportStudentScheduleHistory);
router.get('/', getGlobalScheduleHistory);
router.get('/students/:studentId', getStudentScheduleHistory);

export default router;
