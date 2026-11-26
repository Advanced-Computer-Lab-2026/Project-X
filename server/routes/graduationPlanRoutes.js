import express from 'express';
import mongoose from 'mongoose';
import GraduationPlan from '../models/GraduationPlan.js';
import Student from '../models/Student.js';
import Course from '../models/Course.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import { loadExitExamEligibility } from '../services/exitExamEligibility.js';
import { approvedExitExamForPlan } from '../services/approvedExitExam.js';
import { loadGraduationAcademicHistory } from '../services/graduationAcademicHistory.js';
import { requireAuth, requireRoles, requireAdvisingMembership } from '../middleware/auth.js';
import { evaluateGraduationPlan, submitGraduationPlan } from '../services/graduationSubmission.js';
import submittedGraduationPlanRoutes from './submittedGraduationPlanRoutes.js';
import { publicDecision } from '../services/graduationPlanDecision.js';
import { loadGraduationFeasibility } from '../services/graduationFeasibility.js';
import acceptedGraduationPlanRoutes from './acceptedGraduationPlanRoutes.js';
import { submitExitExamRequest } from '../services/exitExamSubmission.js';

const router = express.Router();
router.use('/accepted', acceptedGraduationPlanRoutes);
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
// FR110's read-only staff views must be mounted before the Advisor-only draft routes.
router.use('/submitted', submittedGraduationPlanRoutes);
router.use(requireAuth, requireRoles('ADVISOR'), requireAdvisingMembership);
router.param('studentId', async (req, res, next, id) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(id)) return fail(res, 400, 'INVALID_STUDENT_ID', 'Invalid student reference.', 'Open the student from the advising list.');
    if (!await Student.exists({ _id: id, type: 'Advising' })) return fail(res, 404, 'STUDENT_NOT_FOUND', 'Advising student not found.', 'Return to the advising list and select an existing student.');
    next();
  } catch (error) { next(error); }
});
const ownDraft = req => ({ student: req.params.studentId, createdBy: req.auth.id, status: 'Draft' });
router.get('/:studentId/feasibility', async (req, res, next) => {
  try {
    const year = req.query.academicYear;
    if (typeof year !== 'string' || !/^\d{4}-\d{4}$/.test(year) || Number(year.slice(5)) !== Number(year.slice(0,4)) + 1) return fail(res, 400, 'INVALID_YEAR', 'Choose a valid planning academic year.', 'Select the starting year in Graduation drafts, then check feasibility.');
    let plan = null;
    if (req.query.planId !== undefined) {
      if (typeof req.query.planId !== 'string' || !mongoose.isObjectIdOrHexString(req.query.planId)) return fail(res, 400, 'INVALID_PLAN_ID', 'Invalid plan reference.', 'Open one of your own saved plans.');
      plan = await GraduationPlan.findOne({ _id: req.query.planId, student: req.params.studentId, createdBy: req.auth.id, academicYear: year }).lean();
      if (!plan) return fail(res, 404, 'PLAN_NOT_FOUND', 'Plan not found.', 'Open one of your own saved plans for this academic year.');
    }
    const feasibility = await loadGraduationFeasibility(req.params.studentId, year, { plan });
    if (!feasibility) return fail(res, 404, 'STUDENT_NOT_FOUND', 'Advising student not found.', 'Return to the advising list.');
    res.set('Cache-Control', 'no-store').json({ success: true, data: { feasibility } });
  } catch (error) { next(error); }
});
router.get('/:studentId/planning-context', async (req, res, next) => {
  try {
    const student = await Student.findById(req.params.studentId).lean();
    if (!student || student.type !== 'Advising') return fail(res, 404, 'STUDENT_NOT_FOUND', 'Advising student not found.', 'Return to the advising list.');
    await loadGraduationAcademicHistory(student);
    res.set('Cache-Control', 'no-store').json({ success: true, data: { courseRecord: student.courseRecord } });
  } catch (error) { next(error); }
});
router.get('/:studentId/exit-exams', async (req, res, next) => {
  try {
    const planId = req.query.planId;
    if (planId !== undefined && (typeof planId !== 'string' || !/^[a-f\d]{24}$/i.test(planId))) return fail(res, 400, 'INVALID_PLAN_ID', 'Invalid plan reference.', 'Open a saved graduation draft.');
    const plan = planId ? await GraduationPlan.findOne({ _id: planId, student: req.params.studentId, createdBy: req.auth.id }).lean() : null;
    if (planId && !plan) return fail(res, 404, 'PLAN_NOT_FOUND', 'Plan not found.', 'Open one of your own saved graduation drafts.');
    const eligibility = await loadExitExamEligibility(req.params.studentId, plan);
    if (!eligibility) return fail(res, 404, 'STUDENT_NOT_FOUND', 'Advising student not found.', 'Return to the advising list and select a student.');
    const request = await ExitExamRequest.findOne({ student: req.params.studentId, requestedBy: req.auth.id }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, data: { eligibility, request } });
  } catch (error) { next(error); }
});
router.post('/:studentId/exit-exams', async (req, res, next) => {
  try {
    const { courseCode, academicYear, reason, planId } = req.body || {};
    if (typeof courseCode !== 'string' || !courseCode.trim() || courseCode.length > 40 || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 2000 || typeof academicYear !== 'string' || !/^\d{4}-\d{4}$/.test(academicYear) || Number(academicYear.slice(5)) !== Number(academicYear.slice(0, 4)) + 1) {
      return fail(res, 400, 'INVALID_EXIT_EXAM_REQUEST', 'Check the exit-exam request details.', 'Select a valid planning year and course, and explain why the course cannot be scheduled (up to 2,000 characters).');
    }
    if (typeof planId !== 'string' || !/^[a-f\d]{24}$/i.test(planId)) return fail(res, 400, 'INVALID_PLAN_ID', 'Choose a saved graduation draft.', 'Save the other course placements, then reopen the exit-exam section.');
    const plan = await GraduationPlan.findOne({ _id: planId, student: req.params.studentId, createdBy: req.auth.id }).lean();
    if (!plan) return fail(res, 404, 'PLAN_NOT_FOUND', 'Plan not found.', 'Open one of your own saved graduation drafts.');
    if (plan.academicYear !== academicYear) return fail(res, 409, 'PLAN_CHANGED', 'The planning year has changed.', 'Reload the saved draft and check eligibility again.');
    if (await ExitExamRequest.exists({ student: req.params.studentId, status: { $in: ['Pending', 'Approved'] } })) return fail(res, 409, 'EXIT_EXAM_ALREADY_REQUESTED', 'This student already has an active exit-exam request.', 'Reload the request details or contact the Coordinator before requesting another exam.');
    // Re-read academic records at submission; never trust frontend eligibility or status.
    const eligibility = await loadExitExamEligibility(req.params.studentId, plan);
    if (!eligibility) return fail(res, 404, 'STUDENT_NOT_FOUND', 'Advising student not found.', 'Return to the advising list and select a student.');
    const normalize = value => value.replace(/\s+/g, '').toUpperCase();
    if (!eligibility.eligible || normalize(eligibility.course.courseCode) !== normalize(courseCode)) return fail(res, 422, 'EXIT_EXAM_NOT_ELIGIBLE', eligibility.message || 'The selected course is not eligible for an exit exam.', 'Reload the draft and resolve the eligibility checks before requesting an exam.');
    if (!await GraduationPlan.exists({ _id: plan._id, student: req.params.studentId, createdBy: req.auth.id, status: 'Draft', updatedAt: plan.updatedAt })) return fail(res, 409, 'PLAN_CHANGED', 'The draft changed while eligibility was checked.', 'Reload the draft and try again.');
    const created = await submitExitExamRequest({ studentId: req.params.studentId, requesterId: req.auth.id, requesterRole: req.auth.role,
      plan, academicYear, reason: reason.trim(), eligibility });
    if (created.changed) return fail(res, 409, 'PLAN_CHANGED', 'The draft changed while eligibility was checked.', 'Reload the draft and try again.');
    if (created.duplicate) return fail(res, 409, 'EXIT_EXAM_ALREADY_REQUESTED', 'This student already has an active exit-exam request.', 'Reload the request details or contact the Coordinator before requesting another exam.');
    const request = created.request;
    res.status(201).json({ success: true, data: { request } });
  } catch (error) {
    if (error.code === 11000) return fail(res, 409, 'EXIT_EXAM_ALREADY_REQUESTED', 'This student already has an active exit-exam request.', 'Reload the request details before trying again.');
    next(error);
  }
});
router.get('/:studentId/plans', async (req, res, next) => {
  try {
    const plans = await GraduationPlan.find({ student: req.params.studentId, createdBy: req.auth.id }).sort({ createdAt: -1 }).select('-assignments -submissionValidation').lean();
    // Show the owner why a plan returned to Draft without exposing audit snapshots.
    res.set('Cache-Control', 'no-store').json({ success: true, data: { plans: plans.map(({ decisions, ...plan }) => ({ ...plan, decision: publicDecision(decisions?.at(-1)) })) } });
  } catch (error) { next(error); }
});
router.get('/:studentId/plans/:planId', async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.planId)) return fail(res, 400, 'INVALID_PLAN_ID', 'Invalid plan reference.', 'Select a saved plan.');
    const plan = await GraduationPlan.findOne({ _id: req.params.planId, student: req.params.studentId, createdBy: req.auth.id }).lean();
    if (!plan) return fail(res, 404, 'PLAN_NOT_FOUND', 'Plan not found.', 'Select one of your own saved plans.');
    let exitExamApproval = plan.submissionValidation?.exitExam || null;
    if (plan.status === 'Draft') {
      const student = await Student.findById(req.params.studentId).lean();
      if (student) { await loadGraduationAcademicHistory(student); exitExamApproval = await approvedExitExamForPlan(plan, student.courseRecord.remaining); }
    }
    // Audit snapshots stay server-side. The owner needs the decision notes, not
    // nested historical academic evidence or internal acceptance validation.
    res.json({ success: true, data: { draft: { ...plan, decisions: (plan.decisions || []).map(publicDecision) }, exitExamApproval } });
  } catch (error) { next(error); }
});
router.post('/:studentId/plans/:planId/submit', async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.planId)) return fail(res, 400, 'INVALID_PLAN_ID', 'Invalid plan reference.', 'Select a saved plan.');
    const result = await submitGraduationPlan({ studentId: req.params.studentId, advisorId: req.auth.id, planId: req.params.planId });
    if (result.status) return res.status(result.status).json({ success: false, error: { code: result.code, message: result.message, hint: result.hint }, ...(result.validation ? { validation: result.validation } : {}) });
    res.json({ success: true, data: { draft: result.plan } });
  } catch (error) { next(error); }
});
router.get('/:studentId/drafts', async (req, res, next) => {
  try {
    const drafts = await GraduationPlan.find(ownDraft(req)).sort({ createdAt: -1 }).select('-assignments').lean();
    res.json({ success: true, data: { drafts } });
  } catch (error) { next(error); }
});
router.get('/:studentId/drafts/:draftId', async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.draftId)) return fail(res, 400, 'INVALID_DRAFT_ID', 'Invalid draft reference.', 'Select a draft from your saved drafts.');
    const draft = await GraduationPlan.findOne({ ...ownDraft(req), _id: req.params.draftId }).lean();
    if (!draft) return fail(res, 404, 'DRAFT_NOT_FOUND', 'Draft not found.', 'Select one of your own private drafts.');
    res.json({ success: true, data: { draft } });
  } catch (error) { next(error); }
});
const validateDraft = async (req, res, next) => {
  try {
    const { academicYear, assignments } = req.body || {};
    const validYear = typeof academicYear === 'string' && /^\d{4}-\d{4}$/.test(academicYear) && Number(academicYear.slice(5)) === Number(academicYear.slice(0, 4)) + 1;
    if (!validYear || !Array.isArray(assignments) || assignments.length > 250 || assignments.some(item => !item || typeof item.courseCode !== 'string' || !item.courseCode.trim() || item.courseCode.length > 40 || ![null, 'Winter', 'Spring', 'Summer'].includes(item.term))) {
      return fail(res, 400, 'INVALID_DRAFT', 'The draft contains invalid data.', 'Choose consecutive academic years and a valid term for each assigned course, or leave its term unassigned.');
    }
    const normalized = assignments.map(({ courseCode, term }) => ({ courseCode: courseCode.trim().toUpperCase(), term }));
    if (new Set(normalized.map(item => item.courseCode)).size !== normalized.length) return fail(res, 400, 'DUPLICATE_COURSE', 'A course appears more than once.', 'Keep only one entry for each course.');
    const codes = normalized.map(item => item.courseCode);
    const courses = await Course.find({ code: { $in: codes } }).select('code').lean();
    if (courses.length !== codes.length) return fail(res, 400, 'UNKNOWN_COURSE', 'A course is no longer in the catalogue.', 'Reload the student record and select existing courses.');
    req.draftInput = { academicYear, assignments: normalized };
    next();
  } catch (error) { next(error); }
};
router.post('/:studentId/drafts', validateDraft, async (req, res, next) => {
  try {
    const { academicYear, assignments: normalized } = req.draftInput;
    const draft = await GraduationPlan.create({ student: req.params.studentId, createdBy: req.auth.id, status: 'Draft', academicYear, assignments: normalized });
    res.status(201).json({ success: true, data: { draft } });
  } catch (error) { next(error); }
});
router.post('/:studentId/validate', validateDraft, async (req, res, next) => {
  try {
    const planId = req.body?.planId;
    if (planId !== undefined) {
      if (typeof planId !== 'string' || !/^[a-f\d]{24}$/i.test(planId)) return fail(res, 400, 'INVALID_PLAN_ID', 'Invalid plan reference.', 'Open a saved graduation draft.');
      if (!await GraduationPlan.exists({ _id: planId, student: req.params.studentId, createdBy: req.auth.id })) return fail(res, 404, 'PLAN_NOT_FOUND', 'Plan not found.', 'Open one of your own graduation plans.');
      req.draftInput.planId = planId;
    }
    const validation = await evaluateGraduationPlan(req.params.studentId, req.draftInput);
    res.json({ success: true, data: { validation } });
  } catch (error) { next(error); }
});
router.patch('/:studentId/drafts/:draftId', async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.draftId)) return fail(res, 400, 'INVALID_DRAFT_ID', 'Invalid draft reference.', 'Select a draft from your saved drafts.');
    // Do not expose whether a plan belongs to another Advisor or has been submitted.
    if (!await GraduationPlan.exists({ ...ownDraft(req), _id: req.params.draftId })) return fail(res, 404, 'DRAFT_NOT_FOUND', 'This draft is no longer available for editing.', 'Reload your drafts. Only your own unsubmitted drafts can be edited.');
    next();
  } catch (error) { next(error); }
}, validateDraft, async (req, res, next) => {
  try {
    // Ownership and status are checked again atomically in case submission happens during validation.
    const draft = await GraduationPlan.findOneAndUpdate({ ...ownDraft(req), _id: req.params.draftId }, { $set: req.draftInput }, { returnDocument: 'after', runValidators: true });
    if (!draft) return fail(res, 404, 'DRAFT_NOT_FOUND', 'This draft is no longer available for editing.', 'Reload your drafts. Only your own unsubmitted drafts can be edited.');
    res.json({ success: true, data: { draft } });
  } catch (error) { next(error); }
});
router.delete('/:studentId/drafts/:draftId', async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.draftId)) return fail(res, 400, 'INVALID_DRAFT_ID', 'Invalid draft reference.', 'Select a draft from your saved drafts.');
    const draft = await GraduationPlan.findOneAndDelete({ ...ownDraft(req), _id: req.params.draftId });
    if (!draft) return fail(res, 404, 'DRAFT_NOT_FOUND', 'This draft is no longer available for deletion.', 'Reload your drafts. Only your own unsubmitted drafts can be deleted.');
    res.status(204).end();
  } catch (error) { next(error); }
});
router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (req.path.endsWith('/feasibility')) return fail(res, 500, 'FEASIBILITY_READ_ERROR', 'Graduation feasibility could not be checked.', 'Try again. If the problem continues, ask the Administrator to check the academic data and database connection.');
  if (req.path.endsWith('/exit-exams')) return fail(res, 500, 'EXIT_EXAM_STORAGE_ERROR', 'The exit-exam request could not be loaded or saved.', 'Try again. If this continues, ask the Administrator to check the database connection.');
  if (req.method === 'POST' && /\/plans\/[^/]+\/submit$/.test(req.path)) return fail(res, 500, 'PLAN_SUBMISSION_STORAGE_ERROR', 'The graduation plan could not be submitted; no partial submission was saved.', 'Try again. If this continues, ask the Administrator to check the database connection.');
  return fail(res, 500, 'DRAFT_STORAGE_ERROR', 'The graduation draft operation could not be completed.', 'Try again. If this continues, contact the Administrator to check the database connection.');
});
export default router;
