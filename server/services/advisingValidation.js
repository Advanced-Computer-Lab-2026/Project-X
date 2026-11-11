// Req 79: every validation issue of an advising draft schedule, before it is processed.
//
// validateSchedule(schedule) -> Promise<string[]> is the contract shared with the slot/processing module:
// [] means valid, and each string is self-explanatory and says how to fix the problem.
// validateScheduleDetailed(schedule) returns the same issues as { code, severity, courseCode, message, hint }
// so the UI can group them; validateSchedule is just that list mapped to "message hint" strings.
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { assertNoClashes } from './schedulingRules.js';
import { componentKey, componentLabel, requiredComponents } from './advisingSlots.js';
import { calculateAllowance, getEffectiveExtraHours, selectedHoursOf, normalizeCode } from './advisingAllowance.js';
import { loadAdvisingContext, getMandatoryCourses } from './advisingEligibility.js';

// Display order and labels of the issue groups.
export const ISSUE_GROUPS = [
    { code: 'MISSING_MANDATORY', label: 'Missing mandatory courses' },
    { code: 'OFFERING_UNPUBLISHED', label: 'Unpublished offerings' },
    { code: 'PREREQUISITE_NOT_MET', label: 'Prerequisites' },
    { code: 'MISSING_SLOT', label: 'Missing lecture, tutorial or lab slots' },
    { code: 'EXTRA_SLOT', label: 'Too many slots' },
    { code: 'SLOT_NOT_FOUND', label: 'Slots that no longer exist' },
    { code: 'TIMETABLE_CLASH', label: 'Timetable clashes' },
    { code: 'CAPACITY_EXCEEDED', label: 'Capacity' },
    { code: 'CREDIT_HOURS_EXCEEDED', label: 'Credit hours' },
    { code: 'CREDIT_HOURS_UNKNOWN', label: 'Unknown credit hours' },
    { code: 'NO_COURSES', label: 'Empty schedule' },
    { code: 'CONTEXT_MISSING', label: 'Schedule data' },
];

export const issueToString = (issue) => `${issue.message} ${issue.hint}`.trim();

// Groups detailed issues for display: [{ code, label, count, issues }] in a fixed order, empty groups left out.
export function groupIssues(issues) {
    return ISSUE_GROUPS
        .map(group => {
            const members = issues.filter(issue => issue.code === group.code);
            return { code: group.code, label: group.label, count: members.length, issues: members };
        })
        .filter(group => group.count > 0);
}

const plain = (slot) => (slot?.toObject ? slot.toObject() : slot);
const describe = (slot) => `${String(slot.type || 'slot').toLowerCase()}, ${slot.day}${slot.startTime && slot.endTime ? ` ${slot.startTime}-${slot.endTime}` : slot.period ? ` period ${slot.period}` : ''}`;

