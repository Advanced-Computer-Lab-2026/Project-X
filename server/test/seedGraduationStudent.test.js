import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraduationStudentFixture } from '../scripts/seedGraduationStudent.js';
const course = (code, prerequisites = []) => ({ code, name: code, major: 'CS', creditHours: 4, prerequisites });
const catalogue = [course('CSIS402'),course('CSEN601',['CSIS402']),course('CSEN702',['CSEN601']),course('CSEN903')];
test('Ahmed fixture uses real catalogue courses, completed prerequisites and exactly the intended remaining chain', () => {
  const result = buildGraduationStudentFixture(catalogue,'student','advisor');
  assert.equal(result.profile.fullName,'Ahmed Hany'); assert.equal(result.profile.role,'ADVISING_STUDENT');
  assert.deepEqual(result.history.remaining.map(course => course.courseCode),['CSEN601','CSEN702','CSEN903']);
  assert.deepEqual(result.records.map(record => record.courseCode),['CSIS402']); assert.equal(result.records[0].status,'passed');
  assert.equal(result.profile.advisor,'advisor'); assert.equal(result.profile.passwordHash,undefined);
});
test('Ahmed fixture never marks descendants of outstanding courses passed', () => {
  const result = buildGraduationStudentFixture([...catalogue,course('CSEN1001',['CSEN702'])],'student','advisor');
  assert.ok(result.history.remaining.some(course => course.courseCode === 'CSEN1001'));
  assert.ok(!result.records.some(record => record.courseCode === 'CSEN1001'));
});
test('Ahmed fixture refuses missing target courses or unverifiable hours without changing the catalogue', () => {
  const original = structuredClone(catalogue);
  assert.throws(() => buildGraduationStudentFixture(catalogue.slice(0,3),'student','advisor'),/DEMO_COURSE_MISSING/);
  assert.throws(() => buildGraduationStudentFixture(catalogue.map(item => ({ ...item,creditHours:null })),'student','advisor'),/CATALOGUE_CREDITS_INCOMPLETE/);
  assert.deepEqual(catalogue,original);
});
