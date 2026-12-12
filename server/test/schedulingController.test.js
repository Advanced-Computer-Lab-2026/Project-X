import assert from 'node:assert/strict';
import { test, beforeEach, afterEach, mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import mongoose from 'mongoose';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/schedulingRoutes.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { User } from '../models/User.js';
import Student from '../models/Student.js';
import { RevokedToken } from '../models/RevokedToken.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import CourseOffering from '../models/CourseOffering.js';
import Course from '../models/Course.js';
import * as controller from '../controllers/schedulingController.js';
const id = n => n.toString(16).padStart(24,'0');
const TERM=id(1), SID=id(2), TEMPLATE=id(3), OFFERING=id(4), SLOT=id(5);
const query = value => { const q = { session:()=>q, populate:()=>q, sort:()=>q, limit:()=>q, lean:()=>q, select:()=>q, then:(resolve,reject)=>Promise.resolve(value).then(resolve,reject) }; return q; };
const student = () => ({ _id:SID, studentId:'64-12345',fullName:'Test Student',major:'CS',semester:3,type:'Normal',active:true,accountStatus:'ACTIVE' });
const term = { _id:TERM,name:'Winter' };
const course = () => ({ offeringId:OFFERING,courseCode:'CSEN301',courseName:'Algorithms',creditHours:6,slots:[{slotId:SLOT,type:'Lecture',group:'1',day:'Sunday',startTime:'09:00',endTime:'10:00',location:'H1'}] });
const record = () => ({ student:SID,academicTerm:TERM,template:TEMPLATE,groupNumber:'1',status:'Processed',complete:true,validationIssues:[],courses:[course()] });
const template = () => ({ _id:TEMPLATE,name:'Group 1',major:'CS',semester:3,groupNumber:'1',academicTerm:TERM,published:true,revision:0,save:async()=>{} });
const offering = () => ({ _id:OFFERING,academicTerm:TERM,status:'Open',capacity:1,enrolledCount:0,course:{code:'CSEN301',name:'Algorithms',creditHours:6},eligibleMajors:['CS'],eligibleSemesters:[3],
  scheduleSlots:[{ ...course().slots[0],_id:SLOT,capacity:1,enrolledCount:0 }],markModified:()=>{},save:async()=>{} });
beforeEach(() => { process.env.JWT_SECRET=randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN='1h'; mock.method(console,'error',()=>{}); mock.method(RevokedToken,'exists',async()=>null); });
afterEach(()=>mock.restoreAll());
async function call(fn, req={}) {
  const result={status:200}; const res={status(n){result.status=n;return this;},json(body){result.body=body;return this;}};
  await fn({params:{},query:{termId:TERM},body:{},user:{id:SID,role:'NORMAL_STUDENT'},...req},res);return result;
}
function reads(s=student(), r=record()) {
  mock.method(AcademicTerm,'findById',()=>query(term));mock.method(Student,'findById',()=>query(s));mock.method(Student,'findOne',()=>query(s));mock.method(StudentSchedule,'findOne',()=>query(r));
}
function swapDestinationReads(s = student(), r = record()) {
  reads(s, r);
  mock.method(ScheduleTemplate, 'findById', () => query(template()));
}
async function withHttp(work) {
  const app=express();app.use(express.json());app.use('/api/scheduling',router);app.use(errorHandler);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try {await work(async(method,path,role,body)=>fetch(`http://127.0.0.1:${server.address().port}/api/scheduling${path}`,{method,headers:{'Content-Type':'application/json',...(role?{Authorization:`Bearer ${jwt.sign({id:SID,role},process.env.JWT_SECRET,{expiresIn:'1h'})}`}:{})},...(method!=='GET'?{body:JSON.stringify(body||{})}:{})}));}
  finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
test('all scheduling routes require authentication; only Coordinator may mutate',async()=>{
  let role='COORDINATOR';const account=()=>query({...student(),role,email:role.endsWith('_STUDENT')?'test@student.guc.edu.eg':'test@guc.edu.eg'});
  mock.method(User,'findById',account);mock.method(Student,'findById',account);
  await withHttp(async send=>{
    for(const [method,path] of [['POST','/templates'],['PUT',`/templates/${TEMPLATE}`],['POST','/assign'],['PUT','/assign']]){
      assert.equal((await send(method,path)).status,401);
      for(role of ['COORDINATOR','ADMINISTRATOR','ADVISOR','NORMAL_STUDENT','ADVISING_STUDENT'])assert.equal((await send(method,path,role)).status,role==='COORDINATOR'?400:403);
    }
    assert.equal((await send('GET','/my/schedule','COORDINATOR')).status,403);
  });
});
test('only Normal students can access whole-schedule swap routes', async () => {
  let role;
  const account = () => query({ ...student(), role, email: role.endsWith('_STUDENT') ? 'test@student.guc.edu.eg' : 'test@guc.edu.eg' });
  mock.method(User, 'findById', account);
  mock.method(Student, 'findById', account);
  await withHttp(async send => {
    for (const [method, route] of [['POST', '/my/swap-requests'], ['GET', '/my/swap-requests?termId=invalid'],
      ['GET', '/my/open-swap-requests'], ['POST', '/my/swap-requests/invalid/withdraw'], ['POST', '/my/open-swap-requests/invalid/complete'],
      ['PATCH', '/my/swap-requests/invalid/circles'], ['GET', '/my/swap-circles?termId=invalid'],
      ['POST', '/my/swap-circles/find'], ['POST', '/my/swap-circles/invalid/respond']]) {
      assert.equal((await send(method, route)).status, 401);
      for (role of ['COORDINATOR', 'ADMINISTRATOR', 'ADVISOR', 'ADVISING_STUDENT', 'NORMAL_STUDENT']) {
        assert.equal((await send(method, route, role)).status, role === 'NORMAL_STUDENT' ? 400 : 403);
      }
    }
  });
});
test('HTTP own schedule works with token revocation dependency stubbed',async()=>{
  reads({...student(),role:'NORMAL_STUDENT',email:'test@student.guc.edu.eg'});
  await withHttp(async send=>{const response=await send('GET',`/my/schedule?termId=${TERM}`,'NORMAL_STUDENT');assert.equal(response.status,200);assert.equal((await response.json()).data.schedule.length,1);});
});
test('student cannot read another record or obtain it through print parameters',async()=>{
  reads({...student(),_id:id(99)});
  assert.equal((await call(controller.getStudentWeeklySchedule,{params:{studentId:'64-99999'}})).status,403);
  assert.equal((await call(controller.getMyProcessedSchedule)).status,403);
});
test('advising review-ready schedule is visible but cannot be printed',async()=>{
  reads({...student(),type:'Advising'},{...record(),status:'Ready for Student Review'});
  const req={user:{id:SID,role:'ADVISING_STUDENT'}};
  assert.equal((await call(controller.getMySchedule,req)).status,200);
  assert.equal((await call(controller.getMyProcessedSchedule,req)).status,409);
});
test('processed advising schedule can be read, selected and printed',async()=>{
  reads({...student(),type:'Advising'});const req={user:{id:SID,role:'ADVISING_STUDENT'}};
  assert.equal((await call(controller.getMyProcessedSchedule,req)).status,200);
  assert.equal((await call(controller.getRegisteredCourses,req)).body.data.totalCreditHours,6);
  assert.equal((await call(controller.getCourseDetails,{...req,params:{courseCode:'CSEN301'}})).body.data.slots.length,1);
  assert.equal((await call(controller.getCourseDetails,{...req,params:{courseCode:'OTHER'}})).status,404);
});
test('FR60 project planned on an earlier draft appears in the chosen term schedule', async () => {
  const advisingStudent = { ...student(), type: 'Advising' };
  const winterSchedule = { ...record(), bachelorProject: null };
  const draftWithProject = { ...record(), academicTerm: id(50), status: 'Draft', bachelorProject: {
    season: 'Winter', academicTerm: TERM, academicTermName: 'Winter',
    additionalCourses: [{ courseCode: 'CSEN701', courseName: 'Project Management' }],
  } };
  mock.method(AcademicTerm, 'findById', () => query(term));
  mock.method(Student, 'findById', () => query(advisingStudent));
  mock.method(StudentSchedule, 'findOne', filter => query(filter['bachelorProject.academicTerm'] ? draftWithProject : winterSchedule));
  const response = await call(controller.getMySchedule, { user: { id: SID, role: 'ADVISING_STUDENT' } });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.bachelorProject.academicTermName, 'Winter');
  assert.equal(response.body.data.bachelorProject.additionalCourses[0].courseCode, 'CSEN701');
});
test('incomplete advising drafts stay hidden from students, visible to staff',async()=>{
  reads({...student(),type:'Advising'},{...record(),status:'Draft',complete:false});
  assert.equal((await call(controller.getMySchedule,{user:{id:SID,role:'ADVISING_STUDENT'}})).status,403);
  assert.equal((await call(controller.getStudentWeeklySchedule,{user:{id:id(10),role:'ADVISOR'},params:{studentId:'64-12345'}})).status,200);
});
test('legacy references without processed slot snapshots are not shown to students',async()=>{
  reads(student(),{...record(),complete:false,courses:[]});assert.equal((await call(controller.getMyProcessedSchedule)).status,403);
});
test('invalid terms fail before database access and missing schedules give useful feedback',async()=>{
  assert.equal((await call(controller.getMySchedule,{query:{termId:'bad'}})).status,400);
  reads(student(),null);const result=await call(controller.getMySchedule);assert.equal(result.status,404);assert.match(result.body.error.hint,/term/);
});
test('template list includes assignment lock metadata',async()=>{
  mock.method(AcademicTerm,'findById',()=>query(term));
  mock.method(ScheduleTemplate,'find',()=>query([template(),{...template(),_id:id(30),groupNumber:'2'}]));
  mock.method(ScheduleTemplateOffering,'find',()=>query([{template:TEMPLATE,courseOffering:OFFERING,slotIds:[SLOT]}]));
  mock.method(CourseOffering,'find',()=>query([offering()]));
  mock.method(Course,'find',()=>query([]));
  mock.method(StudentSchedule,'aggregate',async()=>[{_id:TEMPLATE,count:2}]);
  const result=await call(controller.listTemplates,{user:{id:id(10),role:'COORDINATOR'}});
  assert.equal(result.status,200);assert.equal(result.body.data[0].assignedCount,2);assert.equal(result.body.data[1].assignedCount,0);assert.equal(result.body.data[0].assignable,true);
});
test('template list marks published schedules with invalid saved sections as not assignable',async()=>{
  mock.method(AcademicTerm,'findById',()=>query(term));
  mock.method(ScheduleTemplate,'find',()=>query([{...template(),groupNumber:'3'}]));
  mock.method(ScheduleTemplateOffering,'find',()=>query([{template:TEMPLATE,courseOffering:OFFERING,slotIds:[id(99)]}]));
  mock.method(CourseOffering,'find',()=>query([offering()]));
  mock.method(Course,'find',()=>query([]));
  mock.method(StudentSchedule,'aggregate',async()=>[]);
  const result=await call(controller.listTemplates,{user:{id:id(10),role:'COORDINATOR'}});
  assert.equal(result.status,200);assert.equal(result.body.data[0].assignable,false);
  assert.match(result.body.data[0].validationIssues[0],/selected slot/);
});
test('student search narrows assignment candidates by selected template and term status',async()=>{
  mock.method(AcademicTerm,'findById',()=>query(term));mock.method(ScheduleTemplate,'findById',()=>query(template()));
  const found=mock.method(Student,'find',()=>query([student()]));
  mock.method(StudentSchedule,'find',()=>query([{student:SID,template:TEMPLATE,groupNumber:'1',status:'Processed'}]));
  const result=await call(controller.searchSchedulingStudents,{user:{id:id(10),role:'COORDINATOR'},query:{termId:TERM,templateId:TEMPLATE,type:'Normal',q:'64-'}});
  assert.equal(result.status,200);assert.equal(result.body.data.students[0].assignment.status,'Processed');
  assert.equal(found.mock.calls[0].arguments[0].type,'Normal');assert.equal(found.mock.calls[0].arguments[0].major,'CS');assert.equal(found.mock.calls[0].arguments[0].semester,3);
  assert.ok(found.mock.calls[0].arguments[0].studentId);assert.equal(found.mock.calls[0].arguments[0].$or,undefined);
});
test('staff schedule lookup can search by student id without listing names by default',async()=>{
  mock.method(AcademicTerm,'findById',()=>query(term));
  const found=mock.method(Student,'find',()=>query([student()]));
  mock.method(StudentSchedule,'find',()=>query([]));
  const result=await call(controller.searchSchedulingStudents,{user:{id:id(10),role:'ADMINISTRATOR'},query:{termId:TERM,searchBy:'studentId',q:'64-'}});
  assert.equal(result.status,200);assert.equal(result.body.data.students.length,1);
  assert.ok(found.mock.calls[0].arguments[0].studentId);assert.equal(found.mock.calls[0].arguments[0].$or,undefined);
});
function writes({existing=null,full=false,peers=[],peerEntries=null,curriculum=[]}={}) {
  const o=offering();if(full){o.enrolledCount=1;o.scheduleSlots[0].enrolledCount=1;}
  mock.method(AcademicTerm,'findById',()=>query(term));mock.method(Student,'findOne',()=>query(student()));
  mock.method(ScheduleTemplate,'findById',()=>query(template()));mock.method(StudentSchedule,'findOne',()=>query(existing));
  mock.method(ScheduleTemplate,'find',()=>query(peers));
  mock.method(Course,'find',()=>query(curriculum));
  mock.method(ScheduleTemplateOffering,'find',()=>query(peerEntries || [{courseOffering:OFFERING,slotIds:[SLOT]}]));
  mock.method(CourseOffering,'findById',()=>query(o));
  const session={withTransaction:async fn=>fn(),endSession:async()=>{}};mock.method(mongoose,'startSession',async()=>session);
  const saved=mock.method(StudentSchedule.prototype,'save',async function(){return this;});return {o,saved,session};
}
const assignment={studentId:'64-12345',templateId:TEMPLATE,academicTermId:TERM};
test('assignment stores processed selected slots and claims a seat within transaction',async()=>{
  const {o,saved}=writes();const r=await call(controller.assignStudent,{body:assignment});assert.equal(r.status,201);assert.equal(o.enrolledCount,1);assert.equal(o.scheduleSlots[0].enrolledCount,1);
  assert.equal(saved.mock.calls.length,1);assert.equal(r.body.data.status,'Processed');assert.equal(r.body.data.schedule.length,1);
});
test('full offering refuses assignment before saving a student schedule',async()=>{
  const {saved}=writes({full:true});const r=await call(controller.assignStudent,{body:assignment});assert.equal(r.status,409);assert.equal(saved.mock.calls.length,0);
});
test('duplicate assignment and missing reassignment are rejected',async()=>{
  writes({existing:record()});assert.equal((await call(controller.assignStudent,{body:assignment})).status,409);
});
test('missing and legacy reassignment require explicit reconciliation',async()=>{
  writes();assert.equal((await call(controller.reassignStudent,{body:assignment})).status,409);
});
test('same-group reassignment does not double-count seats',async()=>{
  const r=record();r.save=async()=>{};const {o}=writes({existing:r,full:true});
  assert.equal((await call(controller.reassignStudent,{body:assignment})).status,200);assert.equal(o.enrolledCount,1);assert.equal(o.scheduleSlots[0].enrolledCount,1);
});
test('swap destinations include full selected timetables and exclude mismatched subjects',async()=>{
  swapDestinationReads();mock.method(ScheduleTemplate,'find',()=>query([{...template(),_id:id(30),groupNumber:'1'},{...template(),_id:id(31)}]));
  mock.method(ScheduleTemplateOffering,'find',()=>query([{template:id(30),courseOffering:OFFERING,slotIds:[SLOT]},{template:id(31),courseOffering:id(40),slotIds:[SLOT]}]));
  mock.method(CourseOffering,'find',()=>query([offering(),{...offering(),_id:id(40),course:{code:'OTHER',name:'Other',creditHours:3}}]));
  const r=await call(controller.getSwapDestinationGroups);assert.equal(r.status,200);assert.equal(r.body.data.count,1);assert.equal(r.body.data.eligibleDestinationGroups[0].schedule.length,1);
});
test('swap destinations use a fixed number of queries however many groups the term has',async()=>{
  swapDestinationReads();const many=Array.from({length:60},(_,n)=>({...template(),_id:id(100+n),groupNumber:'1'}));
  const templates=mock.method(ScheduleTemplate,'find',()=>query(many));
  const selections=mock.method(ScheduleTemplateOffering,'find',()=>query(many.map(t=>({template:t._id,courseOffering:OFFERING,slotIds:[SLOT]}))));
  const offerings=mock.method(CourseOffering,'find',()=>query([offering()]));const single=mock.method(CourseOffering,'findById',()=>query(offering()));
  const r=await call(controller.getSwapDestinationGroups);assert.equal(r.status,200);assert.equal(r.body.data.count,60);
  assert.equal(templates.mock.callCount(),1);assert.equal(selections.mock.callCount(),1);assert.equal(offerings.mock.callCount(),1);assert.equal(single.mock.callCount(),0);
  assert.equal(selections.mock.calls[0].arguments[0].template.$in.length,60);assert.deepEqual(offerings.mock.calls[0].arguments[0]._id.$in,[OFFERING]);
});
test('swap destinations follow FR34: same term, exact subjects, any major, never the current group',async()=>{
  swapDestinationReads();const other=id(41),otherSlot=id(42);
  const found=mock.method(ScheduleTemplate,'find',()=>query([
    {...template(),_id:TEMPLATE},                                   // the student's current group
    {...template(),_id:id(50),groupNumber:'1'},                     // same subjects, same major
    {...template(),_id:id(51),groupNumber:'1',major:'DMET'},        // same subjects, other major
    {...template(),_id:id(52),groupNumber:'3'},                     // one extra subject
    {...template(),_id:id(53),groupNumber:'4'},                     // selection points at a slot that no longer exists
    {...template(),_id:id(54),groupNumber:'5',major:undefined},     // legacy group without a major
  ]));
  mock.method(ScheduleTemplateOffering,'find',()=>query([
    {template:TEMPLATE,courseOffering:OFFERING,slotIds:[SLOT]},{template:id(50),courseOffering:OFFERING,slotIds:[SLOT]},{template:id(51),courseOffering:OFFERING,slotIds:[SLOT]},
    {template:id(52),courseOffering:OFFERING,slotIds:[SLOT]},{template:id(52),courseOffering:other,slotIds:[otherSlot]},
    {template:id(53),courseOffering:OFFERING,slotIds:[id(77)]},{template:id(54),courseOffering:OFFERING,slotIds:[SLOT]},
  ]));
  mock.method(CourseOffering,'find',()=>query([{...offering(),eligibleMajors:[]},{...offering(),_id:other,eligibleMajors:[],course:{code:'MATH301',name:'Maths',creditHours:8},
    scheduleSlots:[{...course().slots[0],_id:otherSlot,day:'Monday',capacity:1,enrolledCount:0}]}]));
  const r=await call(controller.getSwapDestinationGroups);assert.equal(r.status,200);
  assert.deepEqual(r.body.data.eligibleDestinationGroups.map(g=>String(g.templateId)),[id(50),id(51)]);
  // Both select the student's current slot, so both stay listed and are flagged rather than hidden.
  assert.deepEqual(r.body.data.eligibleDestinationGroups.map(g=>g.sameTimetable),[true,true]);
  const filter=found.mock.calls[0].arguments[0];assert.equal(String(filter.academicTerm),TERM);assert.equal(filter.published,true);assert.equal(String(filter._id.$ne),TEMPLATE);
});
test('unexpected database errors return generic messages without stack traces',async()=>{
  mock.method(AcademicTerm,'findById',()=>{throw new Error('sensitive internal details');});
  const r=await call(controller.getMySchedule);assert.equal(r.status,500);assert.equal(JSON.stringify(r.body).includes('sensitive'),false);assert.ok(r.body.error.hint);
});
test('FR34 returns complete exact-subject schedules and excludes extra, missing, draft and other-term groups', async () => {
  const makeOffering = (n, code) => ({ ...offering(), _id: id(400 + n), eligibleMajors: [],
    course: { code, name: code, creditHours: 4, contactHours: { lecture: 2, tutorial: 2, lab: 2 } },
    scheduleSlots: ['Lecture', 'Tutorial', 'Lab'].map((type, index) => ({ _id: id(500 + n * 3 + index), type, group: 'All',
      day: ['Sunday', 'Monday', 'Tuesday'][index], period: n + 1, startTime: ['08:15', '10:00', '11:45'][n],
      endTime: ['09:45', '11:30', '13:15'][n], location: `Room ${n}-${index}`, capacity: 1, enrolledCount: 1 })) });
  const offerings = [makeOffering(0, 'CSEN701'), makeOffering(1, 'MATH701'), makeOffering(2, 'EXTRA701')];
  const snapshots = offerings.slice(0, 2).map(o => ({ offeringId: o._id, courseCode: o.course.code, courseName: o.course.name, creditHours: 4,
    slots: o.scheduleSlots.map(s => ({ ...s, slotId: s._id })) }));
  swapDestinationReads(student(), { ...record(), courses: snapshots });
  const group = n => ({ ...template(), _id: id(300 + n), name: `Destination ${n}`, groupNumber: String(n) });
  const templates = [template(), group(2), { ...group(3), major: 'DMET' }, group(4), group(5), group(6),
    { ...group(7), published: false }, { ...group(8), academicTerm: id(999) }];
  mock.method(ScheduleTemplate, 'find', () => query(templates));
  const select = (t, o, slots = o.scheduleSlots) => ({ template: t._id, courseOffering: o._id, slotIds: slots.map(s => s._id) });
  const selections = templates.flatMap(t => {
    const n = Number(t.groupNumber);
    if (n === 4) return [select(t, offerings[0])];
    if (n === 5) return offerings.map(o => select(t, o));
    if (n === 6) return [select(t, offerings[0]), select(t, offerings[1], offerings[1].scheduleSlots.slice(0, 1))];
    return offerings.slice(0, 2).map(o => select(t, o));
  });
  mock.method(ScheduleTemplateOffering, 'find', () => query(selections));
  mock.method(CourseOffering, 'find', () => query(offerings));
  const result = await call(controller.getSwapDestinationGroups);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.registeredCourseCodes, ['CSEN701', 'MATH701']);
  assert.equal(result.body.data.academicTerm.termId, TERM);
  assert.deepEqual(result.body.data.eligibleDestinationGroups.map(g => g.groupNumber), ['2', '3']);
  for (const g of result.body.data.eligibleDestinationGroups) {
    assert.equal(g.schedule.length, 6);
    for (const code of ['CSEN701', 'MATH701']) assert.deepEqual(g.schedule.filter(s => s.courseCode === code).map(s => s.type), ['Lecture', 'Tutorial', 'Lab']);
    assert.ok(g.schedule.every(s => s.day && s.startTime && s.endTime && s.location));
  }
});

