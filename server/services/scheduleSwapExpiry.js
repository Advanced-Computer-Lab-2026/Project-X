import AcademicTerm from '../models/AcademicTerm.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import { inclusiveDeadline } from './schedulingRules.js';

// Persist deadline expiry through the same rule for both swap routes and
// coordinator workflow projections. A missing deadline does not imply expiry.
export async function expireOpenRequests({ requesterId = null, termId = null } = {}) {
  const filter = { status: 'Open' };
  if (requesterId) filter.requester = requesterId;
  if (termId) filter.academicTerm = termId;
  const requests = await ScheduleSwapRequest.find(filter).select('_id academicTerm');
  if (!requests.length) return;
  const terms = await AcademicTerm.find({ _id: { $in: [...new Set(requests.map((request) => String(request.academicTerm)))] } })
    .select('_id swapDeadline');
  const deadlineByTerm = new Map(terms.map((term) => [String(term._id), term.swapDeadline && inclusiveDeadline(term.swapDeadline)]));
  const now = Date.now();
  const expiredIds = requests.filter((request) => {
    const deadline = deadlineByTerm.get(String(request.academicTerm));
    return Number.isFinite(deadline) && deadline <= now;
  }).map((request) => request._id);
  if (expiredIds.length) {
    await ScheduleSwapRequest.updateMany({ _id: { $in: expiredIds }, status: 'Open' },
      { $set: { status: 'Expired', expiredAt: new Date(now) } });
  }
}
