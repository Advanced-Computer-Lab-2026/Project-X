import assert from 'node:assert/strict';
import test from 'node:test';
import {
  escapeHistorySearch,
  matchesScheduleHistoryEntry,
  parseScheduleHistoryFilters,
  scheduleHistoryMatch,
} from '../services/scheduleHistoryFilters.js';

const filters = (query = {}) => {
  const result = parseScheduleHistoryFilters(query);
  assert.equal(result.error, undefined);
  return result.filters;
};

test('FR-124 accepts only the recorded action types and All', () => {
  assert.equal(filters({ action: 'Processed' }).action, 'Processed');
  assert.equal(filters({ action: 'Reopened' }).action, 'Reopened');
  assert.equal(filters({ action: 'All' }).action, null);
  assert.match(parseScheduleHistoryFilters({ action: 'Approved' }).error, /Choose Processed/);
  assert.match(parseScheduleHistoryFilters({ action: ['Processed'] }).error, /single value/);
});

test('FR-124 supports either date boundary and converts Cairo calendar days to UTC instants', () => {
  const fromOnly = filters({ startDate: '2026-04-24' });
  assert.equal(fromOnly.startAt.toISOString(), '2026-04-23T22:00:00.000Z');
  assert.equal(fromOnly.endAtExclusive, null);

  const toOnly = filters({ endDate: '2026-04-24' });
  assert.equal(toOnly.startAt, null);
  assert.equal(toOnly.endAtExclusive.toISOString(), '2026-04-24T21:00:00.000Z');
});

test('FR-124 end date includes its full Cairo calendar date, including DST offset changes', () => {
  const range = filters({ startDate: '2026-04-24', endDate: '2026-04-24' });
  assert.equal(range.startAt.toISOString(), '2026-04-23T22:00:00.000Z');
  assert.equal(range.endAtExclusive.toISOString(), '2026-04-24T21:00:00.000Z');
  const entry = { action: 'Processed', at: new Date('2026-04-24T20:59:59.999Z') };
  assert.equal(matchesScheduleHistoryEntry(entry, '64-00123', range), true);
  assert.equal(matchesScheduleHistoryEntry({ ...entry, at: range.endAtExclusive }, '64-00123', range), false);
  assert.equal(matchesScheduleHistoryEntry({ action: 'Processed', at: range.startAt }, '64-00123', range), true,
    'the first instant of the Cairo calendar date is included when midnight is skipped by DST');
  assert.equal(matchesScheduleHistoryEntry({ action: 'Processed', at: new Date(range.startAt.getTime() - 1) }, '64-00123', range), false);
});

test('FR-124 resolves Cairo date starts correctly on both sides of the DST change', () => {
  assert.equal(filters({ startDate: '2026-04-23' }).startAt.toISOString(), '2026-04-22T22:00:00.000Z');
  assert.equal(filters({ startDate: '2026-04-24' }).startAt.toISOString(), '2026-04-23T22:00:00.000Z');
  assert.equal(filters({ startDate: '2026-04-25' }).startAt.toISOString(), '2026-04-24T21:00:00.000Z');
});

test('FR-124 rejects malformed, impossible, duplicate, and reversed date values', () => {
  for (const invalid of ['2026-2-01', '2026-02-29', 'not-a-date']) {
    assert.ok(parseScheduleHistoryFilters({ startDate: invalid }).error);
  }
  assert.ok(parseScheduleHistoryFilters({ startDate: ['2026-01-01'] }).error);
  assert.match(parseScheduleHistoryFilters({ startDate: '2026-06-02', endDate: '2026-06-01' }).error, /on or before/);
});

test('FR-125 searches student IDs and historical staff name/email snapshots case-insensitively', () => {
  const query = filters({ search: '  mira salim  ' });
  assert.equal(query.search, 'mira salim');
  assert.equal(matchesScheduleHistoryEntry({ byName: 'MIRA SALIM' }, '64-00123', query), true);
  assert.equal(matchesScheduleHistoryEntry({ byEmail: 'Mira.Salim@GUC.edu.eg' }, '64-00123', filters({ search: 'mira.salim@guc' })), true);
  assert.equal(matchesScheduleHistoryEntry({}, '64-00123', filters({ search: '64-00' })), true);
  assert.equal(matchesScheduleHistoryEntry({ byName: 'New Name' }, '64-00123', filters({ search: 'old name' })), false);
});

test('FR-125 finds System attribution without treating Not applicable as an email', () => {
  const systemEntry = { staffFullName: 'System', staffEmail: null, staffEmailStatus: 'NOT_APPLICABLE' };
  assert.equal(matchesScheduleHistoryEntry(systemEntry, '64-00123', filters({ search: 'system' })), true);
  assert.equal(matchesScheduleHistoryEntry(systemEntry, '64-00123', filters({ search: 'not applicable' })), false);
  assert.deepEqual(scheduleHistoryMatch(filters({ search: 'system' })).$or, [
    { 'studentRecord.studentId': { $regex: 'system', $options: 'i' } },
    { 'workflowHistory.byName': { $regex: 'system', $options: 'i' } },
    { 'workflowHistory.byEmail': { $regex: 'system', $options: 'i' } },
  ]);
});

test('FR-125 escapes special characters and bounds search length', () => {
  assert.equal(escapeHistorySearch('a+b (c)'), 'a\\+b \\(c\\)');
  assert.equal(matchesScheduleHistoryEntry({ byName: 'A+B (C)' }, '', filters({ search: 'a+b (c)' })), true);
  assert.match(parseScheduleHistoryFilters({ search: 'x'.repeat(101) }).error, /100 characters/);
  assert.ok(parseScheduleHistoryFilters({ search: ['name', 'email'] }).error);
});

test('combined FR-124/125 filters are applied to history documents before pagination', () => {
  const query = filters({ action: 'Reopened', startDate: '2026-01-02', endDate: '2026-01-03', search: '  FARID@GUC.EDU.EG ' });
  const match = scheduleHistoryMatch(query);
  assert.equal(match['workflowHistory.action'], 'Reopened');
  assert.deepEqual(match['workflowHistory.at'], { $gte: query.startAt, $lt: query.endAtExclusive });
  assert.deepEqual(match.$or, [
    { 'studentRecord.studentId': { $regex: 'FARID@GUC\\.EDU\\.EG', $options: 'i' } },
    { 'workflowHistory.byName': { $regex: 'FARID@GUC\\.EDU\\.EG', $options: 'i' } },
    { 'workflowHistory.byEmail': { $regex: 'FARID@GUC\\.EDU\\.EG', $options: 'i' } },
  ]);
});