test('Normal Student reaches their own FR34 endpoint through authenticated HTTP', async () => {
  swapDestinationReads({ ...student(), role: 'NORMAL_STUDENT', email: 'test@student.guc.edu.eg' });
  mock.method(ScheduleTemplate, 'find', () => query([{ ...template(), _id: id(30), groupNumber: '2' }]));
  mock.method(ScheduleTemplateOffering, 'find', () => query([{ template: id(30), courseOffering: OFFERING, slotIds: [SLOT] }]));
  const sharedOffering = offering();
  sharedOffering.scheduleSlots[0].group = 'All';
  mock.method(CourseOffering, 'find', () => query([sharedOffering]));
  await withHttp(async send => {
    assert.equal((await send('GET', `/my/swap-destinations?termId=${TERM}`)).status, 401);
    const response = await send('GET', `/my/swap-destinations?termId=${TERM}`, 'NORMAL_STUDENT');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.eligibleDestinationGroups[0].groupNumber, '2');
    mock.method(Student, 'findOne', () => query({ ...student(), _id: id(999) }));
    assert.equal((await send('GET', `/student/not-my-id/swap-destinations?termId=${TERM}`, 'NORMAL_STUDENT')).status, 403);
  });
});
const templateBody={name:'Group 1',major:'CS',semester:3,groupNumber:'1',published:true,academicTerm:TERM,offerings:[{courseOffering:OFFERING,slotIds:[SLOT]}],revision:0};
test('template create validates group metadata before persistence',async()=>{
  for(const body of [{...templateBody,major:'Other'},{...templateBody,semester:0},{...templateBody,groupNumber:''},{...templateBody,name:12},{...templateBody,published:'true'}]){
    assert.equal((await call(controller.createTemplate,{body})).status,400);
  }
  for (const groupNumber of [3, '0', '-3', '3.5', '03', 'Group 3']) {
    const result = await call(controller.createTemplate, { body: { ...templateBody, groupNumber } });
    assert.equal(result.status, 400);
    assert.match(result.body.error.message, /positive whole number/);
  }
});
test('Coordinators can create additional numbered groups using the matching slots', async () => {
  const { o } = writes();
  const create = mock.method(ScheduleTemplate, 'create', async ([draft]) => [{ ...draft, _id: TEMPLATE }]);
  mock.method(ScheduleTemplateOffering, 'insertMany', async () => []);
  for (const groupNumber of ['3', '12']) {
    o.scheduleSlots[0].group = groupNumber;
    const result = await call(controller.createTemplate, { body: { ...templateBody, name: `Group ${groupNumber}`, groupNumber } });
    assert.equal(result.status, 201);
    assert.equal(result.body.data.groupNumber, groupNumber);
  }
  const mismatch = await call(controller.createTemplate, { body: { ...templateBody, groupNumber: '3' } });
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.body.error.message, /Choose only Group 3 options/);
  assert.equal(create.mock.callCount(), 2);
});
test('template creation stores explicit slots and commits through a transaction',async()=>{
  writes();const created=mock.method(ScheduleTemplate,'create',async()=>[template()]);
  const inserted=mock.method(ScheduleTemplateOffering,'insertMany',async()=>[]);
  const result=await call(controller.createTemplate,{body:templateBody});assert.equal(result.status,201);
  assert.equal(created.mock.calls[0].arguments[0][0].published,true);
  assert.deepEqual(inserted.mock.calls[0].arguments[0][0].slotIds,[SLOT]);assert.ok(inserted.mock.calls[0].arguments[1].session);
});
test('groups for the same term, major and semester must contain the same courses',async()=>{
  const peerId=id(30),otherOffering=id(40);
  writes({peers:[{...template(),_id:peerId}],peerEntries:[{template:peerId,courseOffering:otherOffering,slotIds:[SLOT]}]});
  mock.method(CourseOffering,'find',()=>query([{_id:otherOffering,course:{code:'MATH301'}}]));
  const created=mock.method(ScheduleTemplate,'create',async()=>{throw new Error('must not save');});
  const result=await call(controller.createTemplate,{body:templateBody});
  assert.equal(result.status,409);
  assert.match(result.body.error.message,/same courses/);
  assert.equal(created.mock.calls.length,0);
});
test('invalid template selection cannot create a template',async()=>{
  writes();const created=mock.method(ScheduleTemplate,'create',async()=>{throw new Error('must not save');});
  assert.equal((await call(controller.createTemplate,{body:{...templateBody,offerings:[]}})).status,400);assert.equal(created.mock.calls.length,0);
});
test('template creation requires every official curriculum course for the semester',async()=>{
  writes({curriculum:[{code:'CSEN301'},{code:'CSEN302'}]});
  const created=mock.method(ScheduleTemplate,'create',async()=>{throw new Error('must not save');});
  const result=await call(controller.createTemplate,{body:templateBody});
  assert.equal(result.status,409);
  assert.match(result.body.error.message,/CSEN302/);
  assert.equal(created.mock.calls.length,0);
});

