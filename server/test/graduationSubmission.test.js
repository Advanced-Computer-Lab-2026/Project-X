import { test } from 'node:test';
import assert from 'node:assert/strict';
import { submitGraduationPlan } from '../services/graduationSubmission.js';
const args = { studentId:'student',advisorId:'advisor',planId:'plan' };
const plan = { _id:'plan',student:'student',createdBy:'advisor',academicYear:'2027-2028',status:'Draft',assignments:[{courseCode:'A',term:'Winter'}],updatedAt:new Date() };
test('submission validates persisted placements then atomically locks and timestamps the plan',async()=>{
  const result=await submitGraduationPlan(args,{plans:{findOne:filter=>{assert.deepEqual(filter,{_id:'plan',student:'student',createdBy:'advisor'});return {lean:async()=>plan};},findOneAndUpdate:async(filter,update)=>{assert.equal(filter.status,'Draft');assert.equal(filter.updatedAt,plan.updatedAt);assert.equal(update.$set.status,'Submitted');assert.ok(update.$set.submittedAt instanceof Date);return {...plan,...update.$set};}},evaluate:async(id,input)=>{assert.equal(id,'student');assert.deepEqual(input.assignments,plan.assignments);return {valid:true,issues:[]};}});
  assert.equal(result.plan.status,'Submitted');
});
test('invalid curriculum leaves the plan as Draft with validation feedback',async()=>{
  const validation={valid:false,issues:[{code:'UNASSIGNED_COURSE'}]};
  const result=await submitGraduationPlan(args,{plans:{findOne:()=>({lean:async()=>plan}),findOneAndUpdate:()=>assert.fail('must not submit')},evaluate:async()=>validation});
  assert.equal(result.status,422);assert.equal(result.validation,validation);
});
test('another owner or missing plan cannot submit',async()=>{
  const result=await submitGraduationPlan(args,{plans:{findOne:filter=>{assert.equal(filter.createdBy,'advisor');return {lean:async()=>null};}},evaluate:()=>assert.fail('must not read academic data')});assert.equal(result.status,404);
});
test('retrying an already submitted plan is idempotent',async()=>{
  const result=await submitGraduationPlan(args,{plans:{findOne:()=>({lean:async()=>({...plan,status:'Submitted'})})},evaluate:()=>assert.fail('must not resubmit')});assert.equal(result.plan.status,'Submitted');
});
test('an edit or deletion during validation causes conflict rather than stale submission',async()=>{
  const result=await submitGraduationPlan(args,{plans:{findOne:()=>({lean:async()=>plan}),findOneAndUpdate:async()=>null},evaluate:async()=>({valid:true,issues:[]})});assert.equal(result.status,409);
});
