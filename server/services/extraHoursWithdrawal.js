import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import Student from '../models/Student.js';
import { inTransaction } from './advisingSlots.js';
import { historyEntry, HISTORY_EVENTS } from './extraHoursStatus.js';

// Withdrawal belongs to the Advisor, not to the Coordinator decision or payment state.
export const pendingExtraHoursFilter = () => ({
  coordinatorDecision: 'Pending', withdrawnAt: null, decidedAt: null, settledAt: null,
  settlementStatus: { $in: ['Unsettled', null] }, settlementOption: { $in: ['None', null] },
});
export const canWithdrawExtraHours = request => Boolean(request && !request.withdrawnAt
  && request.coordinatorDecision === 'Pending' && !request.decidedAt && !request.settledAt
  && ['Unsettled', null, undefined].includes(request.settlementStatus)
  && ['None', null, undefined].includes(request.settlementOption));

const unavailable = () => ({ status: 409, code: 'REQUEST_NOT_WITHDRAWABLE',
  message: 'Only an undecided, unpaid extra-hours request can be withdrawn.',
  hint: 'Reload the request. Approved requests use the cancellation or refund flow; rejected requests cannot be withdrawn.' });

export async function withdrawExtraHours({ requestId, advisorId }, {
  requests = ExtraHoursRequest, students = Student, transact = inTransaction, now = () => new Date(),
} = {}) {
  try {
    return await transact(async session => {
      const request = await requests.findOne({ _id: requestId, advisor: advisorId }).session(session).lean();
      if (!request) return { status: 404, code: 'REQUEST_NOT_FOUND', message: 'Extra-hours request not found.', hint: 'Open a request that you submitted.' };
      if (request.withdrawnAt) return { request, replay: true };
      if (!canWithdrawExtraHours(request)) return unavailable();
      const at = now();
      const saved = await requests.findOneAndUpdate({ _id: requestId, advisor: advisorId, ...pendingExtraHoursFilter() }, {
        $set: { withdrawnAt: at, withdrawnBy: advisorId },
        $push: { statusHistory: historyEntry(HISTORY_EVENTS.WITHDRAWN, { actorId: advisorId, actorRole: 'ADVISOR', at }) },
      }, { session, returnDocument: 'after', runValidators: true });
      if (!saved) return unavailable();
      // Preserve other open requests and unrelated student workflow markers.
      const pending = await requests.exists({ student: request.student, coordinatorDecision: 'Pending', withdrawnAt: null }).session(session);
      const revision = await students.updateOne({ _id: request.student }, { $inc: { workflowRevision: 1 } }, { session });
      if (revision?.matchedCount === 0) throw new Error('The advising workflow revision could not be advanced.');
      if (!pending) await students.updateOne(
        { _id: request.student, pendingRequestType: 'Extra Hours' },
        { $set: { pendingRequestType: 'None' } },
        { session },
      );
      return { request: saved };
    });
  } catch (error) {
    if (error.code === 20 || error.message?.includes('Transaction numbers are only allowed')) return {
      status: 503, code: 'TRANSACTIONS_UNAVAILABLE', message: 'The withdrawal could not be saved atomically.',
      hint: 'Ask the Administrator to check the MongoDB replica-set connection, then retry.',
    };
    throw error;
  }
}
