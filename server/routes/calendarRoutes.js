import express from 'express';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as controller from '../controllers/calendarController.js';

const router = express.Router();

// Require student authentication (Normal Student or Advising Student)
const studentRoles = requireRoles('NORMAL_STUDENT', 'ADVISING_STUDENT');

router.get('/callback', controller.completeGoogleAuthorization);
router.use(requireAuth, studentRoles);
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/status', controller.getCalendarStatus);
router.get('/auth-url', controller.getAuthUrl);
router.post('/connect', controller.connectCalendar);
router.post('/disconnect', controller.disconnectCalendar);
router.post('/sync', controller.syncProcessedSchedule);
router.get('/export-ics', controller.exportICalendar);

router.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const known = error.calendarError;
  const duplicate = error.code === 11000;
  return res.status(known ? error.status : duplicate ? 409 : 500).json({ success: false, error: {
    code: known ? error.code : duplicate ? 'CALENDAR_BUSY' : 'CALENDAR_REQUEST_FAILED',
    message: known ? error.message : duplicate ? 'Another calendar action is in progress.' : 'The calendar request could not be completed.',
    hint: known ? error.hint : 'Wait a moment and retry. If this continues, contact the Administrator.',
  } });
});

export default router;
