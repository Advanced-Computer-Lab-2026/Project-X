// Advising draft schedule (Reqs 59, 62, 63, 70, 71, 72, 73, 74, 79). Slot reading/changing (Req 77) belongs to the slot module.
// Success: { success: true, data }. Failure: { success: false, error: { code, message, hint } }.
// This module writes only: draft creation, courses[] add/remove, courses[].mandatory, validationIssues, the student's
// workflowStatus/blockingStep and the offering-level enrolledCount (+1 per schedule that holds the course, inside a
// transaction with the schedule write). It never writes courses[].slots or slot-level enrolledCount.
import mongoose from 'mongoose';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import CourseOffering from '../models/CourseOffering.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { resolveCreditHours, SchedulingError } from '../services/schedulingRules.js';
import { inTransaction, releaseCourseSlots } from '../services/advisingSlots.js';
import { findAdvisingStudent } from './advisingStudentController.js';
import { deriveScheduleWorkflow } from '../services/advisingStatus.js';
import {
    calculateAllowance, getEffectiveExtraHours, hoursSummary, selectedHoursOf, deriveAdvisingReasons, bachelorEligibility,
    projectWorkflowStatus, deriveBlockingStep, normalizeCode, PROBATION_REDUCTION_PERCENT,
} from '../services/advisingAllowance.js';
import { loadAdvisingContext, getMandatoryCourses, evaluateCourseEligibility, listEligibleCourses } from '../services/advisingEligibility.js';
import { validateScheduleDetailed, issueToString, groupIssues } from '../services/advisingValidation.js';

const MAX_MANDATORY_CODES = 50;
const MAX_COURSE_CODE_LENGTH = 30;

// A SchedulingError (the shared rule error) that also carries a stable machine code.
class ApiError extends SchedulingError {
    constructor(status, code, message, hint) {
        super(status, message, hint);
        this.code = code;
    }
}

const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

const serverError = (res, error, action) => {
    console.error(`Error while trying to ${action}: ${error.message}`);
    fail(res, 500, 'SERVER_ERROR',
        `Something went wrong on the server and we could not ${action}.`,
        'Please try again in a moment. If it keeps happening, check that the server is connected to MongoDB.');
};

// Wraps a handler: ApiError becomes its own response, anything else a generic 500 without internals.
const handle = (action, fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (error) {
        // Errors raised by requireRule in the shared services have no specific code.
        if (error instanceof SchedulingError) return fail(res, error.status, error.code || 'ADVISING_SCHEDULE_ERROR', error.message, error.hint);
        return serverError(res, error, action);
    }
};

// Seat accounting: offering.enrolledCount is +1 per schedule that contains the course.
// Atomic and capacity-guarded: the filter only matches while a seat is free, so two advisors cannot take the last one.
async function takeSeat(offeringId, courseCode, session) {
    const offering = await CourseOffering.findOneAndUpdate(
        { _id: offeringId, status: 'Open', $expr: { $lt: ['$enrolledCount', '$capacity'] } },
        { $inc: { enrolledCount: 1 } },
        { new: true, session },
    ).lean();
    if (!offering) {
        throw new ApiError(409, 'OFFERING_FULL', `${courseCode} has no remaining capacity, or its offering is no longer published.`,
            'Choose another course, or ask the Coordinator to raise the offering capacity or publish it.');
    }
}
// Never goes below 0. Drafts created before seat counting existed may hold a course the offering never counted;
// removing such a course must still work, so a count that is already 0 is left alone instead of blocking the advisor.
async function releaseSeat(offeringId, courseCode, session) {
    const offering = await CourseOffering.findOneAndUpdate(
        { _id: offeringId, enrolledCount: { $gt: 0 } },
        { $inc: { enrolledCount: -1 } },
        { new: true, session },
    ).lean();
    if (!offering) console.warn(`Seat count of ${courseCode} was already 0 when its course left a draft; nothing to release.`);
}

const isId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);

