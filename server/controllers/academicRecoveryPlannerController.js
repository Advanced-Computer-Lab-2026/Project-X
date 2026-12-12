import mongoose from 'mongoose';
import AcademicRecoveryPlan from '../models/AcademicRecoveryPlan.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import { createNotification } from '../services/notificationService.js';
import { loadRecoveryAnalysis, strategyFromAnalysis } from '../services/academicRecoveryPlanner.js';

const failure = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
const toDto = (plan) => ({
  id: String(plan._id), status: plan.status, strategy: plan.strategy, strategyLabel: plan.strategyLabel,
  completeness: plan.completeness || 'Complete', assignments: plan.assignments, unresolvedCourses: plan.unresolvedCourses || [],
  explanation: plan.explanation, limitations: plan.limitations,
  sourceSummary: plan.sourceSummary,
  feedback: (plan.feedback || []).map((entry) => ({ id: String(entry._id), advisorName: entry.advisorName, note: entry.note, createdAt: entry.createdAt })),
  createdAt: plan.createdAt,
  updatedAt: plan.updatedAt, sharedAt: plan.sharedAt,
  sourceStatus: plan.sourceStatus || 'Not checked',
});
const sourceStatusFor = (plan, analysis) => !plan.sourceSummary?.sourceFingerprint ? 'Not verifiable'
  : plan.sourceSummary.sourceFingerprint === analysis?.sourceFingerprint ? 'Current' : 'Outdated';

export async function getMyRecoveryAnalysis(req, res, next) {
  try {
    const analysis = await loadRecoveryAnalysis(req.auth.id);
    if (!analysis) return failure(res, 404, 'ADVISING_STUDENT_NOT_FOUND', 'Your active advising record could not be found.', 'Sign in with an active Advising Student account or ask an Administrator to review your account.');
    return res.json({ success: true, data: analysis });
  } catch (error) { return next(error); }
}

export async function listMyRecoveryPlans(req, res, next) {
  try {
    const [plans, analysis] = await Promise.all([
      AcademicRecoveryPlan.find({ student: req.auth.id }).sort({ createdAt: -1 }).lean(),
      loadRecoveryAnalysis(req.auth.id),
    ]);
    return res.json({ success: true, data: plans.map((plan) => toDto({ ...plan, sourceStatus: sourceStatusFor(plan, analysis) })) });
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
    if (!['found', 'partial'].includes(strategy.status)) return failure(res, strategy.status === 'limit' ? 422 : 409,
      strategy.status === 'limit' ? 'RECOVERY_SEARCH_LIMIT' : 'RECOVERY_PATH_NOT_FOUND',
      strategy.status === 'limit' ? 'The planner reached its safe search limit without confirming a pathway.' : 'No complete pathway fits the available course offerings, prerequisites and credit-hour limits.',
      strategy.status === 'limit' ? 'Ask your Advisor to review the prerequisites or reduce the scope, then retry.' : 'Review the blocked-course list and future term offerings with your Advisor.');
    if (!strategy.assignments?.length) return failure(res, 409, 'RECOVERY_PARTIAL_PLAN_EMPTY', 'No courses could be placed safely.', 'Review the blockers and academic data before saving a recommendation.');
    const student = await Student.findById(req.auth.id).select('gpa standing').lean();
    const hasGpa = student?.gpa !== null && student?.gpa !== undefined && student?.gpa !== '' && Number.isFinite(Number(student.gpa));
    const plan = await AcademicRecoveryPlan.create({
      student: req.auth.id,
      strategy: strategy.id,
      strategyLabel: strategy.label,
      completeness: strategy.status === 'partial' ? 'Partial' : 'Complete',
      assignments: [...strategy.assignments].sort((a, b) => a.termIndex - b.termIndex || a.courseCode.localeCompare(b.courseCode))
        .map(({ courseCode, courseName, creditHours, termId, termName }) => ({ courseCode, courseName, creditHours, termId, termName })),
      unresolvedCourses: strategy.unresolvedCourses || [],
      explanation: [strategy.description, strategy.status === 'partial'
        ? `This is a partial plan: ${strategy.assignments.length} course(s) could be placed safely; ${strategy.unresolvedCourses?.length || 0} remain unresolved.`
        : `The planner selected ${strategy.termsUsed} configured term(s) and checked each listed prerequisite and credit-hour limit.`,
        ...strategy.assignments.map((item) => `${item.courseCode} is placed in ${item.termName} because an open offering with remaining capacity is configured for that term${item.prerequisites?.length ? `; its prerequisites are ${item.prerequisites.join(', ')} and are placed earlier or already passed` : '; it has no unmet prerequisite in the current record'}.`)],
      limitations: analysis.planningLimitations,
      sourceSummary: { currentGpa: hasGpa ? Number(student.gpa) : null,
        currentStanding: student?.standing || null, completedCourses: analysis.summary.completed,
        completedCreditHours: analysis.summary.completedCreditHours || 0, remainingCourses: analysis.summary.remaining,
        plannedCourses: strategy.assignments.length, unresolvedCourses: strategy.unresolvedCourses?.length || 0,
        sourceFingerprint: analysis.sourceFingerprint, sourceCapturedAt: new Date() },
    });
    return res.status(201).json({ success: true,
      data: toDto({ ...plan.toObject(), sourceStatus: sourceStatusFor(plan, analysis) }) });
  } catch (error) { return next(error); }
}

