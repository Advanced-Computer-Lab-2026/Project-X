import assert from 'node:assert/strict';
import test from 'node:test';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';

test('FR-118 schema enforces unique student-period identity and sequence lookup indexes', () => {
  const indexes = StudentSemesterStanding.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.student === 1 && keys.academicPeriodKey === 1 && options.unique));
  assert.ok(indexes.some(([keys]) => keys.student === 1 && keys.periodSequence === 1));
});

test('FR-118 model rejects summer periods and GPA/standing mismatches without a database', async () => {
  const valid = { student: '507f1f77bcf86cd799439011', academicYear: '2025-2026', semester: 'Winter',
    academicPeriodKey: '2025-2026:Winter', periodSequence: 4050, officialGpa: 3.7, standing: 'Probation',
    finalizedAt: new Date(), finalizedBy: '507f1f77bcf86cd799439012' };
  const summer = new StudentSemesterStanding({ ...valid, semester: 'Summer' });
  await assert.rejects(summer.validate(), /`Summer` is not a valid enum value/);
  const mismatch = new StudentSemesterStanding({ ...valid, officialGpa: 3.69 });
  await assert.rejects(mismatch.validate(), /Standing must be derived from the official GPA/);
});

test('FR-118 warning model provides episode uniqueness and due-delivery indexes', () => {
  const indexes = ProbationWarning.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.student === 1 && keys.episodeKey === 1 && options.unique));
  assert.ok(indexes.some(([keys, options]) => keys.student === 1 && keys.episodeId === 1 && options.unique));
  assert.ok(indexes.some(([keys]) => keys.status === 1 && keys.nextAttemptAt === 1 && keys.leaseUntil === 1));
});
