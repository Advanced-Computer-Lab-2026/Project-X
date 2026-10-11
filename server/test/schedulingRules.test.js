import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectCourseSlots, assertCompleteCourses, assertNoClashes, sameSubjects, canViewSchedule, scheduleView } from '../services/schedulingRules.js';
const slot = (id, type, group, day = 'Sunday', startTime = '09:00', endTime = '10:00') => ({ _id: id, type, group, day, startTime, endTime, location: 'H1' });
const offering = () => ({ _id: 'offering', status: 'Open', eligibleMajors: ['CS'], eligibleSemesters: [3], course: { code: 'CSEN301', name: 'Algorithms', creditHours: 6 },
  scheduleSlots: [slot('l', 'Lecture', 'All'), slot('a', 'Tutorial', '1', 'Monday'), slot('b', 'Tutorial', '2', 'Tuesday')] });
test('selects only assigned component groups rather than every offering slot', () => {
  const course = selectCourseSlots(offering(), ['l', 'a'], 'CS', 3, '1');
  assert.deepEqual(course.slots.map(s => s.slotId), ['l', 'a']); assertCompleteCourses([course]);
});
test('rejects missing components, alternatives, duplicates, invalid slots and ineligible groups', () => {
  for (const ids of [['l'], ['l', 'a', 'b'], ['l', 'a', 'a'], ['l', 'missing']]) assert.throws(() => selectCourseSlots(offering(), ids, 'CS', 3));
  assert.throws(() => selectCourseSlots(offering(), ['l','a'], 'DMET', 3));
  assert.throws(() => selectCourseSlots(offering(), ['l','a'], 'CS', 4));
  for (const status of ['Draft','Closed','Cancelled']) assert.throws(() => selectCourseSlots({ ...offering(), status }, ['l','a'], 'CS', 3));
});
test('a template group can use only its matching course sections or universal All sections', () => {
  assert.throws(() => selectCourseSlots(offering(), ['l', 'b'], 'CS', 3, '1'), /matching course sections/);
  assert.doesNotThrow(() => selectCourseSlots(offering(), ['l', 'a'], 'CS', 3, '1'));
  assert.doesNotThrow(() => selectCourseSlots(offering(), ['l', 'b'], 'CS', 3, '2'));
});
test('requires every meeting of the selected component group', () => {
  const o = offering(); o.scheduleSlots.push(slot('c','Tutorial','1','Wednesday'));
  assert.throws(() => selectCourseSlots(o, ['l','a'], 'CS', 3), /every meeting/);
  assert.equal(selectCourseSlots(o, ['l','a','c'], 'CS', 3).slots.length, 3);
});
test('detects actual time overlaps, allows adjacent slots, refuses missing times', () => {
  assert.throws(() => assertNoClashes([slot('1','Lecture','1'), slot('2','Lab','1','Sunday','09:30','10:30')]), /clash/);
  assert.doesNotThrow(() => assertNoClashes([slot('1','Lecture','1'), slot('2','Lab','1','Sunday','10:00','11:00')]));
  assert.throws(() => assertNoClashes([{ ...slot('1','Lecture','1'), startTime: '' }]), /times/);
});
test('empty schedules and repeated courses cannot be complete', () => {
  const c = selectCourseSlots(offering(), ['l','a'], 'CS', 3);
  assert.throws(() => assertCompleteCourses([])); assert.throws(() => assertCompleteCourses([c,c]), /only once/);
});
test('swap subject sets must match exactly, with nonempty sets', () => {
  const courses = (...codes) => codes.map(courseCode => ({ courseCode }));
  assert.equal(sameSubjects(courses('A','B'), courses('b','a')), true);
  assert.equal(sameSubjects(courses('A','B'), courses('A')), false);
  assert.equal(sameSubjects(courses('A'), courses('A','B')), false);
  assert.equal(sameSubjects([],[]), false);
});
test('student visibility respects completion, review state and validation issues', () => {
  for (const status of ['Draft','Ready for Student Review','Processed']) {
    for (const complete of [true,false]) {
      const record = { status, complete, validationIssues: [] };
      assert.equal(Boolean(canViewSchedule('NORMAL_STUDENT','Normal',record)), complete && status === 'Processed');
      assert.equal(Boolean(canViewSchedule('ADVISING_STUDENT','Advising',record)), complete && status !== 'Draft');
    }
  }
  assert.equal(canViewSchedule('ADVISING_STUDENT','Advising',{ status:'Processed',complete:true,validationIssues:['clash'] }),false);
  assert.equal(canViewSchedule('ADVISOR','Normal',{}),false);
  for (const role of ['ADVISOR','COORDINATOR','ADMINISTRATOR']) assert.equal(canViewSchedule(role,'Advising',{status:'Draft'}),true);
});
test('calendar returns credit totals, selected meetings and days off', () => {
  const courses = [selectCourseSlots(offering(), ['l','a'], 'CS', 3)];
  const data = scheduleView({ studentId:'64-1',fullName:'Test'}, {_id:'t',name:'Winter'}, { courses, status:'Processed',groupNumber:'1' });
  assert.equal(data.totalCreditHours,6); assert.equal(data.schedule.length,2);
  assert.deepEqual(data.daysOff,['Saturday','Tuesday','Wednesday','Thursday','Friday']);
});