// Student + explicit academic term (no inference; missing or unknown -> 400/404). The schedule is optional here.
async function loadScope(req, { needDraft = false, editable = false } = {}) {
    const readsQuery = ['GET', 'DELETE'].includes(req.method);
    if (!readsQuery && (req.body === null || typeof req.body !== 'object' || Array.isArray(req.body))) {
        throw new ApiError(400, 'INVALID_BODY', 'The request body must be a JSON object.', 'Send a JSON body such as { "academicTermId": "..." } with the Content-Type: application/json header.');
    }
    const termId = (readsQuery ? req.query : req.body)?.academicTermId;
    if (termId === undefined || termId === null || termId === '') {
        throw new ApiError(400, 'ACADEMIC_TERM_REQUIRED', 'Choose an academic term first.',
            readsQuery ? 'Add ?academicTermId=<term id> to the request.' : 'Send academicTermId in the request body.');
    }
    if (!isId(termId)) {
        throw new ApiError(400, 'INVALID_ACADEMIC_TERM_ID', 'The academic term id is not valid.', 'Pick a term from the term list instead of typing its id.');
    }

    // Accepts the record id, the student ID (64-12345) or the GUC email, like the other advising endpoints.
    const found = await findAdvisingStudent(req.params.studentId);
    if (!found.student) throw new ApiError(found.status, found.code, found.message, found.hint);
    const { student } = found;
    const term = await AcademicTerm.findById(termId).lean();
    if (!term) {
        throw new ApiError(404, 'ACADEMIC_TERM_NOT_FOUND', 'The selected academic term does not exist.', 'Refresh the terms and select one from the list.');
    }

    const schedule = await StudentSchedule.findOne({ student: student._id, academicTerm: term._id }).lean();
    if (needDraft && !schedule) {
        throw new ApiError(404, 'DRAFT_NOT_FOUND', 'This student has no draft schedule for the selected term yet.', 'Create the draft first with POST /api/advising-schedules/:studentId/draft, then try again.');
    }
    if (editable && schedule && schedule.status !== 'Draft') {
        throw new ApiError(409, 'SCHEDULE_NOT_EDITABLE', `This schedule is "${schedule.status}", so its courses can no longer be changed here.`, 'Only schedules in Draft status can be edited. Ask for the schedule to be reopened first.');
    }
    return { student, term, schedule };
}

// Data shared by every draft response: catalogue/offerings context, allowance and approved extra hours.
async function loadBase(student, term) {
    const allowance = calculateAllowance(student);
    if (allowance.allowedHours === null) {
        throw new ApiError(422, 'STUDENT_SEMESTER_INVALID', 'The student\'s semester is missing or invalid, so the credit-hour allowance cannot be calculated.', 'Ask the Coordinator to correct the semester on the student record.');
    }
    const ctx = await loadAdvisingContext({ student, term });
    const approvedExtraHours = await getEffectiveExtraHours(student, term._id);
    return { ctx, allowance, approvedExtraHours };
}

const draftCodeSet = (schedule) => new Set((schedule?.courses || []).map(course => normalizeCode(course.courseCode)));

const serializeDraft = (schedule) => ({
    _id: schedule._id,
    student: schedule.student,
    academicTerm: schedule.academicTerm,
    status: schedule.status,
    complete: Boolean(schedule.complete),
    template: schedule.template ?? null,
    groupNumber: schedule.groupNumber ?? '',
    validationIssues: schedule.validationIssues || [],
    courses: (schedule.courses || []).map(course => ({
        _id: course._id,
        offeringId: course.offeringId,
        courseCode: course.courseCode,
        courseName: course.courseName,
        creditHours: course.creditHours ?? null,
        mandatory: Boolean(course.mandatory),
        extraHoursLocked: Boolean(course.extraHoursRequest),
        extraHoursRequest: course.extraHoursRequest ?? null,
        slots: course.slots || [],
    })),
    createdAt: schedule.createdAt,
    updatedAt: schedule.updatedAt,
});

