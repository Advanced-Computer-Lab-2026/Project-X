import mongoose from 'mongoose';
import AcademicRecoveryPlan from '../models/AcademicRecoveryPlan.js';
import Student from '../models/Student.js';
import { createNotification } from '../services/notificationService.js';
import { loadRecoveryAnalysis, strategyFromAnalysis } from '../services/academicRecoveryPlanner.js';

const failure = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
const toDto = (plan) => ({
  id: String(plan._id), status: plan.status, strategy: plan.strategy, strategyLabel: plan.strategyLabel,
  assignments: plan.assignments, explanation: plan.explanation, limitations: plan.limitations,
  sourceSummary: plan.sourceSummary, feedback: plan.feedback, createdAt: plan.createdAt,
  updatedAt: plan.updatedAt, sharedAt: plan.sharedAt,
});

export async function getMyRecoveryAnalysis(req, res, next) {
  try {
    const analysis = await loadRecoveryAnalysis(req.auth.id);
    if (!analysis) return failure(res, 404, 'ADVISING_STUDENT_NOT_FOUND', 'Your active advising record could not be found.', 'Sign in with an active Advising Student account or ask an Administrator to review your account.');
    return res.json({ success: true, data: analysis });
  } catch (error) { return next(error); }
}

export async function listMyRecoveryPlans(req, res, next) {
  try {
    const plans = await AcademicRecoveryPlan.find({ student: req.auth.id }).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: plans.map(toDto) });
  } catch (error) { return next(error); }
}

export async function saveRecoveryPlan(req, res, next) {
  try {
    const strategyId = req.body?.strategy;
    if (!['fastest', 'balanced', 'lighter-load'].includes(strategyId)) {
      return failure(res, 400, 'INVALID_RECOVERY_STRATEGY', 'Choose one of the available recovery strategies.', 'Refresh the planner and select a strategy card before saving.');
    }
    const analysis = await loadRecoveryAnalysis(req.auth.id);
    if (!analysis) return failure(res, 404, 'ADVISING_STUDENT_NOT_FOUND', 'Your active advising record could not be found.', 'Sign in with an active Advising Student account or ask an Administrator to review your account.');
    const strategy = strategyFromAnalysis(analysis, strategyId);
    if (!strategy) return failure(res, 409, 'RECOVERY_PLAN_UNAVAILABLE', 'A complete pathway cannot be generated from the current academic data.', 'Resolve the planner data warnings, add upcoming terms and open course offerings, then generate the plan again.');
    if (strategy.status !== 'found') return failure(res, strategy.status === 'limit' ? 422 : 409,
      strategy.status === 'limit' ? 'RECOVERY_SEARCH_LIMIT' : 'RECOVERY_PATH_NOT_FOUND',
      strategy.status === 'limit' ? 'The planner reached its safe search limit without confirming a pathway.' : 'No complete pathway fits the available course offerings, prerequisites and credit-hour limits.',
      strategy.status === 'limit' ? 'Ask your Advisor to review the prerequisites or reduce the scope, then retry.' : 'Review the blocked-course list and future term offerings with your Advisor.');
    const student = await Student.findById(req.auth.id).select('gpa standing').lean();
    const hasGpa = student?.gpa !== null && student?.gpa !== undefined && student?.gpa !== '' && Number.isFinite(Number(student.gpa));
    const plan = await AcademicRecoveryPlan.create({
      student: req.auth.id,
      strategy: strategy.id,
      strategyLabel: strategy.label,
      assignments: [...strategy.assignments].sort((a, b) => a.termIndex - b.termIndex || a.courseCode.localeCompare(b.courseCode))
        .map(({ courseCode, courseName, creditHours, termId, termName }) => ({ courseCode, courseName, creditHours, termId, termName })),
      explanation: [strategy.description, `The planner selected ${strategy.termsUsed} configured term(s) and checked each listed prerequisite and credit-hour limit.`,
        ...strategy.assignments.map((item) => `${item.courseCode} is placed in ${item.termName} because an open offering with remaining capacity is configured for that term${item.prerequisites?.length ? `; its prerequisites are ${item.prerequisites.join(', ')} and are placed earlier or already passed` : '; it has no unmet prerequisite in the current record'}.`)],
      limitations: analysis.planningLimitations,
      sourceSummary: { currentGpa: hasGpa ? Number(student.gpa) : null,
        currentStanding: student?.standing || null, completedCourses: analysis.summary.completed, remainingCourses: analysis.summary.remaining },
    });
    return res.status(201).json({ success: true, data: toDto(plan.toObject()) });
  } catch (error) { return next(error); }
}

export async function getMyRecoveryPlan(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.planId)) return failure(res, 400, 'INVALID_RECOVERY_PLAN_ID', 'The recovery plan identifier is invalid.', 'Refresh your saved plans and choose a listed plan.');
    const plan = await AcademicRecoveryPlan.findOne({ _id: req.params.planId, student: req.auth.id }).lean();
    if (!plan) return failure(res, 404, 'RECOVERY_PLAN_NOT_FOUND', 'The saved recovery plan was not found.', 'Open one of your own saved plans and try again.');
    return res.json({ success: true, data: toDto(plan) });
  } catch (error) { return next(error); }
}

