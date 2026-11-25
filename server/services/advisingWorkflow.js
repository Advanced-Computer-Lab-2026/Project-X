// Review, processing and reopening of an advising student's schedule (FR80-82).
// Each action re-checks the schedule inside a transaction, so two staff members acting at the same
// moment cannot both move it, and the schedule and the student's workflow status change together.
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import { SchedulingError, requireRule, assertCompleteCourses } from './schedulingRules.js';
import { inTransaction } from './advisingSlots.js';
import { validateScheduleDetailed } from './advisingValidation.js';
import { nextScheduleVersion, reopenedScheduleVersion } from './scheduleVersion.js';
import { notifyStudentWorkflowTransition } from './studentWorkflowNotifications.js';

export const REOPEN_REASON_MAX = 500;

// FR81: processing waits while one of these is unresolved. Pending slot-change requests (FR40-48) are read from
// their own records below. Approvals and payment choices (FR64-69, FR83-95) have no records yet, so their owners
// are expected to set the student's workflowStatus to these values while their request is open.
const UNRESOLVED = {
    'Pending Approval': ['A required approval is still pending.', 'Wait for the Coordinator to decide on the pending request, then process the schedule.'],
    'Awaiting Payment Choice': ['The student has not chosen how to pay for the approved extra hours yet.', 'Wait for the student to pay or defer the charge, then process the schedule.'],
};

const actor = (staff) => ({ by: staff.id, byName: staff.fullName, byEmail: staff.email, byRole: staff.role, at: new Date() });

async function loadForUpdate(scheduleId, session) {
    const schedule = await StudentSchedule.findById(scheduleId).session(session);
    requireRule(schedule, 'The schedule no longer exists.', 404, 'Go back to the student and open the schedule again.');
    return schedule;
}

// The same checks FR79 shows, plus the completeness rule the student view relies on.
async function assertValid(schedule, action) {
    const issues = await validateScheduleDetailed(schedule);
    if (issues.length) {
        throw new SchedulingError(409,
            `The schedule cannot be ${action}: ${issues.length} validation ${issues.length === 1 ? 'issue remains' : 'issues remain'}. First: ${issues[0].message}`,
            'Fix every issue listed under "Validation issues", then try again.');
    }
    try {
        assertCompleteCourses(schedule.courses);
    } catch (error) {
        throw new SchedulingError(409, `The schedule cannot be ${action}: ${error.message}`, 'Every course needs its lecture, tutorial and lab slots assigned.');
    }
}

const setStudentWorkflow = (schedule, workflowStatus, blockingStep, session) =>
    Student.updateOne({ _id: schedule.student }, { $set: { workflowStatus, blockingStep } }, { session });

// FR80: a complete, valid Draft becomes visible to the student (read-only) and open to slot-change requests.
export function markReadyForReview(scheduleId, staff) {
    return inTransaction(async (session) => {
        const schedule = await loadForUpdate(scheduleId, session);
        requireRule(schedule.status === 'Draft',
            schedule.status === 'Processed' ? 'This schedule is already processed.' : 'This schedule is already Ready for Student Review.', 409,
            schedule.status === 'Processed' ? 'Reopen it first if it needs changes.' : 'Process it once the student review is done.');
        await assertValid(schedule, 'marked ready');
        const scheduleVersion = nextScheduleVersion(schedule);
        schedule.set({ status: 'Ready for Student Review', complete: true, validationIssues: [] });
        schedule.workflowHistory.push({ action: 'Ready for Student Review', scheduleVersion, ...actor(staff) });
        await schedule.save({ session });
        await setStudentWorkflow(schedule, 'Ready for Student Review', 'Process the schedule after the student review', session);
        await notifyStudentWorkflowTransition({
            studentId: schedule.student, studentType: 'Advising', actorId: staff.id, actorRole: staff.role,
            eventAction: 'ADVISING_SCHEDULE_READY_FOR_REVIEW', eventKey: `schedule:${schedule._id}:ready:${scheduleVersion}`,
            notificationType: 'ADVISING_SCHEDULE_READY_FOR_REVIEW', title: 'Your schedule is ready to review',
            message: 'Your advising schedule is ready for your review.', relatedEntityId: schedule._id,
            details: { scheduleId: String(schedule._id), scheduleVersion }, session,
        });
        return schedule;
    });
}

