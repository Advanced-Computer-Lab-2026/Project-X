// Repair missing academic metadata in the explicitly named test database.
// Preview: node scripts/restoreStudentAcademicData.js --db test
// Apply:   node scripts/restoreStudentAcademicData.js --db test --apply --test-assumptions
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import StudentSchedule from '../models/StudentSchedule.js';
import Student from '../models/Student.js';
import { buildCourses, normalizeCode, DEV_ASSUMPTIONS } from '../seed/curriculum/plan.js';
import { assertCompleteCourses, selectCourseSlots } from '../services/schedulingRules.js';

const FIELDS = ['creditHours', 'type', 'major', 'recommendedSemester', 'offeringSeason'];
const missing = value => value == null || value === '';
const ASSUMPTION_LABEL = 'TEST DATA ASSUMPTION: ';

export function planRestoration(courses, schedules, records) {
  const catalogue = new Map();
  for (const course of courses) {
    const code = normalizeCode(course.code);
    if (catalogue.has(code)) throw new Error(`Duplicate normalized course code: ${course.code}. Resolve duplicates before applying.`);
    catalogue.set(code, { ...course });
  }
  const updates = [];
  const unresolved = [];
  for (const { record } of buildCourses({ devAssumptions: true }).courses) {
    const existing = catalogue.get(normalizeCode(record.code));
    if (!existing) { unresolved.push(`Missing curriculum course ${record.code}`); continue; }
    const fields = Object.fromEntries(FIELDS.filter(field => missing(existing[field])).map(field => [field, record[field]]));
    if (!Object.keys(fields).length) continue;
    const notes = new Set(existing.curriculumFlags || []);
    for (const field of Object.keys(fields)) {
      const assumption = DEV_ASSUMPTIONS[field] || (field === 'major' ? DEV_ASSUMPTIONS.sharedCourse : field === 'type' ? DEV_ASSUMPTIONS.courseType : null);
      if (assumption) notes.add(ASSUMPTION_LABEL + assumption);
    }
    if (missing(existing.recommendedSemester) && !record.curriculumPlacements.length) notes.add(ASSUMPTION_LABEL + DEV_ASSUMPTIONS.languageSemester);
    fields.curriculumFlags = [...notes];
    updates.push({ id: existing._id, code: existing.code, before: existing, fields });
    Object.assign(existing, fields);
  }
  const scheduleUpdates = [];
  const recordUpdates = [];
  const conflicts = [];
  const checkCredit = (item, label) => {
    const course = catalogue.get(normalizeCode(item.courseCode));
    if (!course) { conflicts.push(`${label}: catalogue course ${item.courseCode} is missing.`); return null; }
    if (missing(item.creditHours)) return course.creditHours;
    if (item.creditHours !== course.creditHours) conflicts.push(`${label}: ${item.courseCode} has ${item.creditHours} hours; catalogue has ${course.creditHours}. Existing value is preserved.`);
    return null;
  };
  for (const schedule of schedules) {
    const fields = {};
    for (const [index, item] of (schedule.courses || []).entries()) {
      const hours = checkCredit(item, `Schedule ${schedule._id}`);
      if (hours != null) fields[`courses.${index}.creditHours`] = hours;
    }
    if (Object.keys(fields).length) scheduleUpdates.push({ id: schedule._id, fields });
  }
  for (const record of records) {
    const hours = checkCredit(record, `Course record ${record._id}`);
    if (hours != null) recordUpdates.push({ id: record._id, fields: { creditHours: hours } });
  }
  return { updates, scheduleUpdates, recordUpdates, unresolved, conflicts };
}

