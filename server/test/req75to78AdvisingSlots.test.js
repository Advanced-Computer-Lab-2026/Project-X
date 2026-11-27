// FR75-78: lecture, tutorial and lab slots of the courses in an advising student's draft schedule.
//   FR75 slotOptions / requiredComponents  FR76 assignSlots  FR77 changeSlot  FR78 removeSlot (+ releaseCourseSlots for FR72)
// Database reads are mocked through model statics; saves run the real schema validation but write nothing.
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import {
  slotOptions, requiredComponents, assignSlots, changeSlot, removeSlot, releaseCourseSlots,
} from '../services/advisingSlots.js';

afterEach(() => mock.restoreAll());

const oid = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const STUDENT_ID = oid(1);
const TERM_ID = oid(2);
const OFFERING_ID = oid(3);
const S = { L1: oid(10), L2: oid(11), LFULL: oid(12), T1: oid(13), TCLASH: oid(14), B1: oid(15), GONE: oid(99) };

const query = (value) => {
  const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, session: () => q, then: (ok, ko) => Promise.resolve(value).then(ok, ko) };
  return q;
};

// Offering timetable: Lecture 1 (3 groups, one full), Tutorial 1 (one clashing with Lecture 1 G1) and Lab 1.
const timetable = () => [
  { _id: S.L1, type: 'Lecture', meetingNumber: 1, group: '1', day: 'Sunday', period: 1, startTime: '08:30', endTime: '10:00', location: 'H1', capacity: 30, enrolledCount: 1 },
  { _id: S.L2, type: 'Lecture', meetingNumber: 1, group: '2', day: 'Tuesday', period: 1, startTime: '08:30', endTime: '10:00', location: 'H2', capacity: 30, enrolledCount: 0 },
  { _id: S.LFULL, type: 'Lecture', meetingNumber: 1, group: '3', day: 'Wednesday', period: 1, startTime: '08:30', endTime: '10:00', location: 'H3', capacity: 2, enrolledCount: 2 },
  { _id: S.T1, type: 'Tutorial', meetingNumber: 1, group: '1', day: 'Monday', period: 2, startTime: '10:15', endTime: '11:45', location: 'C7.01', capacity: 25, enrolledCount: 0 },
  { _id: S.TCLASH, type: 'Tutorial', meetingNumber: 1, group: '2', day: 'Sunday', period: 1, startTime: '09:00', endTime: '10:30', location: 'C7.02', capacity: 25, enrolledCount: 0 },
  { _id: S.B1, type: 'Lab', meetingNumber: 1, group: '1', day: 'Thursday', period: 3, startTime: '13:45', endTime: '15:15', location: 'B1.01', capacity: 20, enrolledCount: 0 },
];
const asAssigned = (id) => {
  const { _id, capacity, enrolledCount, ...rest } = timetable().find((slot) => String(slot._id) === String(id));
  return { slotId: _id, ...rest };
};

// `assignedIds` are the slots the draft course already holds. `otherCourseSlots` belong to a second course in the draft.
function setup({ status = 'Draft', assignedIds = [], offeringStatus = 'Open', otherCourseSlots = [] } = {}) {
  const schedule = new StudentSchedule({
    student: STUDENT_ID, academicTerm: TERM_ID, status, complete: false, validationIssues: [],
    courses: [
      { offeringId: OFFERING_ID, courseCode: 'CSEN501', courseName: 'Databases', creditHours: 4, slots: assignedIds.map(asAssigned) },
      ...(otherCourseSlots.length ? [{ offeringId: oid(4), courseCode: 'MATH401', courseName: 'Maths', creditHours: 3, slots: otherCourseSlots }] : []),
    ],
  });
  const offering = new CourseOffering({ _id: OFFERING_ID, academicTerm: TERM_ID, status: offeringStatus, scheduleSlots: timetable() });
  const scheduleSaves = [];
  const offeringSaves = [];
  schedule.save = async () => { await schedule.validate(); scheduleSaves.push(schedule.toObject()); return schedule; };
  offering.save = async () => { offeringSaves.push(offering.scheduleSlots.map((slot) => slot.enrolledCount)); return offering; };

  mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} }));
  mock.method(StudentSchedule, 'findById', (id) => query(String(id) === String(schedule._id) ? schedule : null));
  mock.method(CourseOffering, 'findById', (id) => query(String(id) === String(OFFERING_ID) ? offering : null));
  const seats = (id) => offering.scheduleSlots.id(id).enrolledCount;
  const course = () => schedule.courses[0];
  return { schedule, offering, scheduleSaves, offeringSaves, seats, course };
}

