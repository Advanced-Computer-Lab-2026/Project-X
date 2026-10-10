import assert from 'node:assert/strict';
import { test, afterEach, mock } from 'node:test';
import CourseOffering from '../models/CourseOffering.js';
import { updateOfferingSlots, updateOfferingStatus, deleteOffering } from '../controllers/courseOfferingController.js';
afterEach(()=>mock.restoreAll());
const slot={_id:'slot',type:'Lecture',group:'1',day:'Sunday',period:1,startTime:'09:00',endTime:'10:00',location:'H1',capacity:5,enrolledCount:2};
const offering=()=>({_id:'offering',__v:4,academicTerm:'term',enrolledCount:2,capacity:5,scheduleSlots:[{...slot}]});
async function call(fn,body){const r={status:200};await fn({params:{id:'offering'},body}, {status(n){r.status=n;return this;},json(value){r.body=value;}});return r;}
test('assigned slot timetable cannot be edited behind processed snapshots',async()=>{
  mock.method(CourseOffering,'findById',async()=>offering());
  const r=await call(updateOfferingSlots,{scheduleSlots:[{...slot,startTime:'08:00'}]});assert.equal(r.status,409);
});
test('client seat counts cannot permit a capacity reduction below actual enrollment',async()=>{
  mock.method(CourseOffering,'findById',async()=>offering());
  assert.equal((await call(updateOfferingSlots,{scheduleSlots:[{...slot,enrolledCount:0,capacity:1}]})).status,400);
  assert.equal((await call(updateOfferingStatus,{capacity:1})).status,400);
});
test('offering deletion uses version and enrollment predicates to reject races',async()=>{
  mock.method(CourseOffering,'findById',async()=>({...offering(),enrolledCount:0,scheduleSlots:[]}));
  const deletion=mock.method(CourseOffering,'deleteOne',async()=>({deletedCount:0}));
  assert.equal((await call(deleteOffering,{})).status,409);
  const filter=deletion.mock.calls[0].arguments[0];assert.equal(filter.__v,4);assert.ok(filter.enrolledCount);assert.ok(filter.scheduleSlots);
});
