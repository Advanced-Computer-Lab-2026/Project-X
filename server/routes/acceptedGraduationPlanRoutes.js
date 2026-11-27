import express from 'express';
import mongoose from 'mongoose';
import GraduationPlan from '../models/GraduationPlan.js';
import Course from '../models/Course.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';

const router = express.Router();
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
router.use(requireAuth, requireRoles('ADVISING_STUDENT'));
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
// Neither a supplied student ID nor status may expand this student's scope.
const ownAccepted = req => ({ student: req.auth.id, status: 'Accepted' });
const acceptance = plan => (plan.decisions || []).filter(item => item.decision === 'Accepted' && item.submissionVersion === (plan.submissionVersion || 0)).at(-1);
const summary = plan => {
  const decision = acceptance(plan);
  return { _id: String(plan._id), academicYear: plan.academicYear, status: 'Accepted',
    submittedAt: plan.submittedAt || null, acceptedAt: decision?.decidedAt || null,
    acceptanceNote: decision?.note || '', readOnly: true };
};

router.get('/', async (req, res, next) => {
  try {
    if (req.query.page !== undefined && (typeof req.query.page !== 'string' || !/^[1-9]\d{0,5}$/.test(req.query.page))) return fail(res, 400, 'INVALID_PAGE', 'Choose a valid page.', 'Use Previous and Next to browse your accepted plans.');
    const filter = ownAccepted(req), pageSize = 20;
    const total = await GraduationPlan.countDocuments(filter), pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Number(req.query.page || 1), pages);
    const plans = await GraduationPlan.find(filter).sort({ 'decisions.decidedAt': -1, submittedAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize)
      .select('_id academicYear submittedAt submissionVersion decisions.decision decisions.submissionVersion decisions.decidedAt decisions.note').lean();
    res.json({ success: true, data: { plans: plans.map(summary), total, pages, page, pageSize } });
  } catch (error) { next(error); }
});
router.get('/:planId', async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.planId)) return fail(res, 400, 'INVALID_PLAN_ID', 'Invalid plan reference.', 'Choose a plan from your accepted graduation plans.');
    const plan = await GraduationPlan.findOne({ ...ownAccepted(req), _id: req.params.planId })
      .select('_id academicYear submittedAt submissionVersion assignments submissionValidation decisions').lean();
    if (!plan) return fail(res, 404, 'ACCEPTED_PLAN_NOT_FOUND', 'Accepted graduation plan not found.', 'Return to your accepted plans. A plan is available only after Coordinator acceptance.');
    const snapshot = acceptance(plan)?.validation || plan.submissionValidation || {};
    const normalize = value => String(value || '').replace(/\s+/g, '').toUpperCase();
    const codes = [...new Set([...(plan.assignments || []).map(item => item.courseCode), snapshot.exitExam?.courseCode].filter(Boolean))];
    const catalogue = await Course.find({ code: { $in: codes } }).select('code name').lean();
    const names = new Map(catalogue.map(course => [normalize(course.code), course.name]));
    res.json({ success: true, data: { plan: { ...summary(plan),
      assignments: (plan.assignments || []).map(item => ({ courseCode: item.courseCode, courseName: names.get(normalize(item.courseCode)) || null, term: item.term })),
      terms: (snapshot.terms || []).map(term => ({ term: term.term, year: term.year, totalHours: term.totalHours, limit: term.limit })),
      exitExam: snapshot.exitExam?.courseCode ? { courseCode: snapshot.exitExam.courseCode, courseName: names.get(normalize(snapshot.exitExam.courseCode)) || null } : null,
    } } });
  } catch (error) { next(error); }
});
router.use((_req, res) => fail(res, 405, 'ACCEPTED_PLAN_READ_ONLY', 'Accepted graduation plans are read-only.', 'Contact your Advisor if you need help with your accepted plan.'));
router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  return fail(res, 500, 'ACCEPTED_PLAN_READ_ERROR', 'Your accepted graduation plans could not be loaded.', 'Try again. If the problem continues, contact your Advisor or Administrator.');
});
export default router;
