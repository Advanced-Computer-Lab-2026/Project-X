// Lecture, tutorial and lab slots of the courses in an advising student's draft schedule (FR75-78).
// The draft and its courses[] belong to the planning FRs (62, 71, 72); this file only touches
// courses[i].slots and each offering slot's enrolledCount.
import mongoose from 'mongoose';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { requireRule, assertNoClashes, DAYS } from './schedulingRules.js';

const normalizeCode = (code = '') => String(code).replace(/\s+/g, '').toUpperCase();

// One component is one weekly meeting of a type, for example the second lecture of the week.
export const componentKey = (slot) => `${slot.type}:${slot.meetingNumber ?? 1}`;
export const componentLabel = (slot) => `${slot.type} ${slot.meetingNumber ?? 1}`;

// Meetings of the same kind follow each other in the week: Lecture 1 comes before Lecture 2, Tutorial 1 before
// Tutorial 2, Lab 1 before Lab 2, and so on.
const weekPosition = (slot) => `${String(DAYS.indexOf(slot.day) + 1).padStart(2, '0')} ${slot.startTime || String(slot.period ?? '').padStart(2, '0')}`;
export function assertMeetingOrder(slots) {
    const byType = new Map();
    for (const slot of slots) {
        if (!DAYS.includes(slot.day)) continue;
        byType.set(slot.type, [...(byType.get(slot.type) || []), slot]);
    }
    for (const meetings of byType.values()) {
        meetings.sort((a, b) => (a.meetingNumber ?? 1) - (b.meetingNumber ?? 1));
        for (let i = 1; i < meetings.length; i += 1) {
            requireRule(weekPosition(meetings[i - 1]) < weekPosition(meetings[i]),
                `${componentLabel(meetings[i])} must be after ${componentLabel(meetings[i - 1])} in the week.`, 409,
                `Choose a ${componentLabel(meetings[i])} slot that starts later in the week.`);
        }
    }
}

// Every seat change runs in a transaction: two people saving at the same moment conflict,
// MongoDB retries the later one, and it then sees the updated seat count.
export async function inTransaction(work) {
    const session = await mongoose.startSession();
    try {
        let result;
        await session.withTransaction(async () => { result = await work(session); });
        return result;
    } finally {
        await session.endSession();
    }
}

export function assertEditable(schedule) {
    requireRule(schedule.status === 'Draft', `This schedule is ${schedule.status}, so its slots cannot be changed.`, 409,
        'Only a Draft schedule can be edited. A processed schedule has to be reopened first.');
}

export function findCourse(schedule, courseCode) {
    const course = schedule.courses.find((item) => normalizeCode(item.courseCode) === normalizeCode(courseCode));
    requireRule(course, `${courseCode} is not in this draft schedule.`, 404, 'Add the course to the draft first, then choose its slots.');
    return course;
}

export async function loadOffering(schedule, course, session = null) {
    const offering = await CourseOffering.findById(course.offeringId).session(session);
    requireRule(offering && String(offering.academicTerm) === String(schedule.academicTerm),
        `The offering of ${course.courseCode} for this term no longer exists.`, 409,
        'Remove the course from the draft and add it again from the published offerings.');
    return offering;
}

const otherAssignedSlots = (schedule, exceptCourse) => schedule.courses
    .filter((item) => item !== exceptCourse)
    .flatMap((item) => item.slots.map((slot) => ({ ...(slot.toObject ? slot.toObject() : slot), courseCode: item.courseCode })));

const clashMessage = (candidate, others) => {
    for (const other of others) {
        try { assertNoClashes([other, candidate]); } catch (error) { return error.message; }
    }
    return '';
};

const slotView = (slot) => ({
    _id: slot._id, type: slot.type, meetingNumber: slot.meetingNumber ?? 1, group: slot.group,
    day: slot.day, period: slot.period, startTime: slot.startTime, endTime: slot.endTime,
    location: slot.location, instructor: slot.instructor,
});