// Req 62: the student's latest submitted preferences, in priority order. Missing preferences are fine.
const preferencesPanel = (student) => {
    const items = [...(student.preferences || [])]
        .sort((a, b) => a.priority - b.priority)
        .map(({ category, value, priority }) => ({ category, value, priority }));
    return { submitted: items.length > 0, updatedAt: student.preferencesUpdatedAt ?? null, items };
};

const mandatoryPanel = (ctx, schedule) => {
    const candidates = getMandatoryCourses(ctx, draftCodeSet(schedule));
    const unavailable = candidates.filter(c => !c.hasPublishedOffering);
    const pending = candidates.filter(c => !c.selected && c.hasPublishedOffering);
    return {
        candidates,
        pendingCodes: pending.map(c => c.courseCode),
        unavailableCodes: unavailable.map(c => c.courseCode),
        allSelected: pending.length === 0,
    };
};

// The response shape shared by every draft endpoint (Req 73 hours are always included).
function draftView({ student, schedule, ctx, allowance, approvedExtraHours }) {
    const hours = hoursSummary(allowance.allowedHours, approvedExtraHours, selectedHoursOf(schedule.courses));
    return {
        draft: serializeDraft(schedule),
        ...hours,
        probation: allowance.probation,
        workflowStatus: projectWorkflowStatus(schedule),
        mandatory: mandatoryPanel(ctx, schedule),
        preferences: preferencesPanel(student),
    };
}

// Recomputes the validation issues of the draft and stores them in validationIssues. Returns the stored draft.
async function refreshValidation(schedule, base, student) {
    const detailed = await validateScheduleDetailed(schedule, { ...base.ctx, allowedHours: base.allowance.allowedHours, approvedExtraHours: base.approvedExtraHours });
    const validationIssues = detailed.map(issueToString);
    const stored = await StudentSchedule.findOneAndUpdate(
        { _id: schedule._id, status: 'Draft' },
        { $set: { validationIssues } },
        { new: true },
    ).lean();
    const result = stored || { ...schedule, validationIssues };
    // Every change to the draft (course added/removed, slot assigned) re-syncs the student's status and blocker.
    if (stored && student) await touchWorkflow(student, stored);
    return { schedule: result, detailed };
}

// FR6 workflow contract: creating/saving a draft moves "Not Started" -> "Draft" and keeps blockingStep consistent.
// Statuses owned by later steps (review, approval, payment, processing) are never overwritten here.
async function touchWorkflow(student, schedule) {
    const blockingStep = deriveBlockingStep({ courseCount: schedule.courses?.length || 0, issueCount: schedule.validationIssues?.length || 0 });
    await Student.updateOne(
        { _id: student._id, workflowStatus: { $in: ['Not Started', 'Draft'] } },
        { $set: { workflowStatus: 'Draft', blockingStep } },
    );
}

const requireCourseCode = (value, field = 'courseCode') => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_COURSE_CODE_LENGTH) {
        throw new ApiError(400, 'INVALID_COURSE_CODE', `${field} must be a course code such as "CSEN 401".`, `Send ${field} as a non-empty text of at most ${MAX_COURSE_CODE_LENGTH} characters.`);
    }
    return value.trim();
};

const hoursOver = (selected, extra, allowed, adding) => selected + adding > allowed + extra;
const creditHoursError = (code, adding, hours, probation) => new ApiError(409, 'CREDIT_HOURS_EXCEEDED',
    `${code} (${adding} h) would bring the draft to ${hours.selectedHours + adding} h, but only ${hours.allowedHours + hours.approvedExtraHours} h are allowed${hours.approvedExtraHours ? ` (${hours.allowedHours} h plus ${hours.approvedExtraHours} h approved extra)` : ''}.`,
    probation
        ? 'This student is on probation, so extra hours cannot be approved. Remove another non-mandatory course first.'
        : 'Remove another non-mandatory course, or request approved extra hours for this student.');