const refused = (status, message) => (error) => {
  assert.equal(error.status, status, `expected status ${status} but got ${error.status}: ${error.message}`);
  if (message) assert.match(error.message, message);
  assert.ok(error.hint, 'every refusal carries a hint that says what to do');
  return true;
};

// ------------------------------------------------------------------ FR75: slot options
test('FR75: every slot of the offering is listed with its remaining seats, sorted by component and group', () => {
  const { schedule, offering, course } = setup();
  const options = slotOptions(schedule, course(), offering);
  assert.equal(options.length, 6);
  assert.deepEqual(options.map((option) => `${option.type}:${option.group}`), ['Lab:1', 'Lecture:1', 'Lecture:2', 'Lecture:3', 'Tutorial:1', 'Tutorial:2']);
  const lecture1 = options.find((option) => String(option._id) === String(S.L1));
  assert.equal(lecture1.remainingCapacity, 29);
  assert.equal(lecture1.capacity, 30);
  assert.equal(lecture1.blockedReason, '');
  assert.deepEqual([lecture1.day, lecture1.startTime, lecture1.endTime, lecture1.location], ['Sunday', '08:30', '10:00', 'H1']);
});

test('FR75: a full slot, an assigned slot and a clashing slot are marked with the reason they cannot be chosen', () => {
  const other = [{ slotId: oid(50), type: 'Lecture', meetingNumber: 1, group: '1', day: 'Sunday', period: 1, startTime: '09:00', endTime: '10:30', location: 'M1' }];
  const { schedule, offering, course } = setup({ assignedIds: [S.L2], otherCourseSlots: other });
  const options = slotOptions(schedule, course(), offering);
  const by = (id) => options.find((option) => String(option._id) === String(id));
  assert.equal(by(S.LFULL).blockedReason, 'No remaining seats.');
  assert.equal(by(S.LFULL).remainingCapacity, 0);
  assert.equal(by(S.L2).blockedReason, 'Already assigned.');
  assert.equal(by(S.L2).assigned, true);
  assert.match(by(S.TCLASH).blockedReason, /Timetable clash on Sunday/);
  assert.equal(by(S.T1).blockedReason, '');
});

test('FR75: a slot of an already filled meeting names the assigned slot it would replace', () => {
  const { schedule, offering, course } = setup({ assignedIds: [S.L1] });
  const options = slotOptions(schedule, course(), offering);
  const lecture2 = options.find((option) => String(option._id) === String(S.L2));
  assert.equal(String(lecture2.replacesSlotId), String(S.L1));
  const tutorial = options.find((option) => String(option._id) === String(S.T1));
  assert.equal(tutorial.replacesSlotId, null);
});

test('FR75: the required components are the distinct weekly meetings of the offering', () => {
  const { offering } = setup();
  assert.deepEqual(requiredComponents(offering).map((item) => item.label), ['Lecture 1', 'Tutorial 1', 'Lab 1']);
  assert.deepEqual(requiredComponents(null), []);
});

// ------------------------------------------------------------------ FR76: assign
test('FR76: assigning a slot stores it on the course and takes exactly one seat', async () => {
  const ctx = setup();
  await assignSlots(ctx.schedule._id, 'CSEN501', [String(S.L2)]);
  assert.equal(ctx.course().slots.length, 1);
  assert.equal(String(ctx.course().slots[0].slotId), String(S.L2));
  assert.deepEqual([ctx.course().slots[0].group, ctx.course().slots[0].day], ['2', 'Tuesday']);
  assert.equal(ctx.seats(S.L2), 1);
  assert.equal(ctx.seats(S.L1), 1, 'other slots keep their seat counts');
  assert.equal(ctx.scheduleSaves.length, 1);
  assert.equal(ctx.offeringSaves.length, 1);
});

