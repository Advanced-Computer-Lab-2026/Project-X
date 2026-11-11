import assert from 'node:assert/strict';
import { test, afterEach, mock } from 'node:test';
import CourseOffering from '../models/CourseOffering.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import {
  updateOfferingSlots,
  updateOfferingStatus,
  deleteOffering,
  publishTermOfferings,
  unpublishTermOfferings,
} from '../controllers/courseOfferingController.js';

afterEach(() => mock.restoreAll());
const slot = { _id: 'slot', type: 'Lecture', group: '1', day: 'Sunday', period: 1, startTime: '09:00', endTime: '10:00', location: 'H1', capacity: 5, enrolledCount: 2 };
const offering = () => ({ _id: 'offering', __v: 4, academicTerm: 'term', enrolledCount: 2, capacity: 5, scheduleSlots: [{ ...slot }] });

async function call(fn, body, params = { id: 'offering' }) {
  const r = { status: 200 };
  await fn({ params, body }, {
    status(n) { r.status = n; return this; },
    json(value) { r.body = value; return this; },
  });
  return r;
}

test('assigned slot timetable cannot be edited behind processed snapshots', async () => {
  mock.method(CourseOffering, 'findById', async () => offering());
  const r = await call(updateOfferingSlots, { scheduleSlots: [{ ...slot, startTime: '08:00' }] });
  assert.equal(r.status, 409);
});

test('client seat counts cannot permit a capacity reduction below actual enrollment', async () => {
  mock.method(CourseOffering, 'findById', async () => offering());
  assert.equal((await call(updateOfferingSlots, { scheduleSlots: [{ ...slot, enrolledCount: 0, capacity: 1 }] })).status, 400);
  assert.equal((await call(updateOfferingStatus, { capacity: 1 })).status, 400);
});

test('a new group can add a conflict-free booking beside older overlapping group options', async () => {
  const stored = { ...offering(), save: mock.fn(async () => {}) };
  const query = { populate: () => query, then: (resolve, reject) => Promise.resolve(stored).then(resolve, reject) };
  mock.method(CourseOffering, 'findById', () => query);
  mock.method(CourseOffering, 'find', () => ({ populate: async () => [{
    course: { code: 'OTHER101' }, scheduleSlots: [{ ...slot, _id: 'other', location: 'H2' }],
  }] }));
  const newSlot = { ...slot, _id: undefined, group: '3', location: 'H3', enrolledCount: 99 };
  const conflict = await call(updateOfferingSlots, { scheduleSlots: [{ ...slot }, { ...newSlot, location: ' h2 ' }] });
  assert.equal(conflict.status, 400);
  assert.match(conflict.body.message, /already booked/);

  const result = await call(updateOfferingSlots, { scheduleSlots: [{ ...slot }, newSlot] });
  assert.equal(result.status, 200);
  assert.equal(stored.save.mock.callCount(), 1);
  assert.deepEqual(stored.scheduleSlots.map(slot => [slot.group, slot.location, slot.enrolledCount]), [
    ['1', 'H1', 2], ['3', 'H3', 0],
  ]);
});

test('instructor names saved on an offering can be assigned to slots', async () => {
  const stored = { ...offering(), save: mock.fn(async () => {}) };
  const query = { populate: () => query, then: (resolve, reject) => Promise.resolve(stored).then(resolve, reject) };
  mock.method(CourseOffering, 'findById', () => query);
  mock.method(CourseOffering, 'find', () => ({ populate: async () => [] }));

  assert.equal((await call(updateOfferingStatus, { instructorNames: [42] })).status, 400);
  assert.equal((await call(updateOfferingStatus, { instructorNames: [' Example Instructor ', 'Example Instructor'] })).status, 200);
  assert.deepEqual(stored.instructorNames, ['Example Instructor']);

  const newSlot = { ...slot, _id: undefined, group: '3', location: 'H3' };
  const rejected = await call(updateOfferingSlots, { scheduleSlots: [{ ...slot }, { ...newSlot, instructor: 'Unlisted Instructor' }] });
  assert.equal(rejected.status, 400);
  assert.match(rejected.body.message, /is not assigned to this course offering/);

  const result = await call(updateOfferingSlots, { scheduleSlots: [{ ...slot }, { ...newSlot, instructor: 'Example Instructor' }] });
  assert.equal(result.status, 200);
  assert.equal(stored.scheduleSlots[1].instructor, 'Example Instructor');
});

