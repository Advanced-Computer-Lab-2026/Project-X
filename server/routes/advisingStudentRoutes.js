import express from 'express';
import { ROLES } from '../constants/identity.js';
import { requireAuth, requireRoles, requireAdvisingMembership } from '../middleware/auth.js';
import {
    getAdvisingStudents,
    getAdvisingStudentFilters,
    getAdvisingStudentById,
    getMandatoryCandidates,
    getTranscript,
    updatePreferences
} from '../controllers/advisingStudentController.js';
import { getMyWallet } from '../controllers/walletController.js';
import {
    createMySlotChangeRequest,
    getMySlotChangeRequests,
    getAdvisingSlotChangeRequests,
    getAdvisingSlotChangeRequestById,
    getSlotChangeAlternatives,
    decideSlotChangeRequest,
    withdrawMySlotChangeRequest,
} from '../controllers/advisingSlotChangeController.js';
import {
    createMandatoryRemovalRequest,
    getMandatoryRemovalContext,
    getAdvisingRequestsStaff,
    getAdvisingRequestByIdStaff,
    decideAdvisingRequestStaff,
} from '../controllers/advisingRequestController.js';
import {
    createExtraHoursRequest,
    getExtraHoursCourseOptions,
    getExtraHoursRequests,
    getExtraHoursRequestById,
    decideExtraHoursRequest,
    withdrawExtraHoursRequest,
    getMyExtraHoursRequests,
    getMyExtraHoursRequestById,
} from '../controllers/extraHoursController.js';
import {
    getAdvisingSchedule,
    getCourseSlotOptions,
    assignCourseSlots,
    removeCourseSlot,
    changeCourseSlot,
    markScheduleReady,
    processAdvisingSchedule,
    reopenAdvisingSchedule
} from '../controllers/advisingScheduleSlotController.js';
import {
    addRecoveryPlanFeedback,
    deletePrivateRecoveryPlan,
    getMyRecoveryAnalysis,
    getMyRecoveryPlan,
    getSharedRecoveryPlan,
    listMyRecoveryPlans,
    listSharedRecoveryPlans,
    saveRecoveryPlan,
    shareRecoveryPlan,
} from '../controllers/academicRecoveryPlannerController.js';

const router = express.Router();

// An advising student may only reach their own record (FR54-57), so the id always
// comes from the login token and never from the URL.
const selfOnly = [requireAuth, requireRoles(ROLES.ADVISING_STUDENT, ROLES.NORMAL_STUDENT)];
const advisingStudentOnly = [requireAuth, requireRoles(ROLES.ADVISING_STUDENT)];
const ownRecord = (handler) => (req, res) => {
    req.params.id = req.auth.id;
    return handler(req, res);
};
router.get('/me', selfOnly, ownRecord(getAdvisingStudentById));
router.get('/me/transcript', selfOnly, ownRecord(getTranscript));
router.get('/me/mandatory-candidates', advisingStudentOnly, ownRecord(getMandatoryCandidates));
router.get('/me/recovery-planner', advisingStudentOnly, ownRecord(getMyRecoveryAnalysis));
router.get('/me/recovery-plans', advisingStudentOnly, ownRecord(listMyRecoveryPlans));
router.post('/me/recovery-plans', advisingStudentOnly, ownRecord(saveRecoveryPlan));
router.get('/me/recovery-plans/:planId', advisingStudentOnly, ownRecord(getMyRecoveryPlan));
router.post('/me/recovery-plans/:planId/share', advisingStudentOnly, ownRecord(shareRecoveryPlan));
router.delete('/me/recovery-plans/:planId', advisingStudentOnly, ownRecord(deletePrivateRecoveryPlan));
router.put('/me/preferences', selfOnly, ownRecord(updatePreferences));
router.get('/me/wallet', selfOnly, getMyWallet);
router.get('/me/slot-change-requests', advisingStudentOnly, ownRecord(getMySlotChangeRequests));
router.post('/me/slot-change-requests', advisingStudentOnly, ownRecord(createMySlotChangeRequest));
router.post('/me/slot-change-requests/:requestId/withdraw', advisingStudentOnly, ownRecord(withdrawMySlotChangeRequest));
// Req 88: Advising student views Coordinator-approved extra-hours requests
router.get('/me/extra-hours-requests', advisingStudentOnly, getMyExtraHoursRequests);
router.get('/me/extra-hours-requests/:requestId', advisingStudentOnly, getMyExtraHoursRequestById);