test('flexible catalogue courses remain optional while fixed semester courses are required', async () => {
  writes({ curriculum: [{ code: 'CSEN301' }, { code: 'AVAILABLE901', curriculumTiming: 'Flexible' }] });
  const create = mock.method(ScheduleTemplate, 'create', async () => [template()]);
  mock.method(ScheduleTemplateOffering, 'insertMany', async () => []);
  const result = await call(controller.createTemplate, { body: templateBody });
  assert.equal(result.status, 201);
  assert.equal(create.mock.calls.length, 1);
});

test('reassignment does not force flexible courses into a complete standard schedule', async () => {
  const { saved } = writes({ existing: { ...record(), save: async () => {} },
    curriculum: [{ code: 'CSEN301', curriculumTiming: 'Fixed' }, { code: 'AVAILABLE901', curriculumTiming: 'Flexible' }] });
  const result = await call(controller.reassignStudent, { body: assignment });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.registeredCourses.map(course => course.courseCode), ['CSEN301']);
});

test('curriculum API distinguishes semester requirements from flexible available courses', async () => {
  mock.method(AcademicTerm, 'findById', () => query(term));
  mock.method(Course, 'find', () => query([{ _id: id(70), code: 'REQUIRED101' },
    { _id: id(71), code: 'AVAILABLE901', curriculumTiming: 'Flexible' }]));
  mock.method(CourseOffering, 'find', () => query([]));
  const result = await call(controller.getCurriculumCourses, { query: { termId: TERM, major: 'CS', semester: '1' } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.map(course => course.requiredForSemester), [true, false]);
});
test('assigned templates can be edited for future assignments, but stale revisions cannot',async()=>{
  writes();
  const deleted=mock.method(ScheduleTemplateOffering,'deleteMany',async()=>{}), inserted=mock.method(ScheduleTemplateOffering,'insertMany',async()=>[]);
  const result=await call(controller.updateTemplate,{params:{id:TEMPLATE},body:{...templateBody,name:'Assigned template updated'}});
  assert.equal(result.status,200);
  assert.equal(result.body.data.name,'Assigned template updated');
  assert.equal(deleted.mock.calls.length,1);
  assert.equal(inserted.mock.calls.length,1);
  assert.equal((await call(controller.updateTemplate,{params:{id:TEMPLATE},body:{...templateBody,revision:99}})).status,409);
});
test('unused template edit replaces selections atomically and advances revision',async()=>{
  writes();
  const deleted=mock.method(ScheduleTemplateOffering,'deleteMany',async()=>{}), inserted=mock.method(ScheduleTemplateOffering,'insertMany',async()=>[]);
  const result=await call(controller.updateTemplate,{params:{id:TEMPLATE},body:{...templateBody,name:'Updated'}});
  assert.equal(result.status,200);assert.equal(result.body.data.name,'Updated');assert.equal(result.body.data.revision,1);
  assert.ok(deleted.mock.calls[0].arguments[1].session);assert.ok(inserted.mock.calls[0].arguments[1].session);
});
test('snapshot model retains nested slot objects and validates their required fields',async()=>{
  const model=new StudentSchedule(record());await model.validate();assert.equal(model.courses[0].slots[0].type,'Lecture');
  model.courses[0].slots[0].slotId=undefined;await assert.rejects(model.validate(),/slotId/);
});
test('processed schedule snapshots allow workbook courses without credit hours',async()=>{
  const model=new StudentSchedule({...record(),courses:[{...course(),creditHours:null}]});
  await model.validate();
  assert.equal(model.courses[0].creditHours,null);
});

test('schedule detail includes closed offerings and assignment lock metadata', async () => {
  mock.method(ScheduleTemplate, 'findById', () => query(template()));
  mock.method(ScheduleTemplateOffering, 'find', () => query([
    { template: TEMPLATE, courseOffering: OFFERING, slotIds: [SLOT] },
    { template: TEMPLATE, courseOffering: id(99), slotIds: [] },
  ]));
  mock.method(CourseOffering, 'find', () => query([{ ...offering(), status: 'Closed' }]));
  mock.method(StudentSchedule, 'countDocuments', async () => 2);
  const result = await call(controller.getTemplate, { params: { id: TEMPLATE } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.assignedCount, 2);
  assert.equal(result.body.data.major, 'CS');
  assert.equal(result.body.data.semester, 3);
  assert.equal(result.body.data.offerings[0].offering.status, 'Closed');
  assert.deepEqual(result.body.data.offerings[0].slotIds, [SLOT]);
  assert.equal(result.body.data.offerings[1].offering, null);
});

test('schedule detail rejects invalid IDs and explains missing schedules', async () => {
  assert.equal((await call(controller.getTemplate, { params: { id: 'bad' } })).status, 400);
  mock.method(ScheduleTemplate, 'findById', () => query(null));
  const result = await call(controller.getTemplate, { params: { id: TEMPLATE } });
  assert.equal(result.status, 404);
  assert.match(result.body.error.hint, /schedule list/);
});

test('schedule detail endpoint permits staff and blocks student accounts', async () => {
  let role = 'COORDINATOR';
  const account = () => query({ ...student(), role, advisingStatus: 'ACTIVE', email: role.endsWith('_STUDENT') ? 'test@student.guc.edu.eg' : 'test@guc.edu.eg' });
  mock.method(User, 'findById', account);
  mock.method(Student, 'findById', account);
  mock.method(ScheduleTemplate, 'findById', () => query(template()));
  mock.method(ScheduleTemplateOffering, 'find', () => query([]));
  mock.method(CourseOffering, 'find', () => query([]));
  mock.method(StudentSchedule, 'countDocuments', async () => 0);
  await withHttp(async send => {
    assert.equal((await send('GET', `/templates/${TEMPLATE}`)).status, 401);
    for (role of ['COORDINATOR', 'ADMINISTRATOR', 'ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
      const response = await send('GET', `/templates/${TEMPLATE}`, role);
      assert.equal(response.status, role.endsWith('_STUDENT') ? 403 : 200);
    }
  });
});

test('Coordinator student ID lookup works before selecting a term', async () => {
  const found = mock.method(Student, 'find', () => query([student()]));
  const assignments = mock.method(StudentSchedule, 'find', () => { throw new Error('No term was selected'); });
  const result = await call(controller.searchSchedulingStudents, { user: { id: id(10), role: 'COORDINATOR' }, query: { searchBy: 'studentId', q: '64-12345' } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.students[0].studentId, '64-12345');
  assert.equal(result.body.data.students[0].assignment, null);
  assert.ok(found.mock.calls[0].arguments[0].studentId.test('64-12345'));
  assert.equal(assignments.mock.calls.length, 0);
});

test('created schedule can be read and edited using its saved revision and sections', async () => {
  writes();
  const saved = template();
  mock.method(ScheduleTemplate, 'create', async () => [saved]);
  mock.method(ScheduleTemplate, 'findById', () => query(saved));
  mock.method(StudentSchedule, 'exists', () => query(null));
  mock.method(StudentSchedule, 'countDocuments', async () => 0);
  mock.method(CourseOffering, 'find', () => query([offering()]));
  mock.method(ScheduleTemplateOffering, 'insertMany', async () => []);
  mock.method(ScheduleTemplateOffering, 'deleteMany', async () => {});
  assert.equal((await call(controller.createTemplate, { body: templateBody })).status, 201);
  const detail = await call(controller.getTemplate, { params: { id: TEMPLATE } });
  assert.equal(detail.status, 200);
  const result = await call(controller.updateTemplate, { params: { id: TEMPLATE }, body: { ...detail.body.data, name: 'Edited schedule' } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.name, 'Edited schedule');
  assert.equal(result.body.data.groupNumber, '1');
  assert.equal(result.body.data.revision, 1);
});

test('assignment search explains an Advising student with matching semester', async () => {
  mock.method(AcademicTerm, 'findById', () => query(term));
  mock.method(ScheduleTemplate, 'findById', () => query({ ...template(), semester: 7 }));
  mock.method(Student, 'find', () => query([]));
  mock.method(Student, 'findOne', () => query({ ...student(), studentId: '63-05570', semester: 7, type: 'Advising' }));
  const result = await call(controller.searchSchedulingStudents, { user: { role: 'COORDINATOR' }, query: { termId: TERM, templateId: TEMPLATE, q: '63-05570' } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.students, []);
  assert.match(result.body.data.assignmentFeedback.message, /Advising/);
  assert.match(result.body.data.assignmentFeedback.hint, /advising workflow/);
});

test('assignment search explains mismatched semester rather than hiding the student', async () => {
  mock.method(ScheduleTemplate, 'findById', () => query({ ...template(), semester: 7 }));
  mock.method(Student, 'find', () => query([]));
  mock.method(Student, 'findOne', () => query({ ...student(), semester: 6 }));
  const result = await call(controller.searchSchedulingStudents, { user: { role: 'COORDINATOR' }, query: { templateId: TEMPLATE, q: '64-12345' } });
  assert.equal(result.status, 200);
  assert.match(result.body.data.assignmentFeedback.message, /semester 6.*semester 7/);
});

test('assignment rejects Advising students even when major and semester match', async () => {
  const { saved } = writes();
  mock.method(Student, 'findOne', () => query({ ...student(), semester: 7, type: 'Advising' }));
  mock.method(ScheduleTemplate, 'findById', () => query({ ...template(), semester: 7 }));
  const result = await call(controller.assignStudent, { body: assignment });
  assert.equal(result.status, 409);
  assert.match(result.body.error.message, /Advising/);
  assert.match(result.body.error.hint, /advising workflow/);
  assert.equal(saved.mock.calls.length, 0);
});

test('active Normal semester 7 student can receive a matching semester 7 schedule', async () => {
  const { saved } = writes();
  mock.method(CourseOffering, 'findById', () => query({ ...offering(), eligibleSemesters: [7] }));
  mock.method(Student, 'findOne', () => query({ ...student(), semester: 7 }));
  mock.method(ScheduleTemplate, 'findById', () => query({ ...template(), semester: 7 }));
  const result = await call(controller.assignStudent, { body: assignment });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.status, 'Processed');
  assert.equal(saved.mock.calls.length, 1);
});

for (const role of ['NORMAL_STUDENT', 'ADVISING_STUDENT']) test(`${role} cannot read another student through any schedule route`, async () => {
  const account = { ...student(), role, type: role === 'NORMAL_STUDENT' ? 'Normal' : 'Advising', email: 'owner@student.guc.edu.eg' };
  mock.method(Student, 'findById', () => query(account));
  mock.method(AcademicTerm, 'findById', () => query(term));
  const lookup = mock.method(Student, 'findOne', filter => query(filter.studentId === account.studentId && filter._id === SID ? account : null));
  const schedule = mock.method(StudentSchedule, 'findOne', () => query(record()));
  await withHttp(async send => {
    for (const suffix of ['weekly-schedule', 'registered-courses', 'course/CSEN301', 'swap-destinations']) {
      const response = await send('GET', `/student/99-99999/${suffix}?termId=${TERM}`, role);
      assert.equal(response.status, 403);
      const body = await response.json();
      assert.equal(body.success, false);
      assert.equal(body.data, undefined);
    }
    assert.equal(schedule.mock.calls.length, 0);
    for (const call of lookup.mock.calls) assert.equal(call.arguments[0]._id, SID);
    const own = await send('GET', `/my/schedule?termId=${TERM}&studentId=99-99999`, role);
    assert.equal(own.status, 200);
    assert.equal((await own.json()).data.student.studentId, account.studentId);
    for (const path of ['/students', '/templates', `/templates/${TEMPLATE}`]) assert.equal((await send('GET', path, role)).status, 403);
  });
});
