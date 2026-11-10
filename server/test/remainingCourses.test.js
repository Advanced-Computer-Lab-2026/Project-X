import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remainingCoursesForStudent } from '../services/remainingCourses.js';
const student = { major:'CS',faculty:'MET',semester:6 };
const course = (code, extra={}) => ({code,name:code,creditHours:4,prerequisites:[],curriculumPlacements:[{scope:'Common'}],...extra});
const codes = (catalogue, records=[], current=[]) => remainingCoursesForStudent(student,catalogue,records,current).map(item=>item.courseCode);
test('placement scope overrides broad MET major and keeps future required courses',()=>{
  assert.deepEqual(codes([course('COMMON'),course('CS',{curriculumPlacements:[{scope:'CS'}]}),course('DMET',{major:'MET',curriculumPlacements:[{scope:'DMET'}]}),course('FUTURE',{recommendedSemester:10})]),['COMMON','CS','FUTURE']);
});
test('completed courses and current registrations are excluded with normalized codes',()=>{
  assert.deepEqual(codes([course('CSEN 102'),course('CSEN 202'),course('NEXT')],[{courseCode:'csen102',status:'passed'}],[{courseCode:'CSEN202'}]),['NEXT']);
});
test('elective options are excluded but failed selected electives remain',()=>{
  assert.deepEqual(codes([course('OPTION',{type:'elective'}),course('SELECTED',{type:'elective'})],[{courseCode:'SELECTED',status:'failed'}]),['SELECTED']);
});
test('failed and unattended obligations survive major transfer; approved removals do not',()=>{
  const catalog=[course('FAILED',{curriculumPlacements:[{scope:'DMET'}]}),course('UNATTENDED'),course('REMOVED')];
  assert.deepEqual(codes(catalog,[{courseCode:'FAILED',status:'failed'},{courseCode:'UNATTENDED',status:'unattended'},{courseCode:'REMOVED',status:'failed',removalApproved:true}]),['FAILED','UNATTENDED']);
});
test('shared language requirements remain; unclassified catalogue entries do not become required',()=>{
  assert.deepEqual(codes([course('DE 101',{curriculumPlacements:[]}),course('OTHER',{curriculumOnly:true,curriculumPlacements:[]}),course('LEGACY',{major:'CS',type:'core',curriculumPlacements:[]})]),['DE 101','LEGACY']);
});
test('a failed course that was later passed is not still owed',()=>{
  assert.deepEqual(codes([course('A')],[{courseCode:'A',status:'failed'},{courseCode:'A',status:'passed'}]),[]);
});