// ---------------------------------------------------------------- Req 59
// GET /api/advising-schedules/:studentId/summary?academicTermId=
export const getSummary = handle('load the advising summary', async (req, res) => {
    const { student, term, schedule } = await loadScope(req);
    const base = await loadBase(student, term);
    const { ctx, allowance, approvedExtraHours } = base;
    const hours = hoursSummary(allowance.allowedHours, approvedExtraHours, selectedHoursOf(schedule?.courses));
    // Count the issues live (the stored list can be stale until the draft is next saved); only a Draft has issues.
    const liveIssues = schedule?.status === 'Draft'
        ? (await validateScheduleDetailed(schedule, { ...ctx, allowedHours: allowance.allowedHours, approvedExtraHours })).map(issueToString)
        : [];
    const issueCount = liveIssues.length;
    // Same calculation as the admin directory, so every screen shows one status and blocking step.
    const workflow = await deriveScheduleWorkflow(student, schedule ? { ...schedule, validationIssues: liveIssues } : null);
    ok(res, {
        student: {
            _id: student._id, studentId: student.studentId, fullName: student.fullName, major: student.major,
            semester: student.semester, gpa: student.gpa ?? null, standing: student.standing,
        },
        academicTerm: { _id: term._id, name: term.name },
        advisingReasons: deriveAdvisingReasons(student, ctx.records),
        storedAdvisingReason: student.advisingReason ?? null,
        allowance: {
            baseHours: allowance.baseHours,
            allowedHours: allowance.allowedHours,
            probation: allowance.probation,
            probationReductionPercent: allowance.probation ? PROBATION_REDUCTION_PERCENT : 0,
            ...hours,
        },
        ...hours,
        scheduleStatus: {
            workflowStatus: workflow.workflowStatus,
            hasDraft: Boolean(schedule),
            draftStatus: schedule?.status ?? null,
            courseCount: schedule?.courses?.length || 0,
            validationIssueCount: issueCount,
            blockingStep: workflow.blockingStep,
            updatedAt: schedule?.updatedAt ?? null,
        },
        bachelorProject: bachelorEligibility({ student, records: ctx.records, catalogue: ctx.catalogue }),
        extraHoursRequests: await ExtraHoursRequest.find({
            student: student._id,
            ...(term ? { academicTerm: term._id } : {}),
        })
        .sort({ createdAt: -1 })
        .populate('coordinator', 'fullName email')
        .lean(),
    });
});

// ---------------------------------------------------------------- Req 62
// POST /api/advising-schedules/:studentId/draft   body { academicTermId }
export const createDraft = handle('create the draft schedule', async (req, res) => {
    const { student, term, schedule: existing } = await loadScope(req);
    if (existing) {
        throw new ApiError(409, existing.status === 'Draft' ? 'DRAFT_ALREADY_EXISTS' : 'SCHEDULE_ALREADY_EXISTS',
            existing.status === 'Draft'
                ? 'This student already has a draft schedule for the selected term.'
                : `This student already has a "${existing.status}" schedule for the selected term.`,
            existing.status === 'Draft'
                ? 'Open the existing draft with GET /api/advising-schedules/:studentId/draft instead of creating a new one.'
                : 'A student has one schedule per term. Open it instead of creating another.');
    }
    const base = await loadBase(student, term);
    let created;
    try {
        created = await StudentSchedule.create({
            student: student._id, academicTerm: term._id, status: 'Draft', template: null, groupNumber: '', complete: false, validationIssues: [],
        });
    } catch (error) {
        if (error?.code === 11000) {
            throw new ApiError(409, 'DRAFT_ALREADY_EXISTS', 'A draft for this student and term was created a moment ago.', 'Open the existing draft instead of creating a new one.');
        }
        throw error;
    }
    const schedule = typeof created.toObject === 'function' ? created.toObject() : created;
    await touchWorkflow(student, schedule);
    ok(res, draftView({ student, schedule, ...base }), 201);
});

