import ExitExamRequest from '../models/ExitExamRequest.js';
import GraduationPlan from '../models/GraduationPlan.js';
import { loadExitExamEligibility } from './exitExamEligibility.js';
import { normalizeCode } from './advisingAllowance.js';

export async function reviewExitExam(request, { plans = GraduationPlan, evaluate = loadExitExamEligibility } = {}) {
  if (!request.graduationPlan) return { eligible: false, status: 'LEGACY_REQUEST', message: 'This older request has no linked graduation draft. Reject it and ask the Advisor to submit a new request with checked placements.' };
  const plan = await plans.findOne({ _id: request.graduationPlan, student: request.student?._id || request.student, createdBy: request.requestedBy?._id || request.requestedBy }).lean();
  if (!plan || plan.academicYear !== request.academicYear) return { eligible: false, status: 'PLAN_CHANGED', message: 'The linked draft is missing or its planning year has changed. Ask the Advisor to submit an updated request.' };
  const eligibility = await evaluate(request.student?._id || request.student, plan);
  if (!eligibility?.eligible || normalizeCode(eligibility.course?.courseCode) !== normalizeCode(request.courseCode)) return { eligible: false, status: eligibility?.status || 'NOT_ELIGIBLE', message: eligibility?.message || 'The course no longer meets the exit-exam conditions.' };
  return { eligible: true, status: 'ELIGIBLE', message: 'No valid course placement exists in the linked saved draft.', planUpdatedAt: plan.updatedAt, planId: plan._id };
}

export async function decideExitExam({ requestId, coordinatorId, decision, responseNote }, { requests = ExitExamRequest, plans = GraduationPlan, evaluate = loadExitExamEligibility } = {}) {
  const request = await requests.findById(requestId).lean();
  if (!request) return { status: 404, code: 'REQUEST_NOT_FOUND', message: 'Exit-exam request not found.', hint: 'Reload the student’s requests.' };
  if (request.status !== 'Pending') {
    if (request.status === decision && String(request.decidedBy) === String(coordinatorId) && request.responseNote === responseNote) return { request };
    return { status: 409, code: 'REQUEST_ALREADY_DECIDED', message: 'This request already has a decision.', hint: 'Reload its details to see the recorded response.' };
  }
  let validation = null;
  if (decision === 'Approved') {
    validation = await reviewExitExam(request, { plans, evaluate });
    if (!validation.eligible) return { status: 422, code: 'EXIT_EXAM_NOT_ELIGIBLE', message: validation.message, hint: 'Reject this request with a response note, or ask the Advisor to correct the linked draft before review.' };
    if (!await plans.exists({ _id: validation.planId, status: 'Draft', updatedAt: validation.planUpdatedAt })) return { status: 409, code: 'PLAN_CHANGED', message: 'The linked draft changed during review.', hint: 'Reload the request and check eligibility again.' };
  }
  const updated = await requests.findOneAndUpdate({ _id: requestId, status: 'Pending', updatedAt: request.updatedAt }, { $set: {
    status: decision, responseNote, decidedBy: coordinatorId, decidedAt: new Date(),
    decisionValidation: validation ? { status: 'ELIGIBLE', checkedAt: new Date(), planUpdatedAt: validation.planUpdatedAt, courseCode: request.courseCode } : null,
  } }, { returnDocument: 'after', runValidators: true });
  if (!updated) return { status: 409, code: 'REQUEST_CHANGED', message: 'Another decision was recorded while you were reviewing.', hint: 'Reload the request to see the current decision.' };
  return { request: updated };
}