test('FR76: lecture, tutorial and lab can be assigned in one call and each takes one seat', async () => {
  const ctx = setup();
  await assignSlots(ctx.schedule._id, 'CSEN501', [String(S.L2), String(S.T1), String(S.B1)]);
  assert.deepEqual(ctx.course().slots.map((slot) => slot.type).sort(), ['Lab', 'Lecture', 'Tutorial']);
  assert.deepEqual([ctx.seats(S.L2), ctx.seats(S.T1), ctx.seats(S.B1)], [1, 1, 1]);
});

test('FR76: the course code is matched ignoring spaces and case ("csen 501")', async () => {
  const ctx = setup();
  await assignSlots(ctx.schedule._id, 'csen 501', [String(S.T1)]);
  assert.equal(ctx.course().slots.length, 1);
});

test('FR76: a second slot of a meeting that already has one is refused and takes no seat', async () => {
  const ctx = setup({ assignedIds: [S.L1] });
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(S.L2)]), refused(409, /Lecture 1 of CSEN501 is already assigned/));
  assert.equal(ctx.seats(S.L2), 0);
  assert.equal(ctx.scheduleSaves.length + ctx.offeringSaves.length, 0);
});

test('FR76: two slots of the same meeting in one request are refused', async () => {
  const ctx = setup();
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(S.L1), String(S.L2)]), refused(409, /already assigned/));
  assert.equal(ctx.offeringSaves.length, 0);
});

test('FR76: a slot group with no remaining seats is refused with a hint to pick another group', async () => {
  const ctx = setup();
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(S.LFULL)]), refused(409, /no remaining seats/));
  assert.equal(ctx.seats(S.LFULL), 2, 'a refused assignment never changes the seat count');
  assert.equal(ctx.offeringSaves.length, 0);
});

test('FR76: a slot that clashes with another assigned slot is refused', async () => {
  const ctx = setup({ assignedIds: [S.L1] });
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(S.TCLASH)]), (error) => refused(400, /Timetable clash on Sunday/)(error) && /another day or at another time/.test(error.hint));
  assert.equal(ctx.seats(S.TCLASH), 0);
});

test('FR76: nothing, invalid ids and the same slot twice are rejected before any change', async () => {
  const ctx = setup();
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', []), refused(400, /Choose at least one slot/));
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', ['not-an-id']), refused(400, /Choose at least one slot/));
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(S.L1), String(S.L1)]), (error) => error.status === 400 && /same slot/.test(error.message));
  assert.equal(ctx.offeringSaves.length, 0);
});

test('FR76: a slot that is not in the offering is refused', async () => {
  const ctx = setup();
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(S.GONE)]), refused(409, /no longer exists/));
});

test('FR76: only a Draft can change; an unpublished offering, a course not in the draft and a missing draft are refused', async () => {
  const ready = setup({ status: 'Ready for Student Review' });
  await assert.rejects(assignSlots(ready.schedule._id, 'CSEN501', [String(S.L2)]), refused(409, /Ready for Student Review/));
  const processed = setup({ status: 'Processed' });
  await assert.rejects(assignSlots(processed.schedule._id, 'CSEN501', [String(S.L2)]), refused(409, /Processed/));
  const closed = setup({ offeringStatus: 'Closed' });
  await assert.rejects(assignSlots(closed.schedule._id, 'CSEN501', [String(S.L2)]), refused(409, /not published/));
  const draft = setup();
  await assert.rejects(assignSlots(draft.schedule._id, 'PHYS999', [String(S.L2)]), refused(404, /not in this draft schedule/));
  await assert.rejects(assignSlots(oid(77), 'CSEN501', [String(S.L2)]), refused(404, /no longer exists/));
});

// ------------------------------------------------------------------ FR77: change
test('FR77: changing a slot moves the seat from the old slot to the new one in a single save', async () => {
  const ctx = setup({ assignedIds: [S.L1] });
  await changeSlot(ctx.schedule._id, 'CSEN501', String(S.L1), String(S.L2));
  assert.equal(ctx.course().slots.length, 1);
  assert.equal(String(ctx.course().slots[0].slotId), String(S.L2));
  assert.equal(ctx.course().slots[0].group, '2');
  assert.equal(ctx.seats(S.L1), 0);
  assert.equal(ctx.seats(S.L2), 1);
  assert.equal(ctx.offeringSaves.length, 1, 'both seat changes are saved together');
  assert.equal(ctx.scheduleSaves.length, 1);
});

