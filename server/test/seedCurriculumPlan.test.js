import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CURRICULUM, LANGUAGE_COURSES } from '../seed/curriculum/officialCurriculum.js';
import { buildPlan, buildCourses, buildAdvisingAddOn, validateCourses, validateSchedule, normalizeCode, SYNTHETIC_LABEL } from '../seed/curriculum/plan.js';

test('the workbook transcription holds all 66 curriculum courses', () => {
  assert.equal(CURRICULUM.length + LANGUAGE_COURSES.length, 66);
  for (const entry of CURRICULUM) {
    const { lecture, tutorial, lab, total } = entry.hours;
    assert.equal(lecture + tutorial + lab, total, `${entry.code || entry.title} hours do not add up`);
    assert.ok(entry.placements.every((placement) => placement.row > 0), `${entry.code} has no source row`);
  }
});

test('without assumptions nothing unresolved is filled in', () => {
  const { courses, blockers } = buildCourses();
  assert.equal(courses.length, 65);
  assert.ok(courses.every((course) => course.record.creditHours === null && course.record.offeringSeason === null));
  assert.ok(courses.every((course) => course.unresolved.includes('creditHours')));
  assert.match(blockers.join(' '), /Seminar/);
  const plan = buildPlan();
  assert.equal(plan.offerings.length, 0);
  assert.match(plan.blockers.join(' '), /unresolved required fields/);
});

test('official courses have unique codes and resolvable prerequisites', () => {
  const { courses } = buildCourses({ devAssumptions: true });
  assert.deepEqual(validateCourses(courses), []);
  assert.equal(new Set(courses.map((course) => normalizeCode(course.record.code))).size, courses.length);
  const shared = courses.find((course) => course.record.code === 'DMET 502');
  assert.equal(shared.record.major, 'MET'); assert.equal(shared.record.recommendedSemester, 5);
  assert.equal(courses.find((course) => course.record.code === 'CSEN 702').record.major, 'CS');
});

test('the development plan is labelled, complete and clash-free', () => {
  const plan = buildPlan({ devAssumptions: true });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.courses.filter((course) => !course.official).length, 10);
  assert.ok(plan.courses.filter((course) => !course.official).every((course) => /SYNTHETIC/.test(course.record.name)));
  assert.ok(plan.terms.every((term) => /SYNTHETIC/.test(term.name)));
  assert.ok(plan.offerings.every((offering) => offering.notes === SYNTHETIC_LABEL && offering.scheduleSlots.length > 0));
  assert.ok(plan.offerings.every((offering) => offering.scheduleSlots.every((slot) => slot.location.startsWith('SYN-') && slot.startTime && slot.endTime)));
  assert.ok(plan.templates.every((template) => template.description === SYNTHETIC_LABEL));
  assert.ok(plan.students.every((student) => /^90-\d{5}$/.test(student.studentId) && student.email.startsWith('syn.')));
  assert.deepEqual(plan.staff.map((member) => member.role), ['COORDINATOR', 'ADMINISTRATOR']);
  assert.ok(plan.staff.every((member) => member.email.startsWith('dev.') && /synthetic/.test(member.fullName) && !('passwordHash' in member)));
  // Every major and taught semester has two groups, so a swap destination always exists.
  for (const major of ['CS', 'DMET']) for (const semester of [1, 2, 3, 4, 5, 6, 7]) {
    assert.equal(plan.templates.filter((template) => template.major === major && template.semester === semester).length, 2, `${major} semester ${semester}`);
  }
});

test('the plan is deterministic, so a second run cannot create duplicates', () => {
  const ids = (plan) => [...plan.courses.map((course) => course.record._id), ...plan.offerings.flatMap((offering) => [offering._id, ...offering.scheduleSlots.map((slot) => slot._id)]), ...plan.templates.map((template) => template._id), ...plan.students.map((student) => student._id)];
  const first = ids(buildPlan({ devAssumptions: true })), second = ids(buildPlan({ devAssumptions: true }));
  assert.deepEqual(first, second);
  assert.equal(new Set(first).size, first.length);
});

test('the schedule validator catches a clash and a missing time', () => {
  const plan = buildPlan({ devAssumptions: true });
  const link = plan.templateOfferings[0], offering = plan.offerings.find((item) => item._id === link.courseOffering);
  const other = plan.templateOfferings.find((item) => item.template === link.template && item !== link);
  const otherSlot = plan.offerings.find((item) => item._id === other.courseOffering).scheduleSlots.find((slot) => slot._id === other.slotIds[0]);
  const slot = offering.scheduleSlots.find((item) => item._id === link.slotIds[0]);
  Object.assign(slot, { day: otherSlot.day, period: otherSlot.period, startTime: otherSlot.startTime, endTime: otherSlot.endTime });
  assert.match(validateSchedule(plan).join(' '), /timetable clash/);
  slot.startTime = '';
  assert.match(validateSchedule(plan).join(' '), /invalid times/);
});

test('the advising add-on has one schedule per state and exact, consistent seat changes', () => {
  const addOn = buildAdvisingAddOn(buildPlan({ devAssumptions: true }));
  assert.deepEqual(addOn.errors, []);
  assert.equal(addOn.advisor.role, 'ADVISOR'); assert.match(addOn.advisor.fullName, /synthetic/);
  assert.deepEqual(addOn.schedules.map((schedule) => schedule.status), ['Draft', 'Ready for Student Review', 'Processed']);
  assert.ok(addOn.students.every((student) => student.type === 'Advising' && student.advisor === addOn.advisor._id && /^91-\d{5}$/.test(student.studentId)));
  const [draft, review, processed] = addOn.schedules;
  assert.equal(draft.complete, false); assert.equal(draft.validationIssues.length, 1); assert.ok(draft.courses.length < review.courses.length);
  assert.ok(review.complete && processed.complete && processed.hasProcessedAt && !review.hasProcessedAt);
  // Each counter increase equals the number of add-on schedules that use that offering or slot.
  for (const change of addOn.counterChanges) {
    assert.equal(change.delta, addOn.schedules.filter((schedule) => schedule.courses.some((course) => course.offeringId === change.offeringId)).length);
    for (const slot of change.slots) {
      assert.equal(slot.group, '2');
      assert.equal(slot.delta, addOn.schedules.filter((schedule) => schedule.courses.some((course) => course.slots.some((item) => item.slotId === slot.slotId))).length);
    }
  }
});
