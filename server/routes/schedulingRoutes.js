import express from 'express';
import { createTemplate, updateTemplate, assignStudent, reassignStudent, getStudentWeeklySchedule, getRegisteredCourses, getCourseDetails, getSwapDestinationGroups, getMyProcessedSchedule } from '../controllers/schedulingController.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { ROLES } from '../constants/identity.js';

const router = express.Router();

// Templates and assignments are managed by scheduling staff only.
const schedulingStaff = [ROLES.ADMINISTRATOR, ROLES.COORDINATOR];
const staffOnly = [requireAuth, requireRoles(...schedulingStaff)];
// A normal student may also read these, but only for their own student ID (enforced in the controller).
const staffOrNormalStudent = [requireAuth, requireRoles(...schedulingStaff, ROLES.NORMAL_STUDENT)];

// FR28: Create standard schedule templates
router.post('/templates', staffOnly, createTemplate);

// FR29: Update standard schedule templates
router.put('/templates/:id', staffOnly, updateTemplate);

// FR30: Assign/Reassign normal students
router.post('/assign', staffOnly, assignStudent);
router.put('/assign', staffOnly, reassignStudent);

// FR31: Weekly Schedule for a Normal Student
router.get('/student/:studentId/weekly-schedule', staffOrNormalStudent, getStudentWeeklySchedule);

// FR32: Registered Courses / Credit Hours
router.get('/student/:studentId/registered-courses', staffOrNormalStudent, getRegisteredCourses);

// FR33: Course Details
router.get('/student/:studentId/course/:courseCode', staffOrNormalStudent, getCourseDetails);

// FR34: Eligible Whole-Schedule Swap Destination Groups
router.get('/student/:studentId/swap-destinations', staffOrNormalStudent, getSwapDestinationGroups);

// FR49: Download/Print Processed Schedule (signed-in normal student only)
router.get('/my/processed-schedule', requireAuth, getMyProcessedSchedule);

export default router;
