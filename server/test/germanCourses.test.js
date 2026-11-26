import { afterEach, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import Course from '../models/Course.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import { isGermanCourse } from '../services/germanCourses.js';
import { courseSeason } from '../services/advisingEligibility.js';
import { prepareGermanOfferings } from '../controllers/courseOfferingController.js';

afterEach(() => mock.restoreAll());
const termId = '64b000000000000000000001';
const invoke = async body => {
  let status = 200, payload;
  const res = { status(value) { status = value; return this; }, json(value) { payload = value; return this; } };
  await prepareGermanOfferings({ body }, res);
  return { status, payload };
};
test('German courses have no seasonal restriction; other subjects keep their seasons', () => {
  assert.ok(isGermanCourse({ code: 'DE 202' }));
  assert.ok(isGermanCourse({ code: 'DE303', name: 'German 3' }));
  assert.equal(courseSeason({ code: 'DE 202', offeringSeason: 'Spring' }, 'CS'), 'All');
  assert.equal(courseSeason({ code: 'CSEN101', offeringSeason: 'Winter' }, 'CS'), 'Winter');
});
test('German preparation validates term and capacity before database access', async () => {
  assert.equal((await invoke({ termId: 'bad', capacity: 30 })).status, 400);
  for (const capacity of [0, -1, 1.5, '30', NaN]) assert.equal((await invoke({ termId, capacity })).status, 400);
});
test('German preparation is insert-only, preserves existing offerings and never invents slots', async () => {
  mock.method(AcademicTerm, 'findById', () => ({ select: async () => ({ _id: termId }) }));
  mock.method(Course, 'find', () => ({ select: () => ({ lean: async () => [{ _id: 'course1' }, { _id: 'course2' }] }) }));
  mock.method(CourseOffering, 'bulkWrite', async operations => {
    assert.equal(operations.length, 2);
    for (const { updateOne: item } of operations) {
      assert.deepEqual(Object.keys(item.update), ['$setOnInsert']);
      assert.equal(item.filter.academicTerm, termId);
      assert.equal(item.update.$setOnInsert.status, 'Draft');
      assert.equal(item.update.$setOnInsert.capacity, 45);
      assert.deepEqual(item.update.$setOnInsert.scheduleSlots, []);
      assert.equal(item.upsert, true);
      assert.equal(item.timestamps, false);
    }
    return { upsertedCount: 1, matchedCount: 1 };
  });
  const result = await invoke({ termId, capacity: 45 });
  assert.equal(result.status, 201);
  assert.deepEqual(result.payload.data, { createdCount: 1, existingCount: 1 });
});
test('German preparation gives actionable missing catalogue and database errors', async () => {
  mock.method(AcademicTerm, 'findById', () => ({ select: async () => null }));
  assert.equal((await invoke({ termId, capacity: 30 })).status, 404);
  mock.method(AcademicTerm, 'findById', () => ({ select: async () => ({ _id: termId }) }));
  mock.method(Course, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  assert.equal((await invoke({ termId, capacity: 30 })).status, 409);
  mock.method(Course, 'find', () => { throw Error('private connection information'); });
  const result = await invoke({ termId, capacity: 30 });
  assert.equal(result.status, 500);
  assert.ok(!JSON.stringify(result.payload).includes('private connection'));
});