router.use(requireAuth, requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR, ROLES.ADMINISTRATOR), requireAdvisingMembership);
// Req 83-87: Extra credit hours staff endpoints
router.post('/extra-hours-requests', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), createExtraHoursRequest);
router.get('/extra-hours-course-options/:studentId', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getExtraHoursCourseOptions);
router.get('/extra-hours-requests', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getExtraHoursRequests);
router.get('/extra-hours-requests/:requestId', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getExtraHoursRequestById);
router.post('/extra-hours-requests/:requestId/decision', requireRoles(ROLES.COORDINATOR), decideExtraHoursRequest);
router.post('/extra-hours-requests/:requestId/withdraw', requireRoles(ROLES.ADVISOR), withdrawExtraHoursRequest);

// Req 64-69: Mandatory-course removal workflow (Advisor submits; Coordinator reviews and decides)
router.post('/advising-requests', requireRoles(ROLES.ADVISOR), createMandatoryRemovalRequest);
router.get('/advising-requests/student/:studentId/context', requireRoles(ROLES.ADVISOR), getMandatoryRemovalContext);
router.get('/advising-requests', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getAdvisingRequestsStaff);
router.get('/advising-requests/:requestId', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getAdvisingRequestByIdStaff);
router.post('/advising-requests/:requestId/decision', requireRoles(ROLES.COORDINATOR), decideAdvisingRequestStaff);
router.get('/slot-change-requests', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getAdvisingSlotChangeRequests);
router.get('/slot-change-requests/:requestId', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getAdvisingSlotChangeRequestById);
router.get('/slot-change-requests/:requestId/alternatives', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getSlotChangeAlternatives);
router.post('/slot-change-requests/:requestId/decision', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), decideSlotChangeRequest);
router.get('/recovery-plans', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), listSharedRecoveryPlans);
router.get('/recovery-plans/:planId', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), getSharedRecoveryPlan);
router.post('/recovery-plans/:planId/feedback', requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR), addRecoveryPlanFeedback);
router.get('/', getAdvisingStudents);
router.get('/filters', getAdvisingStudentFilters);
router.get('/:id', getAdvisingStudentById);
router.get('/:id/mandatory-candidates', getMandatoryCandidates);
router.get('/:id/transcript', getTranscript);

// Draft schedule slots (FR75-78): Advisor and Coordinator only.
const scheduleStaff = requireRoles(ROLES.ADVISOR, ROLES.COORDINATOR);
router.get('/:id/schedule', scheduleStaff, getAdvisingSchedule);
router.get('/:id/schedule/courses/:courseCode/slots', scheduleStaff, getCourseSlotOptions);
router.post('/:id/schedule/courses/:courseCode/slots', scheduleStaff, assignCourseSlots);
router.put('/:id/schedule/courses/:courseCode/slots/:slotId', scheduleStaff, changeCourseSlot);
router.delete('/:id/schedule/courses/:courseCode/slots/:slotId', scheduleStaff, removeCourseSlot);

// Review, processing and reopening (FR80-82): Advisor and Coordinator only.
router.post('/:id/schedule/ready-for-review', scheduleStaff, markScheduleReady);
router.post('/:id/schedule/process', scheduleStaff, processAdvisingSchedule);
router.post('/:id/schedule/reopen', scheduleStaff, reopenAdvisingSchedule);

export default router;
