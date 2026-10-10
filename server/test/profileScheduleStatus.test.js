import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProfileScheduleStatusReader } from '../services/profileScheduleStatus.js';

const studentId = '64b000000000000000000001';
const termId = '64b000000000000000000002';
const otherTermId = '64b000000000000000000003';
const student = { _id: studentId, type: 'Normal', workflowStatus: 'Not Started' };
function reader({ term = { _id: termId, name: 'Winter' }, assignments = [], fail = false } = {}) {
  return createProfileScheduleStatusReader({
    Term: { findById(id) {
      assert.equal(id, termId);
      return { select: () => ({ lean: async () => {
        if (fail) throw new Error('database unavailable');
        return term;
      } }) };
    } },
    Schedule: { findOne(filter) {
      assert.deepEqual(filter, { student: studentId, academicTerm: termId });
      return { select: () => ({ lean: async () => assignments.find(
        (item) => item.student === filter.student && item.academicTerm === filter.academicTerm,
      ) || null }) };
    } },
  });
}

test('profile without a term does not read scheduling records', async () => {
  const read = createProfileScheduleStatusReader({ Term: {}, Schedule: {} });
  assert.deepEqual(await read(student), { academicTerm: null, workflowStatus: null });
});

test('assignment must match both the authenticated student and selected term', async () => {
  const unrelated = [
    { student: studentId, academicTerm: otherTermId },
    { student: otherTermId, academicTerm: termId },
  ];
  assert.equal((await reader({ assignments: unrelated })(student, termId)).workflowStatus, 'Not Started');
  const result = await reader({ assignments: [...unrelated, { student: studentId, academicTerm: termId }] })(student, termId);
  assert.deepEqual(result, { academicTerm: { id: termId, name: 'Winter' }, workflowStatus: 'Schedule Assigned' });
});

test('stored assignment label cannot imply an assignment in a different term', async () => {
  const source = { ...student, workflowStatus: 'Schedule Assigned' };
  assert.equal((await reader()(source, termId)).workflowStatus, null);
  assert.equal(source.workflowStatus, 'Schedule Assigned', 'Must not mutate the source record');
});

test('advising reads existing workflow state without querying normal schedules', async () => {
  const read = reader();
  const result = await read({ ...student, type: 'Advising', workflowStatus: 'Draft' }, termId);
  assert.equal(result.workflowStatus, 'Draft');
});

test('invalid and removed terms fail with corrective errors; database failures propagate', async () => {
  for (const value of ['', 'invalid', [termId], { id: termId }, null]) {
    await assert.rejects(reader()(student, value), (error) => error.status === 400 && /Choose a term/.test(error.message));
  }
  await assert.rejects(reader({ term: null })(student, termId), (error) => error.status === 404);
  await assert.rejects(reader({ fail: true })(student, termId), /database unavailable/);
});
