import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { SchedulingError, requireRule } from '../services/schedulingRules.js';
import { findAdvisingStudent } from './advisingStudentController.js';
import { findCourse, loadOffering, slotOptions, requiredComponents, assignSlots, removeSlot, changeSlot, componentKey } from '../services/advisingSlots.js';
import { markReadyForReview, processSchedule, reopenSchedule } from '../services/advisingWorkflow.js';
import { versionedWorkflowHistory } from '../services/scheduleVersion.js';

// Same error shape as the rest of the API, so the client can show the message and hint.
const handler = (action, fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (error) {
        const known = error instanceof SchedulingError;
        if (!known) console.error(`Error while trying to ${action}: ${error.message}`);
        res.status(known ? error.status : 500).json({
            success: false,
            error: known
                ? { code: 'ADVISING_SCHEDULE_ERROR', message: error.message, hint: error.hint }
                : { code: 'SERVER_ERROR', message: `Something went wrong on the server and we could not ${action}.`,
                    hint: 'Please try again in a moment. If it keeps happening, check that the server is connected to MongoDB.' },
        });
    }
};

// The student's schedule for the chosen term (?termId= or body.termId).
async function loadSchedule(req) {
    const { student, status, message, hint } = await findAdvisingStudent(req.params.id);
    requireRule(student, message, status, hint);
    const termId = String(req.query.termId || req.body?.termId || '');
    requireRule(mongoose.isValidObjectId(termId), 'Choose an academic term.', 400, 'Pick the term of the schedule from the term list.');
    const term = await AcademicTerm.findById(termId).select('name').lean();
    requireRule(term, 'Academic term not found.', 404, 'Refresh the terms and select one from the list.');
    const schedule = await StudentSchedule.findOne({ student: student._id, academicTerm: term._id });
    requireRule(schedule, `${student.fullName} has no schedule for ${term.name} yet.`, 404,
        'Create the draft schedule and add its courses first, then assign their slots.');
    return { student, term, schedule };
}

// Courses with their assigned slots and the timetable components that are still missing.
async function scheduleView(student, term, schedule) {
    const offerings = await CourseOffering.find({ _id: { $in: schedule.courses.map((course) => course.offeringId) } }).select('scheduleSlots').lean();
    const byId = new Map(offerings.map((offering) => [String(offering._id), offering]));
    return {
        _id: schedule._id,
        student: { _id: student._id, studentId: student.studentId, fullName: student.fullName },
        term: { _id: term._id, name: term.name },
        status: schedule.status,
        editable: schedule.status === 'Draft',
        validationIssues: schedule.validationIssues,
        processedAt: schedule.processedAt ?? null,
        updatedAt: schedule.updatedAt,
        // FR80-82: newest first.
        workflowHistory: versionedWorkflowHistory(schedule.workflowHistory || []).map(({ action, reason, byName, byEmail, byRole, at, scheduleVersion }) =>
            ({ action, reason: reason || '', byName, byEmail, byRole, at, scheduleVersion })),
        courses: schedule.courses.map((course) => {
            const filled = new Set(course.slots.map(componentKey));
            const required = requiredComponents(byId.get(String(course.offeringId)));
            return {
                offeringId: course.offeringId, courseCode: course.courseCode, courseName: course.courseName,
                creditHours: course.creditHours, mandatory: course.mandatory,
                extraHoursLocked: Boolean(course.extraHoursRequest), extraHoursRequest: course.extraHoursRequest ?? null,
                slots: course.slots,
                missingComponents: required.filter((item) => !filled.has(item.key)).map((item) => item.label),
            };
        }),
    };
}

// GET /api/advising-students/:id/schedule?termId=
export const getAdvisingSchedule = handler('load the schedule', async (req, res) => {
    const { student, term, schedule } = await loadSchedule(req);
    res.json(await scheduleView(student, term, schedule));
});

// GET /api/advising-students/:id/schedule/courses/:courseCode/slots?termId=  (FR75)
export const getCourseSlotOptions = handler('load the course slots', async (req, res) => {
    const { schedule } = await loadSchedule(req);
    const course = findCourse(schedule, req.params.courseCode);
    const offering = await loadOffering(schedule, course);
    res.json({
        courseCode: course.courseCode,
        courseName: course.courseName,
        published: offering.status === 'Open',
        editable: schedule.status === 'Draft',
        slots: slotOptions(schedule, course, offering),
    });
});

// POST /api/advising-students/:id/schedule/courses/:courseCode/slots  body { termId, slotIds }  (FR76)
export const assignCourseSlots = handler('assign the slots', async (req, res) => {
    const { student, term, schedule } = await loadSchedule(req);
    const updated = await assignSlots(schedule._id, req.params.courseCode, req.body?.slotIds);
    res.status(201).json(await scheduleView(student, term, updated));
});

// DELETE /api/advising-students/:id/schedule/courses/:courseCode/slots/:slotId?termId=  (FR78)
export const removeCourseSlot = handler('remove the slot', async (req, res) => {
    const { student, term, schedule } = await loadSchedule(req);
    requireRule(mongoose.isValidObjectId(req.params.slotId), 'Choose a valid slot to remove.');
    const updated = await removeSlot(schedule._id, req.params.courseCode, req.params.slotId);
    res.json(await scheduleView(student, term, updated));
});

// PUT /api/advising-students/:id/schedule/courses/:courseCode/slots/:slotId  body { termId, newSlotId }  (FR77)
export const changeCourseSlot = handler('change the slot', async (req, res) => {
    const { student, term, schedule } = await loadSchedule(req);
    requireRule(mongoose.isValidObjectId(req.params.slotId), 'Choose a valid slot to change.');
    const updated = await changeSlot(schedule._id, req.params.courseCode, req.params.slotId, req.body?.newSlotId);
    res.json(await scheduleView(student, term, updated));
});

// The signed-in Advisor or Coordinator, recorded on each review/processing/reopening action.
const staffOf = (req) => ({ id: req.auth.id, fullName: req.user?.fullName, email: req.user?.email, role: req.auth.role });

// POST /api/advising-students/:id/schedule/ready-for-review  body { termId }  (FR80)
export const markScheduleReady = handler('mark the schedule ready for student review', async (req, res) => {
    const { student, term, schedule } = await loadSchedule(req);
    const updated = await markReadyForReview(schedule._id, staffOf(req));
    res.json(await scheduleView(student, term, updated));
});

// POST /api/advising-students/:id/schedule/process  body { termId }  (FR81)
export const processAdvisingSchedule = handler('process the schedule', async (req, res) => {
    const { student, term, schedule } = await loadSchedule(req);
    const updated = await processSchedule(schedule._id, staffOf(req));
    res.json(await scheduleView(student, term, updated));
});

// POST /api/advising-students/:id/schedule/reopen  body { termId, reason }  (FR82)
export const reopenAdvisingSchedule = handler('reopen the schedule', async (req, res) => {
    const { student, term, schedule } = await loadSchedule(req);
    const updated = await reopenSchedule(schedule._id, staffOf(req), req.body?.reason);
    res.json(await scheduleView(student, term, updated));
});
