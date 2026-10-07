import express from 'express';
import { createTemplate } from '../controllers/schedulingController.js';

const router = express.Router();

// FR28: Create standard schedule templates
router.post('/templates', createTemplate);

export default router;
