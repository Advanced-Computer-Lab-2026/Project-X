import ExitExamRequest from '../models/ExitExamRequest.js';
import CourseRecord from '../models/CourseRecord.js';
import { exitExamCandidate } from './exitExamEligibility.js';
import { normalizeCode } from './advisingAllowance.js';

export async function approvedExitExamForPlan(plan, remaining, records = null) {
  if (!plan) return null;
  const request = await ExitExamRequest.findOne({ student: plan.student, requestedBy: plan.createdBy, graduationPlan: plan._id,
    academicYear: plan.academicYear, status: 'Approved', decidedBy: { $exists: true, $ne: null }, decidedAt: { $ne: null }, 'decisionValidation.status': 'ELIGIBLE',
  }).select('_id courseCode decidedAt').lean();
  if (!request) return null;
  const history = records || await CourseRecord.find({ student: plan.student }).lean();
  const candidate = exitExamCandidate(remaining, history);
  if (!candidate.eligible || normalizeCode(candidate.course.courseCode) !== normalizeCode(request.courseCode)) return null;
  return { requestId: request._id, courseCode: candidate.course.courseCode, decidedAt: request.decidedAt };
}