export async function getMyRecoveryPlan(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.planId)) return failure(res, 400, 'INVALID_RECOVERY_PLAN_ID', 'The recovery plan identifier is invalid.', 'Refresh your saved plans and choose a listed plan.');
    const [plan, analysis] = await Promise.all([
      AcademicRecoveryPlan.findOne({ _id: req.params.planId, student: req.auth.id }).lean(), loadRecoveryAnalysis(req.auth.id),
    ]);
    if (!plan) return failure(res, 404, 'RECOVERY_PLAN_NOT_FOUND', 'The saved recovery plan was not found.', 'Open one of your own saved plans and try again.');
    return res.json({ success: true, data: toDto({ ...plan, sourceStatus: sourceStatusFor(plan, analysis) }) });
  } catch (error) { return next(error); }
}

export async function deletePrivateRecoveryPlan(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.planId)) return failure(res, 400, 'INVALID_RECOVERY_PLAN_ID', 'The recovery plan identifier is invalid.', 'Refresh your saved plans and choose a listed plan.');
    const deleted = await AcademicRecoveryPlan.findOneAndDelete({ _id: req.params.planId, student: req.auth.id, status: 'Draft' }).lean();
    if (!deleted) return failure(res, 404, 'PRIVATE_RECOVERY_PLAN_NOT_FOUND', 'The private draft was not found or is already shared.', 'Only your own unshared recommendation can be deleted; shared plans stay available to the Advisor.');
    return res.json({ success: true, data: { id: String(deleted._id), deleted: true } });
  } catch (error) { return next(error); }
}

