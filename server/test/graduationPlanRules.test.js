import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkGraduationPlan } from '../services/graduationPlanRules.js';
const calendar = [{ name:'Winter 2027',termStart:'2027-09-01' },{name:'Spring 2027',termStart:'2027-02-01'},{name:'Summer 2027',termStart:'2027-07-01'}];
const base = () => ({student:{semester:8,gpa:2,standing:'Good Academic Standing'},remaining:[{courseCode:'A',creditHours:4,offeringSeason:'Spring',prerequisites:[]},{courseCode:'B',creditHours:4,offeringSeason:'Summer',prerequisites:['A']}],completed:[],assignments:[{courseCode:'A',term:'Spring'},{courseCode:'B',term:'Summer'}],academicYear:'2027-2028',calendar,now:new Date('2026-11-10')});
test('complete plan respects chronological next terms, seasons, prerequisites and standard limit',()=>{
  const result=checkGraduationPlan(base());assert.equal(result.valid,true);assert.deepEqual(result.planningWindow.map(t=>t.season),['Spring','Summer','Winter']);assert.equal(result.terms[1].totalHours,4);
});
test('same-term and reversed prerequisite placements fail',()=>{
  const input=base();input.assignments[0].term='Summer';assert.ok(checkGraduationPlan(input).issues.some(i=>i.code==='PREREQUISITE_ORDER'));
  input.assignments[0].term='Winter';assert.ok(checkGraduationPlan(input).issues.some(i=>i.code==='PREREQUISITE_ORDER'));
});
test('passed prerequisites normalize spaces and case',()=>{
  const input=base();input.remaining[1].prerequisites=['cse n 1'];input.completed=[{courseCode:'CSEN1'}];assert.equal(checkGraduationPlan(input).valid,true);
});
test('unassigned courses, invalid seasons, and missing metadata never pass',()=>{
  const input=base();input.assignments[0].term=null;input.remaining[1].creditHours=null;input.remaining[1].offeringSeason=null;
  const result=checkGraduationPlan(input);for(const key of ['UNASSIGNED_COURSE','MISSING_CREDIT_HOURS','MISSING_OFFERING_SEASON']) assert.ok(result.issues.some(i=>i.code===key));assert.equal(result.terms[2].totalHours,null);
});
test('wrong season and excess hours require correction',()=>{
  const input=base();input.remaining[1].creditHours=25;input.remaining[1].offeringSeason='Winter';
  const keys=checkGraduationPlan(input).issues.map(i=>i.code);assert.ok(keys.includes('CREDIT_LIMIT'));assert.ok(keys.includes('WRONG_SEASON'));
});
test('probation limits round up and unknown semester allowance blocks validity',()=>{
  const input=base();input.student={semester:5,gpa:3.7};assert.equal(checkGraduationPlan(input).terms[0].limit,23);
  input.student.semester=2;assert.ok(checkGraduationPlan(input).issues.some(i=>i.code==='UNKNOWN_LIMIT'));
});
test('missing future terms and wrong planning year block validation',()=>{
  const input=base();input.calendar=[];assert.equal(checkGraduationPlan(input).issues.filter(i=>i.code==='MISSING_TERM').length,3);
  input.calendar=calendar;input.academicYear='2026-2027';assert.ok(checkGraduationPlan(input).issues.some(i=>i.code==='WRONG_YEAR'));
});
test('extraneous courses cannot be accepted as remaining requirements',()=>{
  const input=base();input.assignments.push({courseCode:'C',term:'Winter'});assert.ok(checkGraduationPlan(input).issues.some(i=>i.code==='COURSE_NOT_REMAINING'));
});
