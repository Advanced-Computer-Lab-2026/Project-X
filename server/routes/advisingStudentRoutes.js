import express from 'express';
import { ROLES } from '../src/constants/identity.js';
import { requireAuth, requireRoles } from '../src/middleware/auth.js';
import {
    getAdvisingStudents,
    getAdvisingStudentFilters,
    getAdvisingStudentById,
    getMandatoryCandidates,
    getTranscript,
    updatePreferences
} from '../controllers/advisingStudentController.js';

const router = express.Router();

router.use(requireAuth, requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR, ROLES.ADMINISTRATOR));
router.get('/', getAdvisingStudents);
router.get('/filters', getAdvisingStudentFilters);
router.get('/:id', getAdvisingStudentById);
router.get('/:id/mandatory-candidates', getMandatoryCandidates);
router.get('/:id/transcript', getTranscript);
router.put('/:id/preferences', updatePreferences);

export default router;
