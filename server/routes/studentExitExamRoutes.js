import express from 'express';
import mongoose from 'mongoose';
import ExitExamRequest from '../models/ExitExamRequest.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';

const router = express.Router();
const fields = '_id courseCode courseName academicYear status createdAt decidedAt responseNote';
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
const view = request => ({ _id: String(request._id), courseCode: request.courseCode, courseName: request.courseName,
  academicYear: request.academicYear, status: request.status, createdAt: request.createdAt || null,
  decidedAt: request.status === 'Pending' ? null : request.decidedAt || null,
  responseNote: request.status === 'Pending' ? '' : request.responseNote || '', readOnly: true });
router.use(requireAuth, requireRoles('ADVISING_STUDENT'));
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/', async (req, res, next) => {
  try {
    if (req.query.page !== undefined && (typeof req.query.page !== 'string' || !/^[1-9]\d{0,5}$/.test(req.query.page))) return fail(res, 400, 'INVALID_PAGE', 'Choose a valid page.', 'Use Previous and Next to browse your exit-exam requests.');
    // Scope belongs to the student, regardless of which Advisor submitted it.
    const filter = { student: req.auth.id }, pageSize = 20;
    const total = await ExitExamRequest.countDocuments(filter), pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Number(req.query.page || 1), pages);
    const requests = await ExitExamRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).select(fields).lean();
    res.json({ success: true, data: { requests: requests.map(view), total, pages, page, pageSize } });
  } catch (error) { next(error); }
});
router.get('/:requestId', async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.requestId)) return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid exit-exam request reference.', 'Choose a request from your exit-exam requests.');
    const request = await ExitExamRequest.findOne({ _id: req.params.requestId, student: req.auth.id }).select(fields).lean();
    if (!request) return fail(res, 404, 'REQUEST_NOT_FOUND', 'Exit-exam request not found.', 'Return to your exit-exam requests and choose an available request.');
    res.json({ success: true, data: { request: view(request) } });
  } catch (error) { next(error); }
});
router.use((_req, res) => fail(res, 405, 'EXIT_EXAM_READ_ONLY', 'This exit-exam view is read-only.', 'Contact your Advisor if you need help with a request.'));
router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  return fail(res, 500, 'STUDENT_EXIT_EXAM_READ_ERROR', 'Your exit-exam requests could not be loaded.', 'Try again. If the problem continues, contact your Advisor or Administrator.');
});
export default router;
