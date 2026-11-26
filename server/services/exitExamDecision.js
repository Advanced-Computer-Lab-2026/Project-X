import ExitExamRequest from '../models/ExitExamRequest.js';
import GraduationPlan from '../models/GraduationPlan.js';
import { loadExitExamEligibility } from './exitExamEligibility.js';
import { normalizeCode } from './advisingAllowance.js';
import { notifyStudentWorkflowTransition } from './studentWorkflowNotifications.js';
import mongoose from 'mongoose';

async function withDecisionTransaction(work) {
  const session = await mongoose.startSession();
  try { return await session.withTransaction(() => work(session)); }
  finally { await session.endSession(); }
}

const conflict = (code, message, hint) => Object.assign(new Error(message), { decisionConflict: true, code, hint });
const sameDecision = (request, coordinatorId, decision, note) => request?.status === decision
  && String(request.decidedBy) === String(coordinatorId) && request.responseNote === note;

export async function reviewExitExam(request, { plans = GraduationPlan, evaluate = loadExitExamEligibility } = {}) {
  if (!request.graduationPlan) return { eligible: false, status: 'LEGACY_REQUEST', message: 'This older request has no linked graduation draft. Reject it and ask the Advisor to submit a new request with checked placements.' };
  const plan = await plans.findOne({ _id: request.graduationPlan, student: request.student?._id || request.student, createdBy: request.requestedBy?._id || request.requestedBy }).lean();
  if (!plan || plan.academicYear !== request.academicYear) return { eligible: false, status: 'PLAN_CHANGED', message: 'The linked draft is missing or its planning year has changed. Ask the Advisor to submit an updated request.' };
  if (plan.status !== 'Draft') return { eligible: false, status: 'PLAN_NOT_DRAFT', message: 'The linked plan is no longer a draft. Reload the request and ask the Advisor to review the plan.' };
  const eligibility = await evaluate(request.student?._id || request.student, plan);
  if (!eligibility?.eligible || normalizeCode(eligibility.course?.courseCode) !== normalizeCode(request.courseCode)) return { eligible: false, status: eligibility?.status || 'NOT_ELIGIBLE', message: eligibility?.message || 'The course no longer meets the exit-exam conditions.' };
  return { eligible: true, status: 'ELIGIBLE', message: 'No valid course placement exists in the linked saved draft.', planUpdatedAt: plan.updatedAt, planId: plan._id };
}

export async function decideExitExam({ requestId, coordinatorId, decision, responseNote }, {
  requests = ExitExamRequest, plans = GraduationPlan, evaluate = loadExitExamEligibility,
  transact = withDecisionTransaction, notify = notifyStudentWorkflowTransition,
} = {}) {
  if (!['Approved', 'Rejected'].includes(decision) || typeof responseNote !== 'string' || !responseNote.trim() || responseNote.trim().length > 2000) {
    return { status: 400, code: 'INVALID_DECISION', message: 'Choose a decision and enter a response note.', hint: 'Explain the approval or rejection using up to 2,000 characters.' };
  }
  responseNote = responseNote.trim();
  const request = await requests.findById(requestId).lean();
  if (!request) return { status: 404, code: 'REQUEST_NOT_FOUND', message: 'Exit-exam request not found.', hint: 'Reload the student’s requests.' };
  if (request.status !== 'Pending') {
    if (sameDecision(request, coordinatorId, decision, responseNote)) return { request };
    return { status: 409, code: 'REQUEST_ALREADY_DECIDED', message: 'This request already has a decision.', hint: 'Reload its details to see the recorded response.' };
  }
  let validation = null;
  if (decision === 'Approved') {
    validation = await reviewExitExam(request, { plans, evaluate });
    if (!validation.eligible) return { status: 422, code: 'EXIT_EXAM_NOT_ELIGIBLE', message: validation.message, hint: 'Reject this request with a response note, or ask the Advisor to correct the linked draft before review.' };
  }
  const persist = session => requests.findOneAndUpdate({ _id: requestId, status: 'Pending', updatedAt: request.updatedAt }, { $set: {
    status: decision, responseNote, decidedBy: coordinatorId, decidedAt: new Date(),
    decisionValidation: validation ? { status: 'ELIGIBLE', checkedAt: new Date(), planUpdatedAt: validation.planUpdatedAt, courseCode: request.courseCode } : null,
  } }, { returnDocument: 'after', runValidators: true, session });
  try {
    const updated = await transact(async session => {
      if (decision === 'Approved') {
        // Write-lock the exact checked draft and persist the decision in the SAME
        // transaction. A read-only exists() check leaves a gap for concurrent edits.
        // This increments only Mongoose's revision, not assignments or updatedAt.
        const locked = await plans.updateOne({ _id: validation.planId, student: request.student,
          createdBy: request.requestedBy, academicYear: request.academicYear,
          status: 'Draft', updatedAt: validation.planUpdatedAt }, { $inc: { __v: 1 } }, { session, timestamps: false });
        if (locked.matchedCount !== 1) throw conflict('PLAN_CHANGED', 'The linked draft changed during review.', 'Reload the request and check eligibility again.');
      }
      const saved = await persist(session);
      if (!saved) throw conflict('REQUEST_CHANGED', 'Another decision was recorded while you were reviewing.', 'Reload the request to see the current decision.');

      const action = decision.toUpperCase();
      await notify({
        studentId: saved.student || request.student,
        studentType: 'Advising',
        actorId: coordinatorId,
        actorRole: 'COORDINATOR',
        eventAction: `EXIT_EXAM_${action}`,
        eventKey: `exit-exam:${requestId}:decision:${action}`,
        notificationType: `EXIT_EXAM_${action}`,
        title: decision === 'Approved' ? 'Exit-exam request approved' : 'Exit-exam request rejected',
        message: decision === 'Approved'
          ? 'Your exit-exam request was approved by the Coordinator.'
          : 'Your exit-exam request was rejected by the Coordinator. Review your Advisor’s guidance for next steps.',
        relatedEntityId: saved._id || requestId,
        details: { requestId: String(requestId), decision },
        session,
      });
      return saved;
    });
    return { request: updated };
  } catch (error) {
    if (error.decisionConflict) {
      // The transaction has aborted before this read. Identical racing retries
      // receive the existing result; a different Coordinator cannot overwrite it.
      const latest = await requests.findById(requestId).lean();
      if (sameDecision(latest, coordinatorId, decision, responseNote)) return { request: latest };
      return { status: 409, code: error.code, message: error.message, hint: error.hint };
    }
    if (error.code === 20 || error.message?.includes('Transaction numbers are only allowed')) {
      return { status: 503, code: 'TRANSACTIONS_UNAVAILABLE', message: 'The decision could not be saved atomically.', hint: 'Ask the Administrator to connect to a transaction-capable MongoDB deployment, then retry.' };
    }
    throw error;
  }
}
