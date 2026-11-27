import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { listNotifications, getNotificationContext, markNotificationRead, markNotificationUnread, setNotificationStar } from '../controllers/notificationController.js';

const router = Router();
router.use(requireAuth);
router.get('/', listNotifications);
router.get('/:id/context', getNotificationContext);
router.patch('/:id/read', markNotificationRead);
router.patch('/:id/unread', markNotificationUnread);
router.patch('/:id/star', setNotificationStar);
export default router;
