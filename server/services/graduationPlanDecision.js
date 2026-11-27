import GraduationPlan from '../models/GraduationPlan.js';
import { evaluateGraduationPlan } from './graduationSubmission.js';
import { inTransaction } from './advisingSlots.js';
import { notifyStudentWorkflowTransition } from './studentWorkflowNotifications.js';

const fail = (status, code, message, hint, validation) => ({ status, code, message, hint, ...(validation ? { validation } : {}) });
const changed = () => fail(409, 'PLAN_CHANGED', 'This submission has changed or already received a decision.', 'Reload submitted plans and review the current submission before deciding.');
export const publicDecision = value => value ? ({ decision: value.decision, note: value.note, decidedAt: value.decidedAt, decidedBy: String(value.decidedBy), submissionVersion: value.submissionVersion }) : null;

// A single-document compare-and-set persists the status and its audit history together.
export async function decideGraduationPlan({ planId, coordinatorId, decision, note = '', submissionVersion }, {
  plans = GraduationPlan, evaluate = evaluateGraduationPlan, now = () => new Date(),
  transact = inTransaction, notify = notifyStudentWorkflowTransition,
} = {}) {
  if (!['Accepted', 'Rejected'].includes(decision) || typeof note !== 'string' || (decision === 'Rejected' && !note.trim()) || note.trim().length > 2000 || !Number.isSafeInteger(submissionVersion) || submissionVersion < 0) {
    return fail(400, 'INVALID_PLAN_DECISION', 'Choose Accept or Reject. A response note is required for rejection and must not exceed 2,000 characters.', 'Reload the plan and provide a rejection reason, or accept with an optional note.');
  }
  note = note.trim();
  const plan = await plans.findById(planId).lean();
  if (!plan) return fail(404, 'PLAN_NOT_FOUND', 'Submitted plan not found.', 'Return to the submitted-plan list.');
  const previous = (plan.decisions || []).find(item => item.submissionVersion === submissionVersion);
  if (previous) {
    if (String(previous.decidedBy) === String(coordinatorId) && previous.decision === decision && previous.note === note) return { decision: publicDecision(previous), replay: true };
    return changed();
  }
  // Drafts are not disclosed by the decision endpoint either.
  if (plan.status === 'Draft') return fail(404, 'PLAN_NOT_FOUND', 'Submitted plan not found.', 'Return to the submitted-plan list.');
  if (plan.status !== 'Submitted' || (plan.submissionVersion || 0) !== submissionVersion) return changed();
  let validation = null;
  if (decision === 'Accepted') {
    validation = await evaluate(String(plan.student), { academicYear: plan.academicYear, assignments: plan.assignments, planId: plan._id });
    if (!validation.valid) return fail(422, 'PLAN_NOT_ACCEPTABLE', 'The plan cannot yet be confirmed for graduation within one year.', `${(validation.issues || []).slice(0, 5).map(issue => issue.message).join(' ')} Reject with a note if the Advisor needs to correct the plan.`, validation);
    // Validate completion, not just the spacing between term start dates.
    const window = validation.planningWindow || [];
    const start = new Date(window[0]?.startsAt), deadline = new Date(start);
    deadline.setUTCFullYear(deadline.getUTCFullYear() + 1);
    if (window.length !== 3 || !Number.isFinite(start.getTime()) || window.some(term => !Number.isFinite(new Date(term.endsAt).getTime()) || new Date(term.endsAt) < new Date(term.startsAt) || new Date(term.endsAt) > deadline)) {
      return fail(422, 'INVALID_COMPLETION_WINDOW', 'The configured terms do not confirm completion within one year.', 'Ask the Administrator to verify the term end dates, or reject the plan with an explanation.');
    }
  }
  const record = { submissionVersion, decision, note, decidedBy: coordinatorId, decidedAt: now(),
    submission: { academicYear: plan.academicYear, submittedAt: plan.submittedAt, assignments: plan.assignments, validation: plan.submissionValidation }, validation };
  const update = { $set: { status: decision === 'Accepted' ? 'Accepted' : 'Draft' }, $push: { decisions: record } };
  if (decision === 'Rejected') Object.assign(update.$set, { submittedAt: null, submissionValidation: null });
  // Legacy submissions have no version field: treat their first review as version zero.
  const version = submissionVersion === 0 ? { $or: [{ submissionVersion: 0 }, { submissionVersion: { $exists: false } }] } : { submissionVersion };
  let saved;
  try {
    saved = await transact(async session => {
      const updatedPlan = await plans.findOneAndUpdate(
        { _id: planId, status: 'Submitted', updatedAt: plan.updatedAt, ...version },
        update,
        { returnDocument: 'after', runValidators: true, session },
      );
      if (!updatedPlan) return null;

      const action = decision.toUpperCase();
      await notify({
        studentId: updatedPlan.student || plan.student,
        studentType: 'Advising',
        actorId: coordinatorId,
        actorRole: 'COORDINATOR',
        eventAction: `GRADUATION_PLAN_${action}`,
        eventKey: `graduation-plan:${planId}:submission:${submissionVersion}:decision:${action}`,
        notificationType: `GRADUATION_PLAN_${action}`,
        title: decision === 'Accepted' ? 'Graduation plan accepted' : 'Graduation plan returned for changes',
        message: decision === 'Accepted'
          ? 'Your graduation plan was accepted by the Coordinator.'
          : 'Your graduation plan was returned to your Advisor for correction.',
        relatedEntityId: updatedPlan._id || planId,
        details: { planId: String(planId), submissionVersion, decision },
        session,
      });
      return updatedPlan;
    });
  } catch (error) {
    if (error.code === 20 || error.message?.includes('Transaction numbers are only allowed')) {
      return fail(503, 'TRANSACTIONS_UNAVAILABLE', 'The graduation-plan decision could not be saved atomically.', 'Ask the Administrator to connect to a transaction-capable MongoDB deployment, then retry.');
    }
    throw error;
  }
  if (!saved) {
    const latest = await plans.findById(planId).lean();
    const winner = latest?.decisions?.find(item => item.submissionVersion === submissionVersion);
    if (winner && String(winner.decidedBy) === String(coordinatorId) && winner.decision === decision && winner.note === note) return { decision: publicDecision(winner), replay: true };
    return changed();
  }
  // In particular, never return the rejected private draft to the Coordinator.
  return { decision: publicDecision(record) };
}
