import express from 'express';
import { createTemplate, updateTemplate, assignStudent, reassignStudent } from '../controllers/schedulingController.js';

const router = express.Router();

// FR28: Create standard schedule templates
router.post('/templates', createTemplate);

// FR29: Update standard schedule templates
router.put('/templates/:id', updateTemplate);

// FR30: Assign/Reassign normal students
router.post('/assign', assignStudent);
router.put('/assign', reassignStudent);

export default router;
