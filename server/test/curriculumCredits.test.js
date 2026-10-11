import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCurriculum } from '../scripts/syncCurriculumCredits.js';

test('credit mapping preserves distinct practical/theory codes and skips placeholders', () => {
  const result = parseCurriculum('CHEMp\t102\tChemistry\t0\t0\t2\t2\tX\tX\tX\nCHEMt\t102\tChemistry\t2\t2\t0\t4\tX\tX\tX\nCSEN/ DMET\txxxx\tElective I\t2\t2\t0\t4\nDE\t101\tGerman 1\t4 Hours');
  assert.equal(result.courses.get('CHEMP102').creditHours, 2);
  assert.equal(result.courses.get('CHEMT102').creditHours, 4);
  assert.deepEqual(result.courses.get('DE101').contactHours, { total: 4 });
  assert.equal(result.courses.size, 3);
  assert.equal(result.skipped.length, 1);
});
test('DMET502 conflicting zero total resolves to the documented six hours', () => {
  const result = parseCurriculum('DMET\t502\tComputer Graphics\t2\t2\t2\t0\tCSEN 202\tCSEN 301\tX\nDMET\t502\tComputer Graphics\t2\t2\t2\t6\tCSEN 202\tCSEN 301\tX');
  assert.equal(result.courses.size, 1);
  assert.equal(result.courses.get('DMET502').creditHours, 6);
  assert.equal(result.corrections.length, 1);
});
test('unexpected total conflicts are rejected before database changes', () => {
  assert.throws(() => parseCurriculum('CSEN\t701\tEmbedded Systems\t3\t2\t0\t4\tX\tX\tX'), /Conflicting hours/);
});