test('FR77: a slot of a different meeting is refused and nothing moves', async () => {
  const ctx = setup({ assignedIds: [S.L1] });
  await assert.rejects(changeSlot(ctx.schedule._id, 'CSEN501', String(S.L1), String(S.T1)), refused(409, /Choose another Lecture 1 slot/));
  assert.equal(ctx.seats(S.L1), 1);
  assert.equal(ctx.seats(S.T1), 0);
  assert.equal(ctx.offeringSaves.length, 0);
});

test('FR77: the slot that is already assigned and an invalid id are refused', async () => {
  const ctx = setup({ assignedIds: [S.L1] });
  await assert.rejects(changeSlot(ctx.schedule._id, 'CSEN501', String(S.L1), String(S.L1)), refused(400, /already assigned/));
  await assert.rejects(changeSlot(ctx.schedule._id, 'CSEN501', String(S.L1), 'nope'), refused(400, /Choose the new slot/));
});

test('FR77: a full target group is refused and the old seat is kept', async () => {
  const ctx = setup({ assignedIds: [S.L1] });
  await assert.rejects(changeSlot(ctx.schedule._id, 'CSEN501', String(S.L1), String(S.LFULL)), refused(409, /no remaining seats/));
  assert.equal(ctx.seats(S.L1), 1);
  assert.equal(ctx.seats(S.LFULL), 2);
});

test('FR77: a target that clashes with another course is refused', async () => {
  const other = [{ slotId: oid(50), type: 'Lecture', meetingNumber: 1, group: '1', day: 'Tuesday', period: 1, startTime: '09:00', endTime: '10:30', location: 'M1' }];
  const ctx = setup({ assignedIds: [S.L1], otherCourseSlots: other });
  await assert.rejects(changeSlot(ctx.schedule._id, 'CSEN501', String(S.L1), String(S.L2)), refused(400, /Timetable clash on Tuesday/));
  assert.equal(ctx.seats(S.L1), 1);
});

test('FR77: the replaced slot does not count as a clash with its own replacement', async () => {
  // Lecture 1 G1 (Sunday 08:30-10:00) is replaced by a slot at the same time on the same day.
  const ctx = setup({ assignedIds: [S.L1] });
  ctx.offering.scheduleSlots.id(S.L2).day = 'Sunday';
  await changeSlot(ctx.schedule._id, 'CSEN501', String(S.L1), String(S.L2));
  assert.equal(String(ctx.course().slots[0].slotId), String(S.L2));
});

test('FR77: an unassigned slot, an unpublished offering and a non-Draft schedule are refused', async () => {
  const none = setup();
  await assert.rejects(changeSlot(none.schedule._id, 'CSEN501', String(S.L1), String(S.L2)), refused(404, /not assigned to CSEN501/));
  const closed = setup({ assignedIds: [S.L1], offeringStatus: 'Closed' });
  await assert.rejects(changeSlot(closed.schedule._id, 'CSEN501', String(S.L1), String(S.L2)), refused(409, /not published/));
  const processed = setup({ status: 'Processed', assignedIds: [S.L1] });
  await assert.rejects(changeSlot(processed.schedule._id, 'CSEN501', String(S.L1), String(S.L2)), refused(409, /Processed/));
});

test('FR77: the old seat count never goes below zero', async () => {
  const ctx = setup({ assignedIds: [S.L1] });
  ctx.offering.scheduleSlots.id(S.L1).enrolledCount = 0;
  await changeSlot(ctx.schedule._id, 'CSEN501', String(S.L1), String(S.L2));
  assert.equal(ctx.seats(S.L1), 0);
  assert.equal(ctx.seats(S.L2), 1);
});

// ------------------------------------------------------------------ FR78: remove
test('FR78: removing a slot takes it off the course and gives its seat back', async () => {
  const ctx = setup({ assignedIds: [S.L1, S.T1] });
  ctx.offering.scheduleSlots.id(S.T1).enrolledCount = 5;
  await removeSlot(ctx.schedule._id, 'CSEN501', String(S.T1));
  assert.deepEqual(ctx.course().slots.map((slot) => String(slot.slotId)), [String(S.L1)]);
  assert.equal(ctx.seats(S.T1), 4);
  assert.equal(ctx.seats(S.L1), 1, 'the other slot keeps its seat');
});

