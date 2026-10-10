import { Router } from 'express';
import { createCourse, deleteCourse, getCourse, getCourses, importCourses, updateCourse } from '../controllers/courseController.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { ROLES } from '../constants/identity.js';

const router = Router();

router.use(requireAuth);
router.route('/').get(getCourses).post(requireRoles(ROLES.ADMINISTRATOR), createCourse);
router.post('/import', requireRoles(ROLES.ADMINISTRATOR), importCourses);
router.route('/:id').get(getCourse).patch(requireRoles(ROLES.ADMINISTRATOR), updateCourse).delete(requireRoles(ROLES.ADMINISTRATOR), deleteCourse);

export default router;
