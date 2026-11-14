import express from 'express';
import ExitExamRequest from '../models/ExitExamRequest.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { decideExitExam, reviewExitExam } from '../services/exitExamDecision.js';

const router = express.Router();
const validId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
router.use(requireAuth, requireRoles('COORDINATOR'));
// Review the request itself; private draft assignments are never returned here.
router.get('/', async (req, res, next) => {
  try {
    if (!validId(req.query.studentId)) return fail(res, 400, 'INVALID_STUDENT_ID', 'Select an advising student.', 'Open the student from the advising list.');
    const requests = await ExitExamRequest.find({ student: req.query.studentId }).select('-eligibilityEvidence -decisionValidation').populate('requestedBy', 'fullName email').populate('decidedBy', 'fullName').sort({ createdAt: -1 }).lean();
    res.json({ success: true, data: { requests } });
  } catch (error) { next(error); }
});
router.get('/:requestId', async (req, res, next) => {
  try {
    if (!validId(req.params.requestId)) return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid request reference.', 'Select an exit-exam request from the list.');
    const request = await ExitExamRequest.findById(req.params.requestId).select('-eligibilityEvidence -decisionValidation').populate('requestedBy', 'fullName email').populate('decidedBy', 'fullName').lean();
    if (!request) return fail(res, 404, 'REQUEST_NOT_FOUND', 'Exit-exam request not found.', 'Reload the student’s requests.');
    const eligibility = request.status === 'Pending' ? await reviewExitExam(request) : null;
    res.json({ success: true, data: { request, eligibility } });
  } catch (error) { next(error); }
});
router.post('/:requestId/decision', async (req, res, next) => {
  try {
    if (!validId(req.params.requestId)) return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid request reference.', 'Select an exit-exam request from the list.');
    const { decision, responseNote } = req.body || {};
    if (!['Approved', 'Rejected'].includes(decision) || typeof responseNote !== 'string' || !responseNote.trim() || responseNote.trim().length > 2000) return fail(res, 400, 'INVALID_DECISION', 'Choose a decision and enter a response note.', 'Explain the approval or rejection using up to 2,000 characters.');
    const result = await decideExitExam({ requestId: req.params.requestId, coordinatorId: req.auth.id, decision, responseNote: responseNote.trim() });
    if (result.status) return fail(res, result.status, result.code, result.message, result.hint);
    const request = result.request.toObject ? result.request.toObject() : { ...result.request };
    delete request.eligibilityEvidence;
    delete request.decisionValidation;
    res.json({ success: true, data: { request } });
  } catch (error) { next(error); }
});
router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  return fail(res, 500, 'EXIT_EXAM_REVIEW_ERROR', 'The exit-exam review could not be completed.', 'Reload the request and try again. If this continues, ask the Administrator to check the database connection.');
});
export default router;