// `context` is optional: pass an advising context from loadAdvisingContext (plus optional allowedHours /
// approvedExtraHours) to avoid reloading data when the caller already has it.
export async function validateScheduleDetailed(schedule, context = null) {
    const issues = [];
    const add = (code, courseCode, message, hint) => issues.push({ code, severity: 'error', courseCode: courseCode ?? null, message, hint });

    let ctx = context;
    if (!ctx) {
        const studentId = schedule?.student?._id ?? schedule?.student;
        const termId = schedule?.academicTerm?._id ?? schedule?.academicTerm;
        const [student, term] = await Promise.all([Student.findById(studentId).lean(), AcademicTerm.findById(termId).lean()]);
        if (!student || !term) {
            add('CONTEXT_MISSING', null,
                !student ? 'The student of this schedule could not be found.' : 'The academic term of this schedule could not be found.',
                'Reload the page. If it keeps happening, ask the Coordinator to check the student and term records.');
            return issues;
        }
        ctx = await loadAdvisingContext({ student, term });
    }
    const { student } = ctx;
    const courses = schedule.courses || [];
    const draftCodes = new Set(courses.map(course => normalizeCode(course.courseCode)));

    if (!courses.length) {
        add('NO_COURSES', null, 'The schedule has no courses.', 'Add the student\'s mandatory courses first, then any other eligible courses.');
    }

    // Missing mandatory courses.
    for (const mandatory of getMandatoryCourses(ctx, draftCodes)) {
        if (mandatory.selected) continue;
        if (mandatory.hasPublishedOffering) {
            add('MISSING_MANDATORY', mandatory.courseCode,
                `${mandatory.courseCode} is mandatory (${mandatory.status}) but is not in the schedule.`,
                'Add it in the mandatory courses step.');
        } else {
            add('MISSING_MANDATORY', mandatory.courseCode,
                `${mandatory.courseCode} is mandatory (${mandatory.status}) but cannot be added: ${mandatory.noOfferingReason}`,
                'Ask the Coordinator to publish an offering for this term, or submit a mandatory course removal request.');
        }
    }

    const assigned = [];
    for (const entry of courses) {
        const code = entry.courseCode;
        const course = ctx.courseByCode.get(normalizeCode(code));
        const offering = ctx.offeringsById.get(String(entry.offeringId));

        // Unpublished or missing offering.
        if (!offering) {
            add('OFFERING_UNPUBLISHED', code, `${code} has no offering in this term any more.`, 'Remove the course from the schedule, or ask the Coordinator to restore its offering.');
        } else if (offering.status !== 'Open') {
            add('OFFERING_UNPUBLISHED', code, `The offering of ${code} is ${offering.status}, not published.`, 'Ask the Coordinator to publish the offering, or remove the course from the schedule.');
        }

        // Prerequisites.
        const missing = (course?.prerequisites || []).map(normalizeCode).filter(p => p && !ctx.passed.has(p));
        if (missing.length) {
            add('PREREQUISITE_NOT_MET', code, `${code} requires ${missing.join(', ')}, which the student has not passed.`, `Remove ${code} from the schedule, or have the student pass ${missing.join(', ')} first.`);
        }

        // Credit hours that cannot be counted.
        if (!(Number(entry.creditHours) > 0)) {
            add('CREDIT_HOURS_UNKNOWN', code, `${code} has no known credit hours, so it counts as 0 h.`, 'Ask the Coordinator to set its credit hours.');
        }

        // Required lecture / tutorial / lab components: the offering timetable decides them (same helpers as the slot module).
        const chosenSlots = (entry.slots || []).map(plain);
        for (const slot of chosenSlots) assigned.push({ ...slot, courseCode: code });
        if (!offering) continue;
        const offeringSlots = offering.scheduleSlots || [];
        const filledCounts = new Map();
        for (const slot of chosenSlots) filledCounts.set(componentKey(slot), (filledCounts.get(componentKey(slot)) || 0) + 1);
        for (const { key, label } of requiredComponents(offering)) {
            if (!filledCounts.has(key)) {
                add('MISSING_SLOT', code, `${code} has no ${label} slot assigned.`, `Assign a ${label} slot before marking the schedule ready.`);
            } else if (filledCounts.get(key) > 1) {
                add('EXTRA_SLOT', code, `${code} has ${filledCounts.get(key)} ${label} slots but only 1 is required.`, `Remove the extra ${label} slots so only one remains.`);
            }
        }

        // Assigned slots must still exist and have seats.
        for (const slot of chosenSlots) {
            const live = offeringSlots.find(s => String(s._id) === String(slot.slotId));
            if (!live) {
                add('SLOT_NOT_FOUND', code, `The ${componentLabel(slot)} slot of ${code} (${describe(slot)}) no longer exists in the offering.`, `Choose another ${componentLabel(slot)} slot for ${code}.`);
            // The seat of this student is already counted in enrolledCount, so only an overflow is a problem.
            } else if (Number(live.enrolledCount) > Number(live.capacity)) {
                add('CAPACITY_EXCEEDED', code, `The ${componentLabel(slot)} slot of ${code} (${describe(slot)}) is over capacity (${live.enrolledCount} enrolled, capacity ${live.capacity}).`, `Move ${code} to a ${componentLabel(slot)} slot that still has free seats.`);
            }
        }
    }

    // Timetable clashes between every pair of assigned slots, detected with the shared assertNoClashes rule.
    for (let i = 0; i < assigned.length; i++) {
        for (let j = i + 1; j < assigned.length; j++) {
            try {
                assertNoClashes([assigned[j], assigned[i]]);
            } catch (error) {
                if (!String(error.message).startsWith('Timetable clash')) continue; // slots without day/room/times cannot be compared
                const a = assigned[i], b = assigned[j];
                add('TIMETABLE_CLASH', a.courseCode,
                    `${a.courseCode} (${describe(a)}) clashes with ${b.courseCode} (${describe(b)}).`,
                    `Change the slot of ${a.courseCode} or ${b.courseCode} so they do not overlap.`);
            }
        }
    }

    // Allowed + approved extra credit hours.
    const allowedHours = context?.allowedHours ?? calculateAllowance(student).allowedHours ?? 0;
    const extraHours = context?.approvedExtraHours ?? await getEffectiveExtraHours(student, ctx.termId);
    const selectedHours = selectedHoursOf(courses);
    if (selectedHours > allowedHours + extraHours) {
        const over = selectedHours - allowedHours - extraHours;
        const optional = courses.filter(course => !course.mandatory);
        add('CREDIT_HOURS_EXCEEDED', null,
            `The schedule has ${selectedHours} h but only ${allowedHours} h are allowed${extraHours ? ` plus ${extraHours} h approved extra` : ' and no extra hours are approved'}.`,
            optional.length
                ? `Remove at least ${over} h of non-mandatory courses, or request extra hours.`
                : 'Request extra hours, or submit a mandatory course removal request.');
    }
    return issues;
}

export async function validateSchedule(schedule) {
    return (await validateScheduleDetailed(schedule)).map(issueToString);
}
