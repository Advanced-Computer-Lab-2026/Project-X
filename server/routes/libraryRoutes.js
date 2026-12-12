import express from 'express';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { ROLES } from '../constants/identity.js';
import * as library from '../controllers/libraryController.js';

const router = express.Router();

const studentOnly = [requireAuth, requireRoles(ROLES.NORMAL_STUDENT, ROLES.ADVISING_STUDENT)];
const adminOnly = [requireAuth, requireRoles(ROLES.ADMINISTRATOR)];
const studentOrAdmin = [requireAuth, requireRoles(ROLES.NORMAL_STUDENT, ROLES.ADVISING_STUDENT, ROLES.ADMINISTRATOR)];

// Catalogue (Administrators browse it read-only; students also get availability for themselves)
router.get('/filters', studentOrAdmin, library.getFilters);
router.get('/books', studentOrAdmin, library.getBooks);

// Students
router.get('/loans/me', studentOnly, library.getMyLoans);
router.post('/books/:bookId/borrow', studentOnly, library.borrow);
router.post('/books/:bookId/queue', studentOnly, library.joinQueue);
router.delete('/books/:bookId/queue', studentOnly, library.leaveQueue);
router.post('/waitlist/:entryId/claim', studentOnly, library.claim);
router.post('/loans/:loanId/return', studentOnly, library.requestReturn);
router.post('/loans/:loanId/extend', studentOnly, library.extend);

// Administrators
router.get('/admin/loans', adminOnly, library.adminGetLoans);
router.get('/admin/students/:studentId', adminOnly, library.adminLookupStudent);
router.post('/admin/loans/:loanId/confirm-return', adminOnly, library.adminConfirmReturn);
router.post('/admin/loans/:loanId/deny-return', adminOnly, library.adminDenyReturn);
router.post('/admin/books', adminOnly, library.adminCreateBook);
router.patch('/admin/books/:bookId', adminOnly, library.adminUpdateBook);
router.delete('/admin/books/:bookId', adminOnly, library.adminRemoveBook);
router.post('/admin/books/:bookId/circulation', adminOnly, library.adminSetCirculation);
router.post('/admin/books/:bookId/restore-copy', adminOnly, library.adminRestoreCopy);
router.post('/admin/loans/:loanId/cancel', adminOnly, library.adminCancelLoan);

export default router;
