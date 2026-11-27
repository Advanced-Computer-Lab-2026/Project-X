import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildExtraHoursCourseOptions, validateExtraHoursCourseSelection } from '../services/extraHoursCourseSelection.js';
import { latestAttemptsByCode, passedCodeSet } from '../services/advisingAllowance.js';

function fixture() {
  const student = { _id: 'student', major: 'CS', faculty: 'MET', semester: 6 };
  const course = (code, fields = {}) => ({ _id: code, code, name: `${code} course`, type: 'core', creditHours: 2,
    curriculumPlacements: [{ scope: 'CS', semester: 3 }], prerequisites: [], ...fields });
  const catalogue = [course('PASSED'), course('REPEAT'), course('NEW', { creditHours: null, contactHours: { total: 3 } }),
    course('OTHER', { curriculumPlacements: [{ scope: 'DMET', semester: 3 }] }), course('MISSING'),
    course('PREREQ', { prerequisites: ['UNPASSED'] }), course('CLOSED'), course('FULL'),
    course('UNKNOWN', { creditHours: null }), course('FUTURE', { curriculumPlacements: [{ scope: 'CS', semester: 7 }] })];
  const records = [{ courseCode: 'PASSED', status: 'passed' }, { courseCode: 'REPEAT', status: 'failed' }, { courseCode: 'OTHER', status: 'unattended' }];
  const offerings = catalogue.filter(c => c.code !== 'MISSING').map(c => ({ _id: `off-${c.code}`, course: c._id,
    status: c.code === 'CLOSED' ? 'Draft' : 'Open', capacity: 10, enrolledCount: c.code === 'FULL' ? 10 : 0 }));
  return { student, term: { _id: 'term', name: 'Winter 2026' }, termId: 'term', catalogue, records,
    courseByCode: new Map(catalogue.map(c => [c.code,c])), offeringByCourseId: new Map(offerings.map(o => [o.course,o])),
    passed: passedCodeSet(records), latestAttempts: latestAttemptsByCode(records) };
}

test('FR83 options contain only this student’s remaining curriculum courses, including retakes', () => {
  const options = buildExtraHoursCourseOptions(fixture());
  assert.ok(!options.some(c => ['PASSED','OTHER'].includes(c.code)));
  const repeated = options.find(c => c.code === 'REPEAT'), fresh = options.find(c => c.code === 'NEW');
  assert.equal(repeated.eligible, true); assert.equal(repeated.isRepeated, true); assert.equal(repeated.pricePerHour,1000);
  assert.equal(fresh.eligible,true); assert.equal(fresh.isRepeated,false); assert.equal(fresh.pricePerHour,800);
  assert.equal(fresh.creditHours,3);
});

test('FR83 shows why unavailable offerings, prerequisites, capacity, hours and semester block selection', () => {
  const options = buildExtraHoursCourseOptions(fixture());
  for (const code of ['MISSING','PREREQ','CLOSED','FULL','UNKNOWN','FUTURE']) {
    const option = options.find(c => c.code === code);
    assert.equal(option.eligible,false,code); assert.ok(option.blockedReason,code);
  }
  assert.equal(options.find(c => c.code === 'PREREQ').reasonCode,'PREREQUISITES_NOT_MET');
});

test('FR83 request validation rejects passed/outside/unknown courses, duplicate codes and altered hours', () => {
  const options = buildExtraHoursCourseOptions(fixture());
  for (const code of ['PASSED','OTHER','FAKE','MISSING','PREREQ']) {
    assert.throws(() => validateExtraHoursCourseSelection([{ courseCode:code,creditHours:1 }],options), e => e.status===422);
  }
  assert.throws(() => validateExtraHoursCourseSelection([{ courseCode:'RE PEAT',creditHours:1 },{ courseCode:'repeat',creditHours:1 }],options),e=>e.status===400);
  for (const hours of [0,.5,3,NaN]) assert.throws(() => validateExtraHoursCourseSelection([{courseCode:'REPEAT',creditHours:hours}],options),e=>e.status===400);
  assert.deepEqual(validateExtraHoursCourseSelection([{courseCode:'repeat',courseName:'Forged name',creditHours:2}],options),[
    {courseCode:'REPEAT',courseName:'REPEAT course',creditHours:2},
  ]);
});

test('FR83 accounts for the selected term’s processed schedule and existing extra-hours locks', () => {
  const ctx=fixture();
  let options=buildExtraHoursCourseOptions(ctx,[{academicTerm:'term',status:'Draft',courses:[{courseCode:'REPEAT',extraHoursRequest:'request'}]}]);
  assert.equal(options.find(c=>c.code==='REPEAT').reasonCode,'EXTRA_HOURS_COURSE_LOCKED');
  options=buildExtraHoursCourseOptions(ctx,[{academicTerm:'term',status:'Processed',courses:[]}]);
  assert.ok(options.every(c=>!c.eligible));
  options=buildExtraHoursCourseOptions(ctx,[{academicTerm:'other-term',status:'Processed',courses:[]}]);
  assert.equal(options.find(c=>c.code==='NEW').eligible,true);
});
