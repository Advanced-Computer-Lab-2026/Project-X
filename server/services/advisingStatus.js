// FR-6 / FR-59 / FR81-82: per-term advising workflow projection.
// Request/payment states and process readiness come from authoritative records, never the student-wide legacy field.
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import { deriveAdvisingWorkflow } from './advisingAllowance.js';
import { deriveScheduleWorkflowReadiness, deriveTermWorkflowReadiness } from './advisingWorkflowReadiness.js';

export const WORKFLOW_SCHEDULE_FIELDS = 'student academicTerm updatedAt status complete courses validationIssues workflowHistory.action';

export const wasReopened = (schedule) => schedule?.status === 'Draft'
    && schedule.workflowHistory?.length > 0
    && schedule.workflowHistory[schedule.workflowHistory.length - 1].action === 'Reopened';

// Synchronous base-state helper for existing pure callers/tests. Full status views use the async readiness functions.
export function deriveStudentWorkflow(_student, schedule, pendingSlotChanges = 0) {
    const base = deriveAdvisingWorkflow(null, schedule);
    if (schedule?.status === 'Processed' || !schedule) return base;
    if (pendingSlotChanges > 0 && schedule?.status === 'Ready for Student Review') {
        return {
            ...base,
            workflowStatus: 'Change Request Pending',
            blockingStep: `Approve or reject ${pendingSlotChanges} pending slot-change request${pendingSlotChanges === 1 ? '' : 's'}`,
        };
    }
    if (wasReopened(schedule)) return { ...base, workflowStatus: 'Reopened' };
    return base;
}

export async function pendingSlotChangeCounts(schedules = [], session = null) {
    const ids = schedules.filter(schedule => schedule?.status === 'Ready for Student Review').map(schedule => schedule._id);
    const counts = new Map();
    if (!ids.length) return counts;
    let query = AdvisingSlotChangeRequest.find({ schedule: { $in: ids }, status: 'Pending' }).select('schedule');
    if (session && typeof query.session === 'function') query = query.session(session);
    const requests = await query.lean();
    for (const request of requests) counts.set(String(request.schedule), (counts.get(String(request.schedule)) || 0) + 1);
    return counts;
}

export async function deriveScheduleWorkflow(student, schedule, session = null) {
    return deriveScheduleWorkflowReadiness({ student, schedule, session });
}

export async function deriveTermWorkflows(students, academicTermId, records = {}) {
    return deriveTermWorkflowReadiness({ students, academicTermId, ...records });
}