// GET /api/advising-schedules/:studentId/draft?academicTermId=   (Req 74: reopening restores the saved draft)
export const getDraft = handle('load the draft schedule', async (req, res) => {
    const { student, term, schedule } = await loadScope(req, { needDraft: true });
    const base = await loadBase(student, term);
    ok(res, draftView({ student, schedule, ...base }));
});

// ---------------------------------------------------------------- Req 63
// PUT /api/advising-schedules/:studentId/draft/mandatory   body { academicTermId, courseCodes: [] }
// Adds the listed mandatory courses (additive and idempotent). Removing a mandatory course is the Req 64 flow.
export const putMandatory = handle('select the mandatory courses', async (req, res) => {
    const { student, term, schedule } = await loadScope(req, { needDraft: true, editable: true });
    const { courseCodes } = req.body;
    if (!Array.isArray(courseCodes) || courseCodes.length === 0 || courseCodes.length > MAX_MANDATORY_CODES) {
        throw new ApiError(400, 'INVALID_COURSE_CODES', 'courseCodes must be a non-empty list of mandatory course codes.', `Send between 1 and ${MAX_MANDATORY_CODES} course codes taken from the mandatory courses list.`);
    }
    const requested = [...new Set(courseCodes.map(code => normalizeCode(requireCourseCode(code, 'Every course code'))))];

    const base = await loadBase(student, term);
    const inDraft = draftCodeSet(schedule);
    const candidates = new Map(getMandatoryCourses(base.ctx, inDraft).map(c => [normalizeCode(c.courseCode), c]));
    const toAdd = [];
    for (const code of requested) {
        const candidate = candidates.get(code);
        if (!candidate) {
            throw new ApiError(422, 'NOT_MANDATORY_COURSE', `${code} is not a mandatory course for this student.`, 'Only failed or unattended courses without an approved removal are mandatory. Pick them from the mandatory courses list.');
        }
        if (!candidate.hasPublishedOffering) {
            throw new ApiError(409, 'NO_PUBLISHED_OFFERING', `${candidate.courseCode} cannot be added: ${candidate.noOfferingReason}`, 'Ask the Coordinator to publish an offering for this term, or submit a mandatory course removal request.');
        }
        if (!inDraft.has(code)) toAdd.push(candidate);
    }

    let current = schedule;
    if (toAdd.length) {
        const adding = toAdd.reduce((sum, c) => sum + (c.creditHours || 0), 0);
        const hours = hoursSummary(base.allowance.allowedHours, base.approvedExtraHours, selectedHoursOf(schedule.courses));
        if (hoursOver(hours.selectedHours, hours.approvedExtraHours, hours.allowedHours, adding)) {
            throw creditHoursError(`${toAdd.length} mandatory course${toAdd.length === 1 ? '' : 's'}`, adding, hours, base.allowance.probation);
        }
        const entries = toAdd.map(c => ({ offeringId: c.offeringId, courseCode: c.courseCode, courseName: c.courseName, creditHours: c.creditHours, slots: [], mandatory: true }));
        // Seats and schedule change together or not at all. Offerings are locked in id order to avoid conflicts.
        const updated = await inTransaction(async (session) => {
            for (const entry of [...entries].sort((x, y) => String(x.offeringId).localeCompare(String(y.offeringId)))) {
                await takeSeat(entry.offeringId, entry.courseCode, session);
            }
            const saved = await StudentSchedule.findOneAndUpdate(
                { _id: schedule._id, status: 'Draft', 'courses.courseCode': { $nin: entries.map(e => e.courseCode) } },
                { $push: { courses: { $each: entries } } },
                { new: true, session },
            ).lean();
            if (!saved) {
                throw new ApiError(409, 'DRAFT_CHANGED', 'The draft changed while the courses were being added.', 'Reload the draft and select the mandatory courses again.');
            }
            return saved;
        });
        current = (await refreshValidation(updated, base, student)).schedule;
    }
    ok(res, draftView({ student, schedule: current, ...base }));
});

