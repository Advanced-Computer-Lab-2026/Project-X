// Explicit opt-in only. Creates an isolated demo term once; never clears collections
// or modifies existing students, courses, assignments or authentication credentials.
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import AcademicTerm from '../models/AcademicTerm.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { selectCourseSlots, assertCompleteCourses } from '../services/schedulingRules.js';
dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
const name = 'Scheduling Demo - FR28-34-49';
if (!process.argv.includes('--apply')) {
  console.log('Preview only: creates one isolated demo term, two demo courses, three groups, two normal and three advising demo accounts.');
  console.log('Set SCHEDULING_DEMO_PASSWORD in server/.env, then run with --apply after reviewing docs/scheduling.md.');
} else {
  let session;
  try {
    if (!process.env.MONGO_URI || !process.env.SCHEDULING_DEMO_PASSWORD || process.env.SCHEDULING_DEMO_PASSWORD.length < 12) {
      throw new Error('Set MONGO_URI and a SCHEDULING_DEMO_PASSWORD of at least 12 characters in server/.env.');
    }
    await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
    if (await AcademicTerm.exists({ name })) {
      console.log('Demo term already exists. Nothing changed. Inspect it instead of resetting it.');
    } else {
      // Preflight indexes/collections before transactions. This is deliberately
      // explicit because existing collections may have duplicate legacy records.
      for (const model of [AcademicTerm, Course, CourseOffering, ScheduleTemplate, ScheduleTemplateOffering, Student, StudentSchedule]) await model.createIndexes();
      const passwordHash = await bcrypt.hash(process.env.SCHEDULING_DEMO_PASSWORD, 12);
      session = await mongoose.startSession();
      await session.withTransaction(async () => {
        const year = new Date().getFullYear();
        const [term] = await AcademicTerm.create([{ name, termStart: `${year}-01-01`, termEnd: `${year + 1}-12-31`,
          teachingStart: `${year}-01-02`, teachingEnd: `${year + 1}-12-01`, advisingDeadline: `${year + 1}-11-01`, swapDeadline: `${year + 1}-11-01` }], { session });
        const courses = await Course.create(['A','B'].map(letter => ({ code: `DEMO-SCHED-${letter}`, name: `Scheduling demonstration ${letter}`, creditHours: 3,
          type: 'core', major: 'CS', recommendedSemester: 3, offeringSeason: 'Winter', prerequisites: [] })), { session });
        const offerings = [];
        for (const [index, course] of courses.entries()) {
          const [offering] = await CourseOffering.create([{ course: course._id, academicTerm: term._id, status: 'Open',capacity:30,
            eligibleMajors:['CS'],eligibleSemesters:[3],scheduleSlots:['1','2'].flatMap(group => ['Lecture','Tutorial','Lab'].map((type,n) => ({
              type,group,day:(group==='1'?['Sunday','Monday','Tuesday']:['Wednesday','Thursday','Saturday'])[n],period:index + 1,startTime:index ? '11:00':'09:00',endTime:index ? '12:00':'10:00',
              location:`DEMO-${group}-${index}-${n}`,capacity:15,enrolledCount:0,
            }))) }], { session });
          offerings.push(offering);
        }
        const groups=[];
        for (const group of ['1','2','3']) {
          const [template] = await ScheduleTemplate.create([{name:`Demo group ${group}`,major:'CS',semester:3,groupNumber:group,academicTerm:term._id,published:true}],{session});
          const selected=group==='3'?[offerings[0]]:offerings;
          const entries=selected.map(o=>({template:template._id,courseOffering:o._id,slotIds:o.scheduleSlots.filter(s=>s.group===(group==='3'?'1':group)).map(s=>s._id)}));
          await ScheduleTemplateOffering.insertMany(entries,{session});
          const snapshots=selected.map((o,i)=>selectCourseSlots({...o.toObject(),course:courses.find(c=>String(c._id)===String(o.course))},entries[i].slotIds,'CS',3));
          assertCompleteCourses(snapshots);groups.push({template,courses:snapshots});
        }
        const scenarios=[['normal1','Normal','Processed',0],['normal2','Normal','Processed',1],['advising-draft','Advising','Draft',0],['advising-review','Advising','Ready for Student Review',0],['advising-processed','Advising','Processed',0]];
        for (const [index,[label,type,status,groupIndex]] of scenarios.entries()) {
          const [student]=await Student.create([{studentId:`99-9900${index}`,fullName:`Scheduling Demo ${label}`,email:`scheduling.demo.${label}@student.guc.edu.eg`,passwordHash,
            role:type==='Normal'?'NORMAL_STUDENT':'ADVISING_STUDENT',accountStatus:'ACTIVE',type,gpa:2,faculty:'MET',major:'CS',semester:3,
            standing:'Good Academic Standing',active:true,workflowStatus:type==='Normal'?'Schedule Assigned':status}],{session});
          const g=groups[groupIndex];
          await StudentSchedule.create([{student:student._id,academicTerm:term._id,template:type==='Normal'?g.template._id:undefined,
            groupNumber:type==='Normal'?g.template.groupNumber:undefined,status,complete:status!=='Draft',validationIssues:status==='Draft'?['Demo draft awaiting advisor validation']:[],
            courses:g.courses,processedAt:status==='Processed'?new Date():undefined}],{session});
          for (const snapshot of g.courses) {
            const o=offerings.find(item=>String(item._id)===String(snapshot.offeringId));o.enrolledCount++;
            for(const s of o.scheduleSlots)if(snapshot.slots.some(selected=>String(selected.slotId)===String(s._id)))s.enrolledCount++;
          }
        }
        for(const o of offerings)await o.save({session});
      });
      console.log('Demo created. Accounts: scheduling.demo.normal1, normal2, advising-draft, advising-review, advising-processed @student.guc.edu.eg. Use the password from server/.env.');
    }
  } catch(error) {
    console.error('Demo setup failed:',error.name, 'Check configuration, unique demo identifiers, indexes and MongoDB transaction support. No transaction was partially committed.');
    process.exitCode=1;
  } finally { if(session)await session.endSession();await mongoose.disconnect(); }
}