test('FR78: removing the same slot twice refuses the second time and never gives a second seat back', async () => {
  const ctx = setup({ assignedIds: [S.L1] });
  await removeSlot(ctx.schedule._id, 'CSEN501', String(S.L1));
  assert.equal(ctx.seats(S.L1), 0);
  await assert.rejects(removeSlot(ctx.schedule._id, 'CSEN501', String(S.L1)), refused(404, /not assigned to CSEN501/));
  assert.equal(ctx.seats(S.L1), 0);
});

test('FR78: the seat count never goes below zero, and a deleted offering is tolerated', async () => {
  const zero = setup({ assignedIds: [S.L1] });
  zero.offering.scheduleSlots.id(S.L1).enrolledCount = 0;
  await removeSlot(zero.schedule._id, 'CSEN501', String(S.L1));
  assert.equal(zero.seats(S.L1), 0);
  const gone = setup({ assignedIds: [S.L1] });
  mock.method(CourseOffering, 'findById', () => query(null));
  await removeSlot(gone.schedule._id, 'CSEN501', String(S.L1));
  assert.equal(gone.course().slots.length, 0);
});

test('FR78: only a Draft can change, and the course must be in the draft', async () => {
  const ready = setup({ status: 'Ready for Student Review', assignedIds: [S.L1] });
  await assert.rejects(removeSlot(ready.schedule._id, 'CSEN501', String(S.L1)), refused(409, /Ready for Student Review/));
  assert.equal(ready.seats(S.L1), 1);
  const draft = setup({ assignedIds: [S.L1] });
  await assert.rejects(removeSlot(draft.schedule._id, 'PHYS999', String(S.L1)), refused(404, /not in this draft schedule/));
});

// ------------------------------------------------------------------ FR72 helper: release every slot of a removed course
test('FR72: releaseCourseSlots gives every seat of the course back and empties its slots', async () => {
  const ctx = setup({ assignedIds: [S.L1, S.T1, S.B1] });
  ctx.offering.scheduleSlots.id(S.T1).enrolledCount = 3;
  ctx.offering.scheduleSlots.id(S.B1).enrolledCount = 7;
  await releaseCourseSlots(ctx.schedule._id, 'CSEN501');
  assert.equal(ctx.course().slots.length, 0);
  assert.deepEqual([ctx.seats(S.L1), ctx.seats(S.T1), ctx.seats(S.B1)], [0, 2, 6]);
});

test('FR72: releaseCourseSlots on a course without slots changes nothing, and refuses a non-Draft schedule', async () => {
  const empty = setup();
  await releaseCourseSlots(empty.schedule._id, 'CSEN501');
  assert.equal(empty.offeringSaves.length, 0);
  const processed = setup({ status: 'Processed', assignedIds: [S.L1] });
  await assert.rejects(releaseCourseSlots(processed.schedule._id, 'CSEN501'), refused(409, /Processed/));
});

// ------------------------------------------------------------------ Lecture order: Lecture 1 comes before Lecture 2 in the week
const LEC2 = { SUN: oid(40), THU: oid(41), SAT: oid(42) };
const lecture2 = (id, day, group) => ({ _id: id, type: 'Lecture', meetingNumber: 2, group, day, period: 3, startTime: '13:45', endTime: '15:15', location: 'H9', capacity: 30, enrolledCount: 0 });
const withLecture2Slots = (ctx) => {
  ctx.offering.scheduleSlots.push(lecture2(LEC2.SUN, 'Sunday', '1'), lecture2(LEC2.THU, 'Thursday', '2'), lecture2(LEC2.SAT, 'Saturday', '3'));
  return ctx;
};
const holding = (ctx, id) => {
  const slot = ctx.offering.scheduleSlots.id(id);
  ctx.course().slots.push({ slotId: slot._id, type: slot.type, meetingNumber: slot.meetingNumber, group: slot.group, day: slot.day, period: slot.period, startTime: slot.startTime, endTime: slot.endTime, location: slot.location });
};

