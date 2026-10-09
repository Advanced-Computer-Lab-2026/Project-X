import { Router } from 'express';
import { createCourse, deleteCourse, getCourse, getCourses, importCourses, updateCourse } from '../controllers/courseController.js';

const router = Router();

router.route('/').get(getCourses).post(createCourse);
router.post('/import', importCourses);
router.route('/:id').get(getCourse).patch(updateCourse).delete(deleteCourse);

export default router;
