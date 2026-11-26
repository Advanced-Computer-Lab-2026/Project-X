import express from 'express';
import { ROLES } from '../constants/identity.js';
import { requireAuth, requireRoles, requireAdvisingMembership } from '../middleware/auth.js';
import { getMyExtraHoursFinancialHistory } from '../controllers/extraHoursFinancialHistoryController.js';
import {
  putSettlementChoice, getSettlement, postPayWithWallet, postPayWithGateway, postRetryGateway,
  getGatewayAttemptResult, postCancelGatewayAttempt, postConfirmDeferral, getSettlementReceipt,
  getMyHistory, getStaffRequestHistory, paymobCallback,
} from '../controllers/extraHoursSettlementController.js';

// Extra-hours settlement (Reqs 90-95). Mounted in server.js at /api/advising-students BEFORE advisingStudentRoutes,
// because that router applies a staff-only guard to every path it sees first. Only per-route middleware is used here
// (no router-wide use), so any request this router does not match falls through to the next router.
const router = express.Router();
const studentOnly = [requireAuth, requireRoles(ROLES.ADVISING_STUDENT)];
const staffOnly = [requireAuth, requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), requireAdvisingMembership];
const own = '/me/extra-hours-requests/:requestId';
// FR97: all payment attempts and deferred charges belonging to the signed-in student.
router.get('/me/extra-hours-financial-history', studentOnly, getMyExtraHoursFinancialHistory);

router.get(`${own}/settlement`, studentOnly, getSettlement);
router.put(`${own}/settlement-choice`, studentOnly, putSettlementChoice);
router.post(`${own}/pay/wallet`, studentOnly, postPayWithWallet);
router.post(`${own}/pay/gateway`, studentOnly, postPayWithGateway);
router.post(`${own}/pay/gateway/retry`, studentOnly, postRetryGateway);
router.get(`${own}/pay/gateway/:attemptId/result`, studentOnly, getGatewayAttemptResult);
router.post(`${own}/pay/gateway/:attemptId/cancel`, studentOnly, postCancelGatewayAttempt);
router.post(`${own}/defer/confirm`, studentOnly, postConfirmDeferral);
router.get(`${own}/receipt`, studentOnly, getSettlementReceipt);
router.get(`${own}/history`, studentOnly, getMyHistory);

router.get('/extra-hours-requests/:requestId/history', staffOnly, getStaffRequestHistory);

// Payment provider callback: no login (the HMAC signature is checked in the controller).
router.post('/extra-hours-requests/paymob/callback', paymobCallback);

export default router;
