import express from 'express';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as controller from '../controllers/calendarController.js';

const router = express.Router();

// Require student authentication (Normal Student or Advising Student)
const studentRoles = requireRoles('NORMAL_STUDENT', 'ADVISING_STUDENT');

router.use(requireAuth, studentRoles);

router.get('/status', controller.getCalendarStatus);
router.get('/auth-url', controller.getAuthUrl);
router.post('/connect', controller.connectCalendar);
router.post('/disconnect', controller.disconnectCalendar);
router.post('/sync', controller.syncProcessedSchedule);
router.get('/export-ics', controller.exportICalendar);

export default router;