test('Lecture order: Lecture 2 earlier in the week than Lecture 1 is refused in one line and nothing changes', async () => {
  const ctx = withLecture2Slots(setup({ assignedIds: [S.L2] })); // Lecture 1 on Tuesday
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(LEC2.SUN)]), refused(409, /^Lecture 2 must be after Lecture 1 in the week\.$/));
  assert.equal(ctx.seats(LEC2.SUN), 0);
  assert.equal(ctx.course().slots.length, 1);
  assert.equal(ctx.scheduleSaves.length + ctx.offeringSaves.length, 0);
});

test('Lecture order: Lecture 2 later in the week than Lecture 1 is accepted', async () => {
  const ctx = withLecture2Slots(setup({ assignedIds: [S.L2] }));
  await assignSlots(ctx.schedule._id, 'CSEN501', [String(LEC2.THU)]);
  assert.equal(ctx.course().slots.length, 2);
  assert.equal(ctx.seats(LEC2.THU), 1);
});

test('Lecture order: assigning Lecture 1 after a Lecture 2 that comes earlier in the week is refused too', async () => {
  const ctx = withLecture2Slots(setup());
  holding(ctx, LEC2.SUN);
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(S.L2)]), refused(409, /^Lecture 2 must be after Lecture 1 in the week\.$/));
  assert.equal(ctx.seats(S.L2), 0);
  assert.equal(ctx.offeringSaves.length, 0);
});

test('Lecture order: changing Lecture 2 to a slot earlier than Lecture 1 is refused and the old slot and seats stay', async () => {
  const ctx = withLecture2Slots(setup({ assignedIds: [S.L1] })); // Lecture 1 on Sunday
  holding(ctx, LEC2.THU);
  ctx.offering.scheduleSlots.id(LEC2.THU).enrolledCount = 1;
  await assert.rejects(changeSlot(ctx.schedule._id, 'CSEN501', String(LEC2.THU), String(LEC2.SAT)), refused(409, /^Lecture 2 must be after Lecture 1 in the week\.$/));
  assert.equal(ctx.seats(LEC2.THU), 1);
  assert.equal(ctx.seats(LEC2.SAT), 0);
  assert.equal(String(ctx.course().slots.find((slot) => slot.meetingNumber === 2).slotId), String(LEC2.THU));
  assert.equal(ctx.offeringSaves.length, 0);
});

test('Tutorial and lab order: Tutorial 2 before Tutorial 1 and Lab 2 before Lab 1 are refused, later ones are accepted', async () => {
  const meeting2 = (id, type, day) => ({ _id: id, type, meetingNumber: 2, group: '1', day, period: 4, startTime: '15:45', endTime: '17:15', location: 'X1', capacity: 20, enrolledCount: 0 });
  const TUT2_SUN = oid(50), TUT2_WED = oid(51), LAB2_SUN = oid(52), LAB2_FRI = oid(53);
  const ctx = setup({ assignedIds: [S.T1, S.B1] }); // Tutorial 1 on Monday, Lab 1 on Thursday
  ctx.offering.scheduleSlots.push(meeting2(TUT2_SUN, 'Tutorial', 'Sunday'), meeting2(TUT2_WED, 'Tutorial', 'Wednesday'),
    meeting2(LAB2_SUN, 'Lab', 'Sunday'), meeting2(LAB2_FRI, 'Lab', 'Friday'));
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(TUT2_SUN)]), refused(409, /^Tutorial 2 must be after Tutorial 1 in the week\.$/));
  await assert.rejects(assignSlots(ctx.schedule._id, 'CSEN501', [String(LAB2_SUN)]), refused(409, /^Lab 2 must be after Lab 1 in the week\.$/));
  assert.equal(ctx.course().slots.length, 2);
  assert.equal(ctx.offeringSaves.length, 0);
  await assignSlots(ctx.schedule._id, 'CSEN501', [String(TUT2_WED), String(LAB2_FRI)]);
  assert.equal(ctx.course().slots.length, 4);
});

test('Order rule: Lectures, tutorials and labs are checked separately, so a Tutorial before a Lecture is fine', async () => {
  const ctx = setup({ assignedIds: [S.L1] }); // Lecture 1 on Sunday
  await assignSlots(ctx.schedule._id, 'CSEN501', [String(S.T1)]); // Tutorial 1 on Monday
  assert.equal(ctx.course().slots.length, 2);
});
