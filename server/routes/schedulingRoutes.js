import express from 'express';
import { createTemplate, updateTemplate, assignStudent, reassignStudent, getStudentWeeklySchedule, getRegisteredCourses, getCourseDetails, getSwapDestinationGroups } from '../controllers/schedulingController.js';

const router = express.Router();

// FR28: Create standard schedule templates
router.post('/templates', createTemplate);

// FR29: Update standard schedule templates
router.put('/templates/:id', updateTemplate);

// FR30: Assign/Reassign normal students
router.post('/assign', assignStudent);
router.put('/assign', reassignStudent);

// FR31: Weekly Schedule for a Normal Student
router.get('/student/:studentId/weekly-schedule', getStudentWeeklySchedule);

// FR32: Registered Courses / Credit Hours
router.get('/student/:studentId/registered-courses', getRegisteredCourses);

// FR33: Course Details
router.get('/student/:studentId/course/:courseCode', getCourseDetails);

// FR34: Eligible Whole-Schedule Swap Destination Groups
router.get('/student/:studentId/swap-destinations', getSwapDestinationGroups);

export default router;