// ---------------------------------------------------------------- Req 70
// GET /api/advising-schedules/:studentId/eligible-courses?academicTermId=
export const getEligibleCourses = handle('load the eligible courses', async (req, res) => {
    const { student, term, schedule } = await loadScope(req);
    const base = await loadBase(student, term);
    const inDraft = draftCodeSet(schedule);
    const hours = hoursSummary(base.allowance.allowedHours, base.approvedExtraHours, selectedHoursOf(schedule?.courses));
    const courses = listEligibleCourses(base.ctx, inDraft).map(course => ({
        ...course,
        fitsRemainingHours: (course.creditHours || 0) <= hours.remainingHours,
    }));
    const mandatory = mandatoryPanel(base.ctx, schedule);
    ok(res, {
        courses,
        count: courses.length,
        hasDraft: Boolean(schedule),
        mandatoryPendingCodes: mandatory.pendingCodes,
        ...hours,
    });
});

// ---------------------------------------------------------------- Req 71
// POST /api/advising-schedules/:studentId/draft/courses   body { academicTermId, courseCode }
export const addCourse = handle('add the course to the draft', async (req, res) => {
    const { student, term, schedule } = await loadScope(req, { needDraft: true, editable: true });
    const rawCode = requireCourseCode(req.body.courseCode);
    const code = normalizeCode(rawCode);
    const base = await loadBase(student, term);
    const { ctx } = base;

    const inDraft = draftCodeSet(schedule);
    const course = ctx.courseByCode.get(code);
    if (!course) {
        throw new ApiError(404, 'COURSE_NOT_FOUND', `No course with code "${rawCode}" exists in the catalogue.`, 'Pick the course from the eligible courses list.');
    }
    if (inDraft.has(code)) {
        throw new ApiError(409, 'COURSE_ALREADY_IN_DRAFT', `${course.code} is already in the draft.`, 'Pick a course that is not in the draft yet.');
    }
    const eligibility = evaluateCourseEligibility(course, ctx, inDraft);
    if (!eligibility.eligible) {
        throw new ApiError(eligibility.code === 'MANDATORY_COURSE' ? 409 : 422, eligibility.code,
            eligibility.reason, eligibility.hint);
    }
    const mandatory = mandatoryPanel(ctx, schedule);
    if (!mandatory.allSelected) {
        throw new ApiError(409, 'MANDATORY_COURSES_PENDING',
            `Mandatory courses must be selected first. Still missing: ${mandatory.pendingCodes.join(', ')}.`,
            'Select the mandatory courses in the mandatory step, then add other courses.');
    }

    const creditHours = resolveCreditHours(course);
    const hours = hoursSummary(base.allowance.allowedHours, base.approvedExtraHours, selectedHoursOf(schedule.courses));
    if (hoursOver(hours.selectedHours, hours.approvedExtraHours, hours.allowedHours, creditHours || 0)) {
        throw creditHoursError(course.code, creditHours || 0, hours, base.allowance.probation);
    }

    const updated = await inTransaction(async (session) => {
        await takeSeat(eligibility.offering._id, course.code, session);
        const saved = await StudentSchedule.findOneAndUpdate(
            { _id: schedule._id, status: 'Draft', 'courses.courseCode': { $ne: course.code } },
            { $push: { courses: { offeringId: eligibility.offering._id, courseCode: course.code, courseName: course.name, creditHours, mandatory: false, slots: [] } } },
            { new: true, session },
        ).lean();
        if (!saved) {
            throw new ApiError(409, 'DRAFT_CHANGED', 'The draft changed while the course was being added.', 'Reload the draft and try adding the course again.');
        }
        return saved;
    });
    const { schedule: stored } = await refreshValidation(updated, base, student);
    ok(res, draftView({ student, schedule: stored, ...base }), 201);
});

