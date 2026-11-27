import ExitExamRequest from '../models/ExitExamRequest.js';
import GraduationPlan from '../models/GraduationPlan.js';
import { inTransaction } from './advisingSlots.js';
import { notifyCoordinatorsOfWorkflowTransition, logNoActiveCoordinatorRecipients } from './coordinatorWorkflowNotifications.js';

export async function submitExitExamRequest({ studentId, requesterId, requesterRole, plan, academicYear, reason, eligibility }, {
  plans = GraduationPlan,
  requests = ExitExamRequest,
  transact = inTransaction,
  notify = notifyCoordinatorsOfWorkflowTransition,
} = {}) {
  const result = await transact(async session => {
    const stillDraft = await plans.exists({
      _id: plan._id, student: studentId, createdBy: requesterId, status: 'Draft', updatedAt: plan.updatedAt,
    }).session(session);
    if (!stillDraft) return { changed: true };
    const activeRequest = await requests.exists({ student: studentId, status: { $in: ['Pending', 'Approved'] } }).session(session);
    if (activeRequest) return { duplicate: true };

    const [request] = await requests.create([{
      student: studentId,
      requestedBy: requesterId,
      courseCode: eligibility.course.courseCode,
      courseName: eligibility.course.courseName,
      academicYear,
      reason: reason.trim(),
      status: 'Pending',
      graduationPlan: plan._id,
      eligibilityEvidence: {
        strategy: 'all-course-term-placements-v1',
        checkedAt: new Date(),
        planUpdatedAt: plan.updatedAt,
        termChecks: eligibility.termChecks,
      },
    }], { session });

    const notice = await notify({
      studentId: request.student,
      actorId: requesterId,
      actorRole: requesterRole,
      eventAction: 'EXIT_EXAM_REQUEST_SUBMITTED',
      eventKey: `exit-exam-request:${request._id}`,
      notificationType: 'EXIT_EXAM_REQUEST_SUBMITTED',
      title: 'Exit-exam request submitted',
      message: 'An exit-exam request is awaiting Coordinator review.',
      relatedEntityId: request._id,
      details: { requestId: String(request._id), graduationPlanId: String(plan._id), academicYear },
      session,
    });
    return { request, notice };
  });
  logNoActiveCoordinatorRecipients(result.notice);
  return result;
}
