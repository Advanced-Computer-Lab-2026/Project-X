// Req 59 / FR6 / FR50 / FR81-82: the advising workflow status of a student for ONE academic term.
//
// deriveAdvisingWorkflow (advisingAllowance.js) calculates Not Started / Draft / Ready / Processed from the
// persisted schedule. This module adds the two states that also have their own records:
//   - Change Request Pending: a Ready for Student Review schedule with Pending slot-change requests (FR40-48).
//   - Reopened: a Draft whose latest workflowHistory action is "Reopened" (FR82), until it is marked ready again.
// Both used to be read from Student.workflowStatus, which is one value per student and leaked across terms.
// Statuses that still have no record of their own (Pending Approval, Awaiting Payment Choice, Deferred to Next
// Installment, Ready to Process) keep coming from the stored value until their modules (FR64-69, FR83-95) land.
import StudentSchedule from '../models/StudentSchedule.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import { deriveAdvisingWorkflow } from './advisingAllowance.js';

// Stored copies of these are ignored: they are now calculated per term from their own records.
const RECORD_DERIVED_STATUSES = ['Reopened', 'Change Request Pending'];

// Fields every caller must select on the schedule for the derivation to work.
export const WORKFLOW_SCHEDULE_FIELDS = 'student updatedAt status courses.courseCode validationIssues workflowHistory.action';

export const wasReopened = (schedule) => schedule?.status === 'Draft'
    && schedule.workflowHistory?.length > 0
    && schedule.workflowHistory[schedule.workflowHistory.length - 1].action === 'Reopened';

// Pure: `student` needs workflowStatus/blockingStep, `schedule` is the term's StudentSchedule or null,
// `pendingSlotChanges` is the number of Pending slot-change requests on that schedule.
export function deriveStudentWorkflow(student, schedule, pendingSlotChanges = 0) {
    const stored = RECORD_DERIVED_STATUSES.includes(student?.workflowStatus)
        ? { ...student, workflowStatus: 'Draft', blockingStep: '' }
        : student;
    const base = deriveAdvisingWorkflow(stored, schedule);
    // Processed, Not Started and the stored approval/payment statuses win as they are.
    if (!['Draft', 'Ready for Student Review'].includes(base.workflowStatus)) return base;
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

// Map(scheduleId -> number of Pending slot-change requests). Only a Ready for Student Review schedule can have
// requests (FR40), so no query runs when none of the schedules is in that state.
export async function pendingSlotChangeCounts(schedules = []) {
    const ids = schedules.filter(schedule => schedule?.status === 'Ready for Student Review').map(schedule => schedule._id);
    const counts = new Map();
    if (!ids.length) return counts;
    const requests = await AdvisingSlotChangeRequest.find({ schedule: { $in: ids }, status: 'Pending' }).select('schedule').lean();
    for (const request of requests) counts.set(String(request.schedule), (counts.get(String(request.schedule)) || 0) + 1);
    return counts;
}

// One student, one schedule (already loaded): the derived { workflowStatus, blockingStep, updatedAt }.
export async function deriveScheduleWorkflow(student, schedule) {
    const counts = await pendingSlotChangeCounts(schedule ? [schedule] : []);
    return deriveStudentWorkflow(student, schedule, counts.get(String(schedule?._id)) || 0);
}

// Many students, one term: Map(studentId -> { workflowStatus, blockingStep, updatedAt }).
export async function deriveTermWorkflows(students, academicTermId) {
    if (!students.length) return new Map();
    const schedules = await StudentSchedule.find({ student: { $in: students.map(student => student._id) }, academicTerm: academicTermId })
        .select(WORKFLOW_SCHEDULE_FIELDS).lean();
    const counts = await pendingSlotChangeCounts(schedules);
    const byStudent = new Map(schedules.map(schedule => [String(schedule.student), schedule]));
    return new Map(students.map((student) => {
        const schedule = byStudent.get(String(student._id)) || null;
        return [String(student._id), deriveStudentWorkflow(student, schedule, counts.get(String(schedule?._id)) || 0)];
    }));
}