async function run() {
  dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
  const args = process.argv.slice(2);
  if (args[args.indexOf('--db') + 1] !== 'test' || !args.includes('--db')) throw new Error('Specify --db test. This repair cannot target other databases.');
  const apply = args.includes('--apply');
  if (apply && !args.includes('--test-assumptions')) throw new Error('Apply requires --test-assumptions: the workbook does not define official credit hours, course types or seasons.');
  if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI in server/.env before retrying.');
  await mongoose.connect(process.env.MONGO_URI, { dbName: 'test', autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    if (mongoose.connection.name !== 'test') throw new Error('Connected to the wrong database. Nothing was changed.');
    let report;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const [courses, schedules, records, students] = await Promise.all([
          Course.find().session(session).lean(), StudentSchedule.find().session(session).lean(),
          CourseRecord.find().session(session).lean(), Student.find().session(session).select('_id studentId type major semester').lean(),
        ]);
        const plan = planRestoration(courses, schedules, records);
        if (plan.unresolved.length || plan.conflicts.length) throw new Error([...plan.unresolved, ...plan.conflicts].join('\n'));
        for (const update of plan.updates) await new Course({ ...update.before, ...update.fields }).validate();
        const byCourse = new Map(courses.map(course => [String(course._id), course]));
        const offerings = await mongoose.connection.db.collection('courseofferings').find({}, { session }).toArray();
        const byOffering = new Map(offerings.map(offering => [String(offering._id), offering]));
        const timetableIssues = [];
        for (const schedule of schedules) {
          if (schedule.status !== 'Draft') {
            try { assertCompleteCourses(schedule.courses); } catch (error) { timetableIssues.push({ schedule: String(schedule._id), issue: error.message }); }
          }
          for (const course of schedule.courses || []) {
            const offering = byOffering.get(String(course.offeringId));
            if (!offering || String(offering.academicTerm) !== String(schedule.academicTerm)) throw new Error(`Schedule ${schedule._id} has a missing or wrong-term offering.`);
            const student = students.find(item => String(item._id) === String(schedule.student));
            if (!student) throw new Error(`Schedule ${schedule._id} has no student.`);
            try {
              selectCourseSlots({ ...offering, course: byCourse.get(String(offering.course)) }, course.slots.map(slot => slot.slotId), student.major, student.semester);
            } catch (error) { timetableIssues.push({ schedule: String(schedule._id), course: course.courseCode, issue: error.message }); }
          }
        }
        report = { mode: apply ? 'apply' : 'preview', database: 'test',
          coursesToFill: plan.updates.length, schedulesToFill: plan.scheduleUpdates.length, courseRecordsToFill: plan.recordUpdates.length,
          courseFields: FIELDS, assumptions: DEV_ASSUMPTIONS,
          existingTimetableIssues: timetableIssues,
          students: students.map(student => ({ studentId: student.studentId,
            passedCourses: records.filter(record => String(record.student) === String(student._id) && record.status === 'passed').length,
            schedules: schedules.filter(schedule => String(schedule.student) === String(student._id)).length })),
        };
        if (!apply || !(plan.updates.length + plan.scheduleUpdates.length + plan.recordUpdates.length)) return;
        const backupDir = path.resolve(process.env.LOCALAPPDATA || process.env.TEMP, 'Project-X', 'academic-data-backups');
        await mkdir(backupDir, { recursive: true });
        const backupPath = path.join(backupDir, `test-academics-${Date.now()}.json`);
        // No credentials or account documents are included in the backup.
        await writeFile(backupPath, JSON.stringify({ database: 'test', createdAt: new Date(), courses, schedules, records }, null, 2), { flag: 'wx' });
        report.backup = backupPath;
        for (const update of plan.updates) await Course.updateOne({ _id: update.id }, { $set: update.fields }, { session, runValidators: true });
        for (const update of plan.scheduleUpdates) await StudentSchedule.updateOne({ _id: update.id }, { $set: update.fields }, { session, runValidators: true });
        for (const update of plan.recordUpdates) await CourseRecord.updateOne({ _id: update.id }, { $set: update.fields }, { session, runValidators: true });
      });
    } finally { await session.endSession(); }
    console.log(JSON.stringify(report, null, 2));
  } finally { await mongoose.disconnect(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(error => {
    if (['MongooseServerSelectionError', 'MongoNetworkError', 'MongoServerError'].includes(error.name)) {
      console.error(`Restoration failed (${error.name}). Check Atlas connectivity and database permissions, then retry the preview.`);
    } else console.error(`Restoration stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