// FR75: every slot of the course offering with its remaining capacity, and whether it can be chosen now.
// When the slot's meeting is already filled, replacesSlotId names the assigned slot it would replace (FR77).
export function slotOptions(schedule, course, offering) {
    const allAssigned = otherAssignedSlots(schedule, null);
    return [...offering.scheduleSlots]
        .sort((a, b) => a.type.localeCompare(b.type) || (a.meetingNumber ?? 1) - (b.meetingNumber ?? 1) || String(a.group).localeCompare(String(b.group), undefined, { numeric: true }))
        .map((slot) => {
            const remainingCapacity = Math.max(0, slot.capacity - (slot.enrolledCount || 0));
            const assigned = course.slots.some((item) => String(item.slotId) === String(slot._id));
            const replaced = assigned ? null : course.slots.find((item) => componentKey(item) === componentKey(slot));
            const others = allAssigned.filter((item) => !replaced || String(item.slotId) !== String(replaced.slotId));
            let blockedReason = '';
            if (assigned) blockedReason = 'Already assigned.';
            else if (!remainingCapacity) blockedReason = 'No remaining seats.';
            else blockedReason = clashMessage({ ...slotView(slot), courseCode: course.courseCode }, others);
            return { ...slotView(slot), capacity: slot.capacity, remainingCapacity, assigned, replacesSlotId: replaced ? replaced.slotId : null, blockedReason };
        });
}

// The components the offering timetable needs, so the client can show what is still missing.
export function requiredComponents(offering) {
    const seen = new Map();
    for (const slot of offering?.scheduleSlots || []) if (!seen.has(componentKey(slot))) seen.set(componentKey(slot), componentLabel(slot));
    return [...seen.entries()].map(([key, label]) => ({ key, label }));
}

// FR76: assign one or more slots of one course. Each slot takes one seat.
export async function assignSlots(scheduleId, courseCode, slotIds) {
    requireRule(Array.isArray(slotIds) && slotIds.length > 0 && slotIds.every((id) => mongoose.isValidObjectId(id)),
        'Choose at least one slot to assign.', 400, 'Pick a lecture, tutorial or lab slot from the list, then assign it.');
    requireRule(new Set(slotIds.map(String)).size === slotIds.length, 'The same slot was chosen twice.', 400, 'Choose each slot only once, then assign again.');
    return inTransaction(async (session) => {
        const schedule = await StudentSchedule.findById(scheduleId).session(session);
        requireRule(schedule, 'The draft schedule no longer exists.', 404, 'Go back to the student and open the schedule again.');
        assertEditable(schedule);
        const course = findCourse(schedule, courseCode);
        const offering = await loadOffering(schedule, course, session);
        requireRule(offering.status === 'Open', `The ${course.courseCode} offering is not published.`, 409,
            'Ask the Administrator to publish the offering, or remove the course from the draft.');

        const filled = new Set(course.slots.map(componentKey));
        const chosen = slotIds.map((id) => {
            const slot = offering.scheduleSlots.id(id);
            requireRule(slot, `A chosen slot no longer exists in ${course.courseCode}.`, 409, 'Refresh the slot list and choose again.');
            requireRule(!filled.has(componentKey(slot)), `${componentLabel(slot)} of ${course.courseCode} is already assigned.`, 409,
                'Change the assigned slot instead, or remove it first.');
            filled.add(componentKey(slot));
            requireRule((slot.enrolledCount || 0) < slot.capacity, `${componentLabel(slot)} group ${slot.group} of ${course.courseCode} has no remaining seats.`, 409,
                'Choose another group with remaining capacity.');
            return slot;
        });

        const added = chosen.map((slot) => ({
            slotId: slot._id, type: slot.type, meetingNumber: slot.meetingNumber ?? 1, group: slot.group, day: slot.day,
            period: slot.period, startTime: slot.startTime, endTime: slot.endTime, location: slot.location,
        }));
        assertNoClashes([...otherAssignedSlots(schedule, null), ...added.map((slot) => ({ ...slot, courseCode: course.courseCode }))]);
        assertMeetingOrder([...course.slots.map((slot) => (slot.toObject ? slot.toObject() : slot)), ...added]);

        for (const slot of chosen) slot.enrolledCount = (slot.enrolledCount || 0) + 1;
        await offering.save({ session });
        course.slots.push(...added);
        await schedule.save({ session });
        return schedule;
    });
}

// FR78: remove one assigned slot and give its seat back.
export async function removeSlot(scheduleId, courseCode, slotId) {
    return inTransaction(async (session) => {
        const schedule = await StudentSchedule.findById(scheduleId).session(session);
        requireRule(schedule, 'The draft schedule no longer exists.', 404, 'Go back to the student and open the schedule again.');
        assertEditable(schedule);
        const course = findCourse(schedule, courseCode);
        const assigned = course.slots.find((slot) => String(slot.slotId) === String(slotId));
        requireRule(assigned, `This slot is not assigned to ${course.courseCode}.`, 404, 'Refresh the schedule; it may have been removed already.');
        await releaseSeats(schedule, course, [assigned], session);
        course.slots.pull(assigned._id);
        await schedule.save({ session });
        return schedule;
    });
}

