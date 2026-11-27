import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { listNotifications, markNotificationRead, markNotificationUnread, setNotificationStar } from '../controllers/notificationController.js';

const router = Router();
router.use(requireAuth);
router.get('/', listNotifications);
router.patch('/:id/read', markNotificationRead);
router.patch('/:id/unread', markNotificationUnread);
router.patch('/:id/star', setNotificationStar);
export default router;