// FR81: finalizes a reviewed schedule. Blocked while a slot change, approval or payment choice is open.
export function processSchedule(scheduleId, staff) {
    return inTransaction(async (session) => {
        const schedule = await loadForUpdate(scheduleId, session);
        requireRule(schedule.status !== 'Processed', 'This schedule is already processed.', 409, 'Reopen it first if it needs changes.');
        requireRule(schedule.status === 'Ready for Student Review', 'Only a schedule that is Ready for Student Review can be processed.', 409,
            'Mark the draft Ready for Student Review first so the student can see it.');
        const pendingRequests = await AdvisingSlotChangeRequest.countDocuments({ schedule: schedule._id, status: 'Pending' }).session(session);
        if (pendingRequests) {
            throw new SchedulingError(409,
                `The schedule cannot be processed: ${pendingRequests} slot-change request${pendingRequests === 1 ? ' is' : 's are'} still pending.`,
                'Approve or reject every pending slot-change request first, then process the schedule.');
        }
        const student = await Student.findById(schedule.student).select('workflowStatus').session(session).lean();
        const blocker = UNRESOLVED[student?.workflowStatus];
        if (blocker) throw new SchedulingError(409, `The schedule cannot be processed: ${blocker[0]}`, blocker[1]);
        await assertValid(schedule, 'processed');
        const scheduleVersion = nextScheduleVersion(schedule);
        schedule.set({ status: 'Processed', complete: true, validationIssues: [], processedAt: new Date(), scheduleVersion });
        schedule.workflowHistory.push({ action: 'Processed', scheduleVersion, ...actor(staff) });
        await schedule.save({ session });
        await setStudentWorkflow(schedule, 'Processed', '', session);
        await notifyStudentWorkflowTransition({
            studentId: schedule.student, studentType: 'Advising', actorId: staff.id, actorRole: staff.role,
            eventAction: 'ADVISING_SCHEDULE_PROCESSED', eventKey: `schedule:${schedule._id}:processed:${scheduleVersion}`,
            notificationType: 'ADVISING_SCHEDULE_PROCESSED', title: 'Your advising schedule was processed',
            message: 'Your advising schedule has been processed.', relatedEntityId: schedule._id,
            details: { scheduleId: String(schedule._id), scheduleVersion }, session,
        });
        return schedule;
    });
}

// FR82: a processed schedule goes back to Draft (hidden from the student) with a required reason.
// Its courses, slots and seats are kept so the advisor continues from the processed version.
export async function reopenSchedule(scheduleId, staff, rawReason) {
    const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
    requireRule(reason, 'A reason for reopening is required.', 400, 'Write why the processed schedule needs to change.');
    requireRule(reason.length <= REOPEN_REASON_MAX, `The reason is too long (${reason.length} characters).`, 400, `Keep it to ${REOPEN_REASON_MAX} characters or fewer.`);
    return inTransaction(async (session) => {
        const schedule = await loadForUpdate(scheduleId, session);
        requireRule(schedule.status === 'Processed', `This schedule is ${schedule.status}, not Processed.`, 409,
            'Only a processed schedule can be reopened. A Draft can be edited directly.');
        const scheduleVersion = reopenedScheduleVersion(schedule);
        schedule.set({ status: 'Draft', complete: false, processedAt: undefined });
        schedule.workflowHistory.push({ action: 'Reopened', reason, scheduleVersion, ...actor(staff) });
        await schedule.save({ session });
        await setStudentWorkflow(schedule, 'Reopened', 'Complete and validate the reopened draft, then mark it ready for student review', session);
        await notifyStudentWorkflowTransition({
            studentId: schedule.student, studentType: 'Advising', actorId: staff.id, actorRole: staff.role,
            eventAction: 'ADVISING_SCHEDULE_REOPENED', eventKey: `schedule:${schedule._id}:reopened:${scheduleVersion}`,
            notificationType: 'ADVISING_SCHEDULE_REOPENED', title: 'Your advising schedule was reopened',
            message: 'Your advising schedule was reopened for changes.', relatedEntityId: schedule._id,
            details: { scheduleId: String(schedule._id), scheduleVersion }, session,
        });
        return schedule;
    });
}