export async function shareRecoveryPlan(req, res, next) {
  let session;
  let sharedPlan = null;
  let sharedSourceStatus = null;
  let rejected = null;
  try {
    session = await mongoose.startSession();
    if (!mongoose.isValidObjectId(req.params.planId)) return failure(res, 400, 'INVALID_RECOVERY_PLAN_ID', 'The recovery plan identifier is invalid.', 'Refresh your saved plans and choose a listed plan.');
    await session.withTransaction(async () => {
      const currentAnalysis = await loadRecoveryAnalysis(req.auth.id, { session });
      if (!currentAnalysis) { rejected = { status: 404, code: 'ADVISING_STUDENT_NOT_FOUND', message: 'Your active advising record could not be found.', hint: 'Sign in with an active Advising Student account or ask an Administrator to review your account.' }; return; }
      const plan = await AcademicRecoveryPlan.findOne({ _id: req.params.planId, student: req.auth.id }).session(session);
      if (!plan) { rejected = { status: 404, code: 'RECOVERY_PLAN_NOT_FOUND', message: 'The saved recovery plan was not found.', hint: 'Open one of your own saved plans and try again.' }; return; }
      sharedSourceStatus = sourceStatusFor(plan, currentAnalysis);
      if (sharedSourceStatus !== 'Current') {
        rejected = { status: 409, code: 'RECOVERY_PLAN_OUTDATED', message: 'Academic data changed after this recommendation was saved.', hint: 'Refresh the planner and generate a current recommendation before sharing this one.' };
        return;
      }
      const student = await Student.findOne({ _id: req.auth.id, type: 'Advising', active: true })
        .select('fullName studentId advisor').session(session).lean();
      if (!student?.advisor) { rejected = { status: 409, code: 'ADVISOR_REQUIRED', message: 'Your recovery plan cannot be shared until an Advisor is assigned.', hint: 'Contact the Coordinator and ask them to assign an Advisor, then retry.' }; return; }
      const advisor = await User.findOne({ _id: student.advisor, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' })
        .select('_id').session(session).lean();
      if (!advisor) { rejected = { status: 409, code: 'ACTIVE_ADVISOR_REQUIRED', message: 'Your assigned Advisor is not currently active.', hint: 'Contact the Coordinator to confirm the Advisor assignment, then retry.' }; return; }
      plan.advisorAtShare = advisor._id;
      plan.status = plan.feedback?.length ? 'Reviewed' : 'Shared';
      plan.sharedAt = plan.sharedAt || new Date();
      await plan.save({ session });
      await createNotification({ recipientId: advisor._id, recipientModel: 'User', type: 'ACADEMIC_RECOVERY_PLAN_SHARED',
        title: 'Recovery plan shared for review',
        message: `${student.fullName} (${student.studentId}) shared a ${plan.strategyLabel.toLowerCase()} academic recovery plan for your review.`,
        relatedEntityId: plan._id, sourceEventId: plan._id }, { session });
      sharedPlan = plan;
    });
    if (rejected) return failure(res, rejected.status, rejected.code, rejected.message, rejected.hint);
    return res.json({ success: true, data: toDto({ ...sharedPlan.toObject(), sourceStatus: sharedSourceStatus }) });
  } catch (error) { return next(error); }
  finally { if (session) await session.endSession(); }
}

export async function canAdvisorAccess(plan, role, actorId, { session = null } = {}) {
  if (role === 'COORDINATOR') return true;
  if (role !== 'ADVISOR') return false;
  const studentQuery = Student.findOne({ _id: plan.student, advisor: actorId, type: 'Advising', active: true }).select('_id');
  if (session) studentQuery.session(session);
  const student = await studentQuery.lean();
  if (!student) return false;
  const advisorQuery = User.findOne({ _id: actorId, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' }).select('_id');
  if (session) advisorQuery.session(session);
  return Boolean(await advisorQuery.lean());
}

export async function listSharedRecoveryPlans(req, res, next) {
  try {
    let students = null;
    if (req.auth.role === 'ADVISOR') {
      const advisor = await User.findOne({ _id: req.auth.id, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' }).select('_id').lean();
      if (!advisor) return res.json({ success: true, data: [] });
      students = await Student.find({ advisor: req.auth.id, type: 'Advising', active: true }).select('_id').lean();
    }
    const filter = { status: { $in: ['Shared', 'Reviewed'] } };
    if (students !== null) filter.student = { $in: students.map((student) => student._id) };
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
    const analysis = await loadRecoveryAnalysis(plan.student?._id || plan.student);
    const sourceStatus = sourceStatusFor(plan, analysis);
    return res.json({ success: true, data: { ...toDto({ ...plan, sourceStatus }), student: plan.student ? {
      name: plan.student.fullName, studentId: plan.student.studentId, major: plan.student.major, semester: plan.student.semester } : null } });
  } catch (error) { return next(error); }
}

export async function addRecoveryPlanFeedback(req, res, next) {
  const session = await mongoose.startSession();
  let updatedPlan = null;
  let rejected = null;
  try {
    const note = req.body?.note;
    if (typeof note !== 'string' || !note.trim() || note.trim().length > 2000) {
      return failure(res, 400, 'INVALID_RECOVERY_FEEDBACK', 'Advisor feedback must contain 1 to 2,000 characters.', 'Add a concise note explaining the recommended next step.');
    }
    if (!mongoose.isValidObjectId(req.params.planId)) return failure(res, 400, 'INVALID_RECOVERY_PLAN_ID', 'The recovery plan identifier is invalid.', 'Refresh the shared plans list and choose a listed plan.');
    const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      return failure(res, 400, 'INVALID_RECOVERY_FEEDBACK_REQUEST_ID', 'A valid feedback request identifier is required.', 'Retry the action from the Recovery Planner so it can safely identify this submission.');
    }
    await session.withTransaction(async () => {
      const plan = await AcademicRecoveryPlan.findById(req.params.planId).session(session);
      if (!plan || !['Shared', 'Reviewed'].includes(plan.status) || !await canAdvisorAccess(plan, req.auth.role, req.auth.id, { session })) {
        rejected = { status: 404, code: 'RECOVERY_PLAN_NOT_FOUND', message: 'The shared recovery plan was not found for your advising scope.', hint: 'Open a plan shared by a student currently assigned to you, or ask the Coordinator for access.' };
        return;
      }
      const previous = plan.feedback.find((entry) => entry.idempotencyKey === idempotencyKey);
      if (!previous) {
        // requireAuth loads the verified account onto req.user; req.auth only carries identity IDs/claims.
        plan.feedback.push({ advisor: req.auth.id, advisorName: req.user.fullName, note: note.trim(), idempotencyKey });
        plan.status = 'Reviewed';
        await plan.save({ session });
        const event = plan.feedback.at(-1);
        await createNotification({ recipientId: plan.student, recipientModel: 'Student', type: 'ACADEMIC_RECOVERY_PLAN_FEEDBACK',
          title: 'Your recovery plan has advisor feedback', message: `Your Advisor added feedback to your ${plan.strategyLabel.toLowerCase()} recovery plan.`,
          relatedEntityId: plan._id, sourceEventId: event._id }, { session });
      }
      updatedPlan = plan;
    });
    if (rejected) return failure(res, rejected.status, rejected.code, rejected.message, rejected.hint);
    return res.json({ success: true, data: toDto(updatedPlan.toObject()) });
  } catch (error) { return next(error); }
  finally { await session.endSession(); }
}
