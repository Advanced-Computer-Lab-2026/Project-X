import express from 'express';
import mongoose from 'mongoose';
import GraduationPlan from '../models/GraduationPlan.js';
import Course from '../models/Course.js';
import User from '../models/User.js';
import Student from '../models/Student.js';
import { submittedPlanFilter, submittedStatuses } from '../services/submittedPlanFilters.js';
import { decideGraduationPlan, publicDecision } from '../services/graduationPlanDecision.js';
import { requireAuth, requireRoles, requireAdvisingMembership } from '../middleware/auth.js';

const router = express.Router();
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
router.use(requireAuth, requireRoles('ADVISOR', 'COORDINATOR'), requireAdvisingMembership);
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
// Apply visibility in the database query, including direct-ID reads. A URL or
// client filter must never expand an Advisor's scope or expose a private draft.
const visible = req => ({ status: { $in: submittedStatuses }, ...(req.auth.role === 'ADVISOR' ? { createdBy: req.auth.id } : {}) });
const person = (value, student = false) => value ? {
  _id: String(value._id || value), fullName: value.fullName || null,
  ...(student ? { studentId: value.studentId || null } : { email: value.email || null }),
} : null;
const summary = plan => ({ _id: String(plan._id), academicYear: plan.academicYear, status: plan.status,
  submittedAt: plan.submittedAt || null, submissionVersion: plan.submissionVersion || 0,
  student: person(plan.student, true), advisor: person(plan.createdBy), readOnly: true });
const populate = query => query.populate('student', 'studentId fullName').populate('createdBy', 'fullName email');

router.get('/', async (req, res, next) => {
  try {
    if (req.query.page !== undefined && (typeof req.query.page !== 'string' || !/^[1-9]\d{0,5}$/.test(req.query.page))) {
      return fail(res, 400, 'INVALID_PAGE', 'Choose a valid page.', 'Use the Previous and Next buttons to browse submitted plans.');
    }
    const parsed = submittedPlanFilter(req.query, req.auth.role, req.auth.id);
    if (parsed.error) return fail(res, parsed.status, parsed.error.code, parsed.error.message, parsed.error.hint);
    const { filter } = parsed;
    const search = req.query.q?.trim();
    if (search) {
      // Treat user input literally; never accept regex syntax or MongoDB operators.
      const literal = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const expression = new RegExp(literal, 'i');
      const [students, advisors] = await Promise.all([
        Student.find({ studentId: expression }).select('_id').lean(),
        User.find({ $or: [{ fullName: expression }, { email: expression }] }).select('_id').lean(),
      ]);
      // Keep visibility, student scope and FR111 filters as AND conditions.
      filter.$or = [{ student: { $in: students.map(student => student._id) } }, { createdBy: { $in: advisors.map(advisor => advisor._id) } }];
    }
    const total = await GraduationPlan.countDocuments(filter), pageSize = 20;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Number(req.query.page || 1), pages);
    const plans = await populate(GraduationPlan.find(filter).sort({ submittedAt: -1, _id: -1 })
      .skip((page - 1) * pageSize).limit(pageSize).select('_id student createdBy academicYear status submittedAt submissionVersion')).lean();
    res.json({ success: true, data: { plans: plans.map(summary), total, page, pages, pageSize } });
  } catch (error) { next(error); }
});
router.get('/filter-options', requireRoles('COORDINATOR'), async (req, res, next) => {
  try {
    const parsed = submittedPlanFilter({ ...(req.query.studentId !== undefined ? { studentId: req.query.studentId } : {}) }, req.auth.role, req.auth.id);
    if (parsed.error) return fail(res, parsed.status, parsed.error.code, parsed.error.message, parsed.error.hint);
    const ids = await GraduationPlan.distinct('createdBy', parsed.filter);
    // Do not filter current membership/account status: historical submitters remain relevant.
    const users = await User.find({ _id: { $in: ids } }).select('_id fullName email').sort({ fullName: 1, _id: 1 }).lean();
    const byId = new Map(users.map(user => [String(user._id), user]));
    const advisors = ids.map(id => person(byId.get(String(id)) || { _id: id })).sort((a, b) => (a.fullName || '').localeCompare(b.fullName || '') || a._id.localeCompare(b._id));
    res.json({ success: true, data: { statuses: submittedStatuses, advisors } });
  } catch (error) { next(error); }
});
router.post('/:planId/decision', requireRoles('COORDINATOR'), async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.planId)) return fail(res, 400, 'INVALID_PLAN_ID', 'Invalid plan reference.', 'Choose a submitted plan from the list.');
    const { decision, note, submissionVersion } = req.body || {};
    const result = await decideGraduationPlan({ planId: req.params.planId, coordinatorId: req.auth.id, decision, note, submissionVersion });
    if (result.status) return res.status(result.status).json({ success: false, error: { code: result.code, message: result.message, hint: result.hint }, ...(result.validation ? { validation: result.validation } : {}) });
    res.json({ success: true, data: result });
  } catch (error) { next(error); }
});
router.get('/:planId', async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.planId)) return fail(res, 400, 'INVALID_PLAN_ID', 'Invalid plan reference.', 'Choose a submitted plan from the list.');
    const plan = await populate(GraduationPlan.findOne({ ...visible(req), _id: req.params.planId })
      .select('_id student createdBy academicYear status submittedAt assignments submissionValidation submissionVersion decisions')).lean();
    // The same response for a missing, private, or unauthorized plan avoids revealing drafts.
    if (!plan) return fail(res, 404, 'PLAN_NOT_FOUND', 'Submitted plan not found.', 'Return to the list and choose a submitted plan you are allowed to view.');
    const snapshot = plan.submissionValidation || {};
    const codes = [...new Set([...(plan.assignments || []).map(item => item.courseCode), snapshot.exitExam?.courseCode].filter(Boolean))];
    const catalogue = await Course.find({ code: { $in: codes } }).select('code name').lean();
    const normalize = value => String(value || '').replace(/\s+/g, '').toUpperCase();
    const names = new Map(catalogue.map(course => [normalize(course.code), course.name]));
    const assignments = (plan.assignments || []).map(item => ({ courseCode: item.courseCode, courseName: names.get(normalize(item.courseCode)) || null, term: item.term }));
    res.json({ success: true, data: { plan: { ...summary(plan), assignments,
      decision: plan.status === 'Accepted' ? publicDecision(plan.decisions?.filter(item => item.decision === 'Accepted').at(-1)) : null,
      terms: (snapshot.terms || []).map(term => ({ term: term.term, year: term.year, totalHours: term.totalHours, limit: term.limit })),
      exitExam: snapshot.exitExam?.courseCode ? { courseCode: snapshot.exitExam.courseCode, courseName: names.get(normalize(snapshot.exitExam.courseCode)) || null } : null,
    } } });
  } catch (error) { next(error); }
});
router.use((_req, res) => fail(res, 405, 'READ_ONLY_VIEW', 'Submitted-plan viewing is read-only.', 'Use the Advisor draft workflow to create or edit a private draft.'));
router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  return fail(res, 500, 'SUBMITTED_PLAN_READ_ERROR', 'The submitted-plan request could not be completed.', 'Reload the plan before retrying a decision. If this continues, ask the Administrator to check the database connection.');
});
export default router;