// ---------------------------------------------------------------- Req 72
// DELETE /api/advising-schedules/:studentId/draft/courses/:courseCode?academicTermId=
export const removeCourse = handle('remove the course from the draft', async (req, res) => {
    const { student, term, schedule } = await loadScope(req, { needDraft: true, editable: true });
    const rawCode = requireCourseCode(req.params.courseCode);
    const code = normalizeCode(rawCode);
    const entry = (schedule.courses || []).find(course => normalizeCode(course.courseCode) === code);
    if (!entry) {
        throw new ApiError(404, 'COURSE_NOT_IN_DRAFT', `${rawCode} is not in this draft.`, 'Refresh the draft to see its current courses.');
    }
    if (entry.extraHoursRequest) {
        throw new ApiError(409, 'EXTRA_HOURS_COURSE_LOCKED', `${entry.courseCode} was paid for or deferred through an extra-hours request, so it cannot be removed here.`,
            'This course was paid for or deferred through an extra-hours request and can only be removed by a refund or cancellation.');
    }
    const base = await loadBase(student, term);
    const isMandatory = entry.mandatory === true
        || getMandatoryCourses(base.ctx, new Set()).some(c => normalizeCode(c.courseCode) === code);
    if (isMandatory) {
        throw new ApiError(409, 'MANDATORY_COURSE_CANNOT_BE_REMOVED', `${entry.courseCode} is a mandatory course and cannot be removed here.`,
            'Submit a mandatory course removal request instead. It must be approved before the course can leave the schedule.');
    }

    // Release the slots, drop the course and give the offering seat back in one transaction.
    const updated = await inTransaction(async (session) => {
        // Frees the seats of the course's slots first (slot module), then the course leaves the draft.
        await releaseCourseSlots(schedule._id, entry.courseCode, session);
        const saved = await StudentSchedule.findOneAndUpdate(
            { _id: schedule._id, status: 'Draft' },
            { $pull: { courses: { courseCode: entry.courseCode, mandatory: { $ne: true }, extraHoursRequest: null } } },
            { new: true, session },
        ).lean();
        if (!saved) {
            throw new ApiError(409, 'DRAFT_CHANGED', 'The draft changed while the course was being removed.', 'Reload the draft and try again.');
        }
        await releaseSeat(entry.offeringId, entry.courseCode, session);
        return saved;
    });
    const { schedule: stored } = await refreshValidation(updated, base, student);
    ok(res, draftView({ student, schedule: stored, ...base }));
});

// ---------------------------------------------------------------- Req 74
// PATCH /api/advising-schedules/:studentId/draft   body { academicTermId }   (save as draft, continue later)
export const saveDraft = handle('save the draft schedule', async (req, res) => {
    const { student, term, schedule } = await loadScope(req, { needDraft: true, editable: true });
    const base = await loadBase(student, term);
    const { schedule: stored, detailed } = await refreshValidation(schedule, base, student);
    ok(res, {
        ...draftView({ student, schedule: stored, ...base }),
        saved: true,
        savedAt: new Date().toISOString(),
        validation: { valid: detailed.length === 0, issueCount: detailed.length },
    });
});

// ---------------------------------------------------------------- Req 79
// GET /api/advising-schedules/:studentId/draft/validation?academicTermId=
export const getValidation = handle('validate the draft schedule', async (req, res) => {
    const { student, term, schedule } = await loadScope(req, { needDraft: true });
    const base = await loadBase(student, term);
    const detailed = await validateScheduleDetailed(schedule, { ...base.ctx, allowedHours: base.allowance.allowedHours, approvedExtraHours: base.approvedExtraHours });
    const hours = hoursSummary(base.allowance.allowedHours, base.approvedExtraHours, selectedHoursOf(schedule.courses));
    ok(res, {
        valid: detailed.length === 0,
        issueCount: detailed.length,
        issues: detailed.map(issueToString),
        detailedIssues: detailed,
        groups: groupIssues(detailed),
        ...hours,
    });
});
