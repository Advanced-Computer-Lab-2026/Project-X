import express from 'express';
import { createTemplate, updateTemplate, assignStudent, reassignStudent, getStudentWeeklySchedule } from '../controllers/schedulingController.js';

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

export default router;