export async function shareRecoveryPlan(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.planId)) return failure(res, 400, 'INVALID_RECOVERY_PLAN_ID', 'The recovery plan identifier is invalid.', 'Refresh your saved plans and choose a listed plan.');
    const plan = await AcademicRecoveryPlan.findOne({ _id: req.params.planId, student: req.auth.id });
    if (!plan) return failure(res, 404, 'RECOVERY_PLAN_NOT_FOUND', 'The saved recovery plan was not found.', 'Open one of your own saved plans and try again.');
    const student = await Student.findOne({ _id: req.auth.id, type: 'Advising', active: true }).select('fullName studentId advisor').lean();
    if (!student?.advisor) return failure(res, 409, 'ADVISOR_REQUIRED', 'Your recovery plan cannot be shared until an Advisor is assigned.', 'Contact the Coordinator and ask them to assign an Advisor, then retry.');
    plan.advisorAtShare = student.advisor;
    plan.status = plan.feedback?.length ? 'Reviewed' : 'Shared';
    plan.sharedAt = plan.sharedAt || new Date();
    await plan.save();
    await createNotification({ recipientId: student.advisor, recipientModel: 'User', type: 'ACADEMIC_RECOVERY_PLAN_SHARED',
      title: 'Recovery plan shared for review',
      message: `${student.fullName} (${student.studentId}) shared a ${plan.strategyLabel.toLowerCase()} academic recovery plan for your review.`,
      relatedEntityId: plan._id, sourceEventId: plan._id });
    return res.json({ success: true, data: toDto(plan.toObject()) });
  } catch (error) { return next(error); }
}

async function canAdvisorAccess(plan, role, actorId) {
  if (role === 'COORDINATOR') return true;
  if (role !== 'ADVISOR') return false;
  const student = await Student.findOne({ _id: plan.student, advisor: actorId, type: 'Advising' }).select('_id').lean();
  return Boolean(student);
}

export async function listSharedRecoveryPlans(req, res, next) {
  try {
    const students = req.auth.role === 'COORDINATOR' ? null
      : await Student.find({ advisor: req.auth.id, type: 'Advising' }).select('_id').lean();
    const filter = { status: { $in: ['Shared', 'Reviewed'] } };
    if (students) filter.student = { $in: students.map((student) => student._id) };
    const plans = await AcademicRecoveryPlan.find(filter).populate('student', 'fullName studentId major semester email')
      .sort({ sharedAt: -1, createdAt: -1 }).lean();
    return res.json({ success: true, data: plans.map((plan) => ({ ...toDto(plan),
      student: plan.student ? { name: plan.student.fullName, studentId: plan.student.studentId, major: plan.student.major, semester: plan.student.semester } : null })) });
  } catch (error) { return next(error); }
}

export async function getSharedRecoveryPlan(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.planId)) return failure(res, 400, 'INVALID_RECOVERY_PLAN_ID', 'The recovery plan identifier is invalid.', 'Refresh the shared plans list and choose a listed plan.');
    const plan = await AcademicRecoveryPlan.findById(req.params.planId).populate('student', 'fullName studentId major semester email').lean();
    if (!plan || !['Shared', 'Reviewed'].includes(plan.status) || !await canAdvisorAccess(plan, req.auth.role, req.auth.id)) {
      return failure(res, 404, 'RECOVERY_PLAN_NOT_FOUND', 'The shared recovery plan was not found for your advising scope.', 'Open a plan shared by a student currently assigned to you, or ask the Coordinator for access.');
    }
    return res.json({ success: true, data: { ...toDto(plan), student: plan.student ? {
      name: plan.student.fullName, studentId: plan.student.studentId, major: plan.student.major, semester: plan.student.semester } : null } });
  } catch (error) { return next(error); }
}

export async function addRecoveryPlanFeedback(req, res, next) {
  try {
    const note = req.body?.note;
    if (typeof note !== 'string' || !note.trim() || note.trim().length > 2000) {
      return failure(res, 400, 'INVALID_RECOVERY_FEEDBACK', 'Advisor feedback must contain 1 to 2,000 characters.', 'Add a concise note explaining the recommended next step.');
    }
    if (!mongoose.isValidObjectId(req.params.planId)) return failure(res, 400, 'INVALID_RECOVERY_PLAN_ID', 'The recovery plan identifier is invalid.', 'Refresh the shared plans list and choose a listed plan.');
    const plan = await AcademicRecoveryPlan.findById(req.params.planId);
    if (!plan || !['Shared', 'Reviewed'].includes(plan.status) || !await canAdvisorAccess(plan, req.auth.role, req.auth.id)) {
      return failure(res, 404, 'RECOVERY_PLAN_NOT_FOUND', 'The shared recovery plan was not found for your advising scope.', 'Open a plan shared by a student currently assigned to you, or ask the Coordinator for access.');
    }
    plan.feedback.push({ advisor: req.auth.id, advisorName: req.auth.fullName, note: note.trim() });
    plan.status = 'Reviewed';
    await plan.save();
    await createNotification({ recipientId: plan.student, recipientModel: 'Student', type: 'ACADEMIC_RECOVERY_PLAN_FEEDBACK',
      title: 'Your recovery plan has advisor feedback', message: `Your Advisor added feedback to your ${plan.strategyLabel.toLowerCase()} recovery plan.`,
      relatedEntityId: plan._id });
    return res.json({ success: true, data: toDto(plan.toObject()) });
  } catch (error) { return next(error); }
}