// FR77: replace an assigned slot with another slot of the same meeting, moving the seat in one step.
export async function changeSlot(scheduleId, courseCode, slotId, newSlotId) {
    requireRule(mongoose.isValidObjectId(newSlotId), 'Choose the new slot.', 400, 'Pick a slot of the same meeting from the list.');
    requireRule(String(slotId) !== String(newSlotId), 'The new slot is the one already assigned.', 400, 'Pick a different group or time.');
    return inTransaction(async (session) => {
        const schedule = await StudentSchedule.findById(scheduleId).session(session);
        requireRule(schedule, 'The draft schedule no longer exists.', 404, 'Go back to the student and open the schedule again.');
        assertEditable(schedule);
        const course = findCourse(schedule, courseCode);
        const assigned = course.slots.find((slot) => String(slot.slotId) === String(slotId));
        requireRule(assigned, `This slot is not assigned to ${course.courseCode}.`, 404, 'Refresh the schedule; it may have been changed already.');
        const offering = await loadOffering(schedule, course, session);
        requireRule(offering.status === 'Open', `The ${course.courseCode} offering is not published.`, 409,
            'Ask the Administrator to publish the offering, or remove the course from the draft.');
        const slot = offering.scheduleSlots.id(newSlotId);
        requireRule(slot, `The new slot no longer exists in ${course.courseCode}.`, 409, 'Refresh the slot list and choose again.');
        requireRule(componentKey(slot) === componentKey(assigned), `Choose another ${componentLabel(assigned)} slot to replace ${componentLabel(assigned)}.`, 409,
            'A slot can only be changed for another slot of the same meeting.');
        requireRule((slot.enrolledCount || 0) < slot.capacity, `${componentLabel(slot)} group ${slot.group} of ${course.courseCode} has no remaining seats.`, 409,
            'Choose another group with remaining capacity.');
        const replacement = {
            slotId: slot._id, type: slot.type, meetingNumber: slot.meetingNumber ?? 1, group: slot.group, day: slot.day,
            period: slot.period, startTime: slot.startTime, endTime: slot.endTime, location: slot.location,
        };
        assertNoClashes([...otherAssignedSlots(schedule, null).filter((item) => String(item.slotId) !== String(slotId)),
            { ...replacement, courseCode: course.courseCode }]);

        assertMeetingOrder([...course.slots.filter((item) => String(item.slotId) !== String(slotId)).map((item) => (item.toObject ? item.toObject() : item)), replacement]);

        const old = offering.scheduleSlots.id(slotId);
        if (old) old.enrolledCount = Math.max(0, (old.enrolledCount || 0) - 1);
        slot.enrolledCount = (slot.enrolledCount || 0) + 1;
        await offering.save({ session });
        assigned.set(replacement);
        await schedule.save({ session });
        return schedule;
    });
}

async function releaseSeats(schedule, course, slots, session) {
    const offering = await CourseOffering.findById(course.offeringId).session(session);
    if (!offering) return; // A deleted offering has no seats left to give back.
    for (const assigned of slots) {
        const slot = offering.scheduleSlots.id(assigned.slotId);
        if (slot) slot.enrolledCount = Math.max(0, (slot.enrolledCount || 0) - 1);
    }
    await offering.save({ session });
}

// For FR72 (remove a course from the draft): call this first so the course's slot seats are freed.
// Pass the session when calling from inside another transaction.
export async function releaseCourseSlots(scheduleId, courseCode, session = null) {
    const work = async (activeSession) => {
        const schedule = await StudentSchedule.findById(scheduleId).session(activeSession);
        requireRule(schedule, 'The draft schedule no longer exists.', 404);
        assertEditable(schedule);
        const course = findCourse(schedule, courseCode);
        if (!course.slots.length) return schedule;
        await releaseSeats(schedule, course, course.slots, activeSession);
        course.slots = [];
        await schedule.save({ session: activeSession });
        return schedule;
    };
    return session ? work(session) : inTransaction(work);
}
