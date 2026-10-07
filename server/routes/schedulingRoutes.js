import express from 'express';
import { createTemplate, updateTemplate } from '../controllers/schedulingController.js';

const router = express.Router();

// FR28: Create standard schedule templates
router.post('/templates', createTemplate);

// FR29: Update standard schedule templates
router.put('/templates/:id', updateTemplate);

export default router;
