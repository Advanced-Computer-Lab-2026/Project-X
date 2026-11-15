import express from 'express';
import { ROLES } from '../constants/identity.js';
import { requireAuth, requireRoles, requireAdvisingMembership } from '../middleware/auth.js';
import {
    getSummary, createDraft, getDraft, putMandatory, getEligibleCourses,
    addCourse, removeCourse, saveDraft, getValidation,
    getBachelorProject, putBachelorProject, removeBachelorProject,
} from '../controllers/advisingScheduleController.js';

const router = express.Router();

// Same guard as the advising students routes. Administrators are read-only and may only open the summary (Req 59).
router.use(requireAuth, requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR, ROLES.ADMINISTRATOR), requireAdvisingMembership);
router.get('/:studentId/summary', getSummary);

const editors = requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR);
router.post('/:studentId/draft', editors, createDraft);
router.get('/:studentId/draft', editors, getDraft);
router.patch('/:studentId/draft', editors, saveDraft);
router.put('/:studentId/draft/mandatory', editors, putMandatory);
router.get('/:studentId/draft/validation', editors, getValidation);
router.get('/:studentId/eligible-courses', editors, getEligibleCourses);
router.post('/:studentId/draft/courses', editors, addCourse);
router.delete('/:studentId/draft/courses/:courseCode', editors, removeCourse);
// FR60: Bachelor Project (Winter or Spring) with up to 4 additional courses held as extra hours.
router.get('/:studentId/bachelor-project', editors, getBachelorProject);
router.put('/:studentId/bachelor-project', editors, putBachelorProject);
router.delete('/:studentId/bachelor-project', editors, removeBachelorProject);

export default router;
