import { Router } from 'express';
import { createAcademicTerm, getAcademicTerms, updateAcademicTerm } from '../controllers/academicTermController.js';

const router = Router();

router.route('/').get(getAcademicTerms).post(createAcademicTerm);
router.patch('/:id', updateAcademicTerm);

export default router;
