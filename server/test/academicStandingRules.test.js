import assert from 'node:assert/strict';
import test from 'node:test';
import {
  academicPeriodIdentity, assessProbationWarningEligibility, standingFromOfficialGpa,
  validateAcademicPeriod, warningBelongsToEpisode,
} from '../services/academicStandingRules.js';

const student = (extra = {}) => ({ type: 'Advising', active: true, email: 'student@student.guc.edu.eg', ...extra });
const rec = (year, semester, standing, id = `${year}-${semester}`) => ({
  _id: id, academicYear: year, semester, standing, academicPeriodKey: `${year}:${semester}`,
  periodSequence: academicPeriodIdentity(year, semester).periodSequence,
});

test('FR-118 derives standing at the approved GPA threshold and rejects invalid values', () => {
  assert.equal(standingFromOfficialGpa(3.69), 'Good Academic Standing');
  assert.equal(standingFromOfficialGpa(3.7), 'Probation');
  assert.equal(standingFromOfficialGpa(4.0), 'Probation');
  for (const value of [-0.01, NaN, Infinity, '3.7', null]) assert.equal(standingFromOfficialGpa(value), null);
});

test('FR-118 uses canonical Winter/Spring identities across academic-year boundary', () => {
  assert.equal(academicPeriodIdentity('2025-2026', 'Winter').periodSequence + 1,
    academicPeriodIdentity('2025-2026', 'Spring').periodSequence);
  assert.equal(academicPeriodIdentity('2025-2026', 'Spring').periodSequence + 1,
    academicPeriodIdentity('2026-2027', 'Winter').periodSequence);
  assert.equal(validateAcademicPeriod('2025-2026', 'Summer'), false);
  assert.equal(validateAcademicPeriod('2025-2027', 'Winter'), false);
});

test('FR-118 requires two directly consecutive finalized probation periods', () => {
  assert.equal(assessProbationWarningEligibility(student(), [rec('2025-2026', 'Winter', 'Probation')]).eligible, false);
  const result = assessProbationWarningEligibility(student(), [
    rec('2025-2026', 'Spring', 'Probation', 'spring'), rec('2025-2026', 'Winter', 'Probation', 'winter'),
  ]);
  assert.equal(result.eligible, true);
  assert.equal(result.firstPeriodId, 'winter');
  assert.equal(result.triggerPeriodId, 'spring');
});

test('FR-118 summer/makeup are not counted and a missing qualifying period breaks a pair', () => {
  assert.equal(assessProbationWarningEligibility(student(), [
    rec('2025-2026', 'Winter', 'Probation'), rec('2026-2027', 'Winter', 'Probation'),
  ]).eligible, false);
  assert.equal(validateAcademicPeriod('2025-2026', 'Makeup'), false);
});

test('FR-118 Good Academic Standing ends an episode and later consecutive probation creates a new one', () => {
  const records = [
    rec('2024-2025', 'Winter', 'Probation', 'p1'),
    rec('2024-2025', 'Spring', 'Probation', 'p2'),
    rec('2025-2026', 'Winter', 'Good Academic Standing', 'good'),
    rec('2025-2026', 'Spring', 'Probation', 'p3'),
    rec('2026-2027', 'Winter', 'Probation', 'p4'),
  ];
  const result = assessProbationWarningEligibility(student(), records);
  assert.equal(result.eligible, true);
  assert.equal(result.episodeStartSequence, records[3].periodSequence);
  assert.equal(result.triggerPeriodId, 'p4');
  assert.equal(assessProbationWarningEligibility(student(), records.slice(0, 3)).eligible, false);
});

test('FR-118 does not repeat one warning for a continued probation episode', () => {
  const records = [rec('2025-2026', 'Winter', 'Probation', 'p1'), rec('2025-2026', 'Spring', 'Probation', 'p2'), rec('2026-2027', 'Winter', 'Probation', 'p3')];
  const episode = assessProbationWarningEligibility(student(), records);
  assert.equal(episode.eligible, true);
  assert.equal(episode.triggerPeriodId, 'p2');
  assert.equal(warningBelongsToEpisode({ episodeStartSequence: episode.episodeStartSequence, qualifyingPeriodIds: ['p1', 'p2'] }, episode), true);
});

test('FR-118 episode matching tolerates an earlier out-of-order insertion but separates a recovered episode', () => {
  const priorPair = [rec('2025-2026', 'Winter', 'Probation', 'p1'), rec('2025-2026', 'Spring', 'Probation', 'p2')];
  const warning = { episodeStartSequence: priorPair[0].periodSequence, qualifyingPeriodIds: ['p1', 'p2'] };
  const withEarlierInsert = assessProbationWarningEligibility(student(), [rec('2024-2025', 'Spring', 'Probation', 'inserted'), ...priorPair]);
  assert.equal(warningBelongsToEpisode(warning, withEarlierInsert), true);
  const recovered = assessProbationWarningEligibility(student(), [
    ...priorPair, rec('2026-2027', 'Winter', 'Good Academic Standing', 'good'),
    rec('2026-2027', 'Spring', 'Probation', 'new1'), rec('2027-2028', 'Winter', 'Probation', 'new2'),
  ]);
  assert.equal(warningBelongsToEpisode(warning, recovered), false);
});

test('FR-118 historical inserts do not revive an episode ended by a later finalized Good record', () => {
  const records = [rec('2025-2026', 'Winter', 'Probation'), rec('2025-2026', 'Spring', 'Probation'), rec('2026-2027', 'Winter', 'Good Academic Standing')];
  assert.equal(assessProbationWarningEligibility(student(), records).eligible, false);
});

test('FR-118 requires advising type, active enrollment and valid student GUC email but ignores login status', () => {
  const pair = [rec('2025-2026', 'Winter', 'Probation'), rec('2025-2026', 'Spring', 'Probation')];
  assert.equal(assessProbationWarningEligibility(student({ accountStatus: 'INACTIVE' }), pair).eligible, true);
  assert.equal(assessProbationWarningEligibility(student({ active: false }), pair).eligible, false);
  assert.equal(assessProbationWarningEligibility(student({ type: 'Normal' }), pair).eligible, false);
  assert.equal(assessProbationWarningEligibility(student({ email: 'wrong@example.com' }), pair).eligible, false);
});
