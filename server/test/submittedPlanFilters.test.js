import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cairoDayStart, submittedPlanFilter } from '../services/submittedPlanFilters.js';

test('Cairo calendar-day filters follow winter, summer and midnight DST transitions', () => {
  for (const [day, expected] of [
    ['2026-11-02', '2026-11-01T22:00:00.000Z'],
    ['2026-07-01', '2026-06-30T21:00:00.000Z'],
    ['2026-04-24', '2026-04-23T22:00:00.000Z'],
    ['2026-04-25', '2026-04-24T21:00:00.000Z'],
    ['2026-10-30', '2026-10-29T22:00:00.000Z'],
  ]) assert.equal(cairoDayStart(day).toISOString(), expected, day);
  const { filter } = submittedPlanFilter({ submittedFrom: '2026-04-24', submittedTo: '2026-04-24' }, 'COORDINATOR');
  assert.equal(filter.submittedAt.$lt - filter.submittedAt.$gte, 23 * 3600000);
  assert.equal(submittedPlanFilter({ submittedFrom: '2028-02-29' }, 'COORDINATOR').error, undefined);
  assert.equal(submittedPlanFilter({ submittedFrom: '2026-02-29' }, 'COORDINATOR').status, 400);
});
