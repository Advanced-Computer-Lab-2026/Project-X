import express from 'express';
import {
    getAdvisingStudents,
    getAdvisingStudentFilters,
    getAdvisingStudentById,
    getMandatoryCandidates,
} from '../controllers/advisingStudentController.js';

const router = express.Router();

// TODO: add the Advisor/Coordinator role check here once login (FR1) exists.
router.get('/', getAdvisingStudents);
router.get('/filters', getAdvisingStudentFilters);
router.get('/:id', getAdvisingStudentById);
router.get('/:id/mandatory-candidates', getMandatoryCandidates);

export default router;