test('offering deletion uses version and enrollment predicates to reject races', async () => {
  mock.method(CourseOffering, 'findById', async () => ({ ...offering(), enrolledCount: 0, scheduleSlots: [] }));
  const deletion = mock.method(CourseOffering, 'deleteOne', async () => ({ deletedCount: 0 }));
  assert.equal((await call(deleteOffering, {})).status, 409);
  const filter = deletion.mock.calls[0].arguments[0];
  assert.equal(filter.__v, 4);
  assert.ok(filter.enrolledCount);
  assert.ok(filter.scheduleSlots);
});

test('unpublishing is blocked when offering is included in active student schedules', async () => {
  mock.method(CourseOffering, 'findById', async () => ({
    ...offering(),
    enrolledCount: 0,
    scheduleSlots: [{ ...slot, enrolledCount: 0 }],
  }));
  mock.method(StudentSchedule, 'findOne', () => ({
    select: async () => ({ _id: 'sched1', status: 'Processed' }),
  }));

  const r = await call(updateOfferingStatus, { status: 'Draft' });
  assert.equal(r.status, 400);
  assert.match(r.body.message, /active student schedule/i);
});

test('unpublishing is blocked when offering is in a published schedule template', async () => {
  mock.method(CourseOffering, 'findById', async () => ({
    ...offering(),
    enrolledCount: 0,
    scheduleSlots: [{ ...slot, enrolledCount: 0 }],
  }));
  mock.method(StudentSchedule, 'findOne', () => ({
    select: async () => null,
  }));
  mock.method(ScheduleTemplateOffering, 'find', () => ({
    select: async () => [{ template: 'tmpl1' }],
  }));
  mock.method(ScheduleTemplate, 'findOne', () => ({
    select: async () => ({ name: 'Major Core Template', published: true }),
  }));

  const r = await call(updateOfferingStatus, { status: 'Draft' });
  assert.equal(r.status, 400);
  assert.match(r.body.message, /published schedule template/i);
});

test('publishTermOfferings updates draft offerings to Open', async () => {
  mock.method(AcademicTerm, 'findById', async () => ({ _id: 'term1', name: 'Winter 2026' }));
  mock.method(CourseOffering, 'find', async () => [{ _id: 'off1', status: 'Draft' }]);
  mock.method(CourseOffering, 'updateMany', async () => ({ modifiedCount: 3 }));

  const r = await call(publishTermOfferings, {}, { termId: 'term1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(r.body.modifiedCount, 3);
});

test('unpublishTermOfferings blocks unpublishing if any offering is tied to active schedules', async () => {
  mock.method(AcademicTerm, 'findById', async () => ({ _id: 'term1', name: 'Winter 2026' }));
  const openOffering = {
    _id: 'off1',
    status: 'Open',
    enrolledCount: 0,
    scheduleSlots: [],
    course: { code: 'CSEN401', name: 'Computer Networks' },
  };
  mock.method(CourseOffering, 'find', () => ({
    populate: async () => [openOffering],
  }));
  mock.method(StudentSchedule, 'findOne', () => ({
    select: async () => ({ _id: 'sched1', status: 'Ready for Student Review' }),
  }));

  const r = await call(unpublishTermOfferings, {}, { termId: 'term1' });
  assert.equal(r.status, 400);
  assert.equal(r.body.success, false);
  assert.ok(r.body.conflicts?.length > 0);
  assert.equal(r.body.conflicts[0].courseCode, 'CSEN401');
});

