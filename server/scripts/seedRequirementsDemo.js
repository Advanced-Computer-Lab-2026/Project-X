// Test data for Req 31 (staff view of advising students' weekly schedules) and
// Req 54-56 (academic history, transcript by attended year, transcript PDF).
//
//   node server/scripts/seedRequirementsDemo.js            read-only plan: connects, reads, writes nothing
//   node server/scripts/seedRequirementsDemo.js --apply    creates the test data in one transaction
//   node server/scripts/seedRequirementsDemo.js --remove   deletes what --apply created
//
// Everything goes into the existing term TERM_NAME. No term or offering is created:
//   - every advising student gets a schedule built from that term's existing Open offerings for the
//     student's major and semester (Group 1, or 2 if needed, with a clash-free choice of timetable options). Seat counters
//     of those offerings and slots go up by one per student, exactly as a real assignment would do;
//   - every advising student gets Summer, First-Makeup and Second-Makeup course records in RECORD_YEAR
//     (no record used those terms before).
// --apply refuses to run if an advising student already has a schedule in the term, or if any such
// course record exists, so --remove can only ever delete what this script created. --remove deletes
// every advising student's schedule in the term, returns the seats, and deletes those course records.
// Existing students, courses, offerings (apart from the seat counters), passwords and the Normal
// student's schedule are never modified. Requires MONGO_URI in server/.env and transaction support.
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import CourseRecord from '../models/CourseRecord.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { selectCourseSlots, assertCompleteCourses, assertNoClashes, SchedulingError } from '../services/schedulingRules.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });

const TERM_NAME = 'Winter 2026';
// Statuses cycle so each visibility state (Processed, Ready for Student Review, incomplete Draft)
// is covered several times.
const STATUS_CYCLE = ['Processed', 'Ready for Student Review', 'Draft'];

// Req 55: add the terms the transcript must show but the data never had.
const RECORD_YEAR = '2024-2025';
const NEW_RECORD_TERMS = ['Summer', 'First-Makeup', 'Second-Makeup'];
const RECORD_PLAN = [{ term: 'Summer', grade: 'B+' }, { term: 'First-Makeup', grade: 'C' }, { term: 'Second-Makeup', grade: 'D' }];

const mode = process.argv.includes('--remove') ? 'remove' : process.argv.includes('--apply') ? 'apply' : 'plan';
const normalize = (code = '') => String(code).replace(/\s+/g, '').toUpperCase();
const cohortOf = (offering) => (offering.eligibleCohorts || []).map((c) => `${c.major}:${c.semester}`);

async function getTerm() {
  const term = await AcademicTerm.findOne({ name: TERM_NAME }).lean();
  if (!term) throw new Error(`Academic term "${TERM_NAME}" does not exist.`);
  return term;
}

// The term only offers some semesters (Winter: 1, 3, 5, 7, 9). A student in another semester is
// assigned to the nearest offered semester of the same major, preferring the next one.
function cohortFor(student, offerings) {
  const semesters = [...new Set(offerings.flatMap(cohortOf).filter((key) => key.startsWith(`${student.major}:`)).map((key) => Number(key.split(':')[1])))];
  if (!semesters.length) return null;
  semesters.sort((a, b) => Math.abs(a - student.semester) - Math.abs(b - student.semester) || b - a);
  return semesters[0];
}

// One slot per required meeting for every course, taken from a single group, with one timetable
// option per course. Searches the option combinations (a handful per cohort) for one without clashes.
function buildTimetable(offerings, major, semester) {
  for (const group of ['1', '2']) {
    const candidates = offerings.map((offering) => {
      const options = [...new Set(offering.scheduleSlots.filter((s) => String(s.group) === group).map((s) => s.optionNumber ?? 1))].sort((a, b) => a - b);
      return options.flatMap((option) => {
        const slotIds = offering.scheduleSlots.filter((s) => String(s.group) === group && (s.optionNumber ?? 1) === option).map((s) => s._id);
        try { return [selectCourseSlots({ ...offering, course: offering.course }, slotIds, major, semester, group)]; }
        catch (error) { if (error instanceof SchedulingError) return []; throw error; }
      });
    });
    const pick = (index, chosen) => {
      if (index === candidates.length) return chosen;
      for (const snapshot of candidates[index]) {
        try { assertNoClashes([...chosen.flatMap((c) => c.slots.map((x) => ({ ...x, courseCode: c.courseCode }))), ...snapshot.slots.map((x) => ({ ...x, courseCode: snapshot.courseCode }))]); }
        catch (error) { if (error instanceof SchedulingError) continue; throw error; }
        const done = pick(index + 1, [...chosen, snapshot]);
        if (done) return done;
      }
      return null;
    };
    const snapshots = candidates.every((list) => list.length) ? pick(0, []) : null;
    if (snapshots) { assertCompleteCourses(snapshots); return { snapshots, group }; }
  }
  throw new Error(`No clash-free timetable for ${major} semester ${semester} in Group 1 or 2.`);
}

async function loadStudents() {
  const students = await Student.find({ type: 'Advising' }).sort({ studentId: 1 }).lean();
  if (!students.length) throw new Error('No advising students found. Run the identity/advising seed first.');
  return students;
}

// Catalogue courses from earlier semesters that the student has no record of yet.
async function recordCourses(student) {
  const existing = new Set((await CourseRecord.find({ student: student._id }).select('courseCode').lean()).map((r) => normalize(r.courseCode)));
  const candidates = await Course.find({ 'curriculumPlacements.semester': { $lte: 4 } }).sort({ code: 1 }).lean();
  return candidates.filter((c) => (c.curriculumPlacements || []).some((p) => p.semester <= 4 && ['Common', student.major].includes(p.scope))
    && !existing.has(normalize(c.code))).slice(0, RECORD_PLAN.length);
}

async function plan() {
  const term = await getTerm();
  const students = await loadStudents();
  if (await StudentSchedule.exists({ academicTerm: term._id, student: { $in: students.map((s) => s._id) } })) {
    return { alreadyApplied: true };
  }
  if (await CourseRecord.exists({ academicYear: RECORD_YEAR, term: { $in: NEW_RECORD_TERMS } })) {
    throw new Error(`Course records for ${NEW_RECORD_TERMS.join('/')} ${RECORD_YEAR} already exist. Refusing to seed so --remove stays safe.`);
  }
  const offerings = await CourseOffering.find({ academicTerm: term._id, status: 'Open' }).populate('course').lean();
  const timetables = new Map(); // "CS:7" -> snapshots, built once per cohort
  const plans = [];
  for (const [index, student] of students.entries()) {
    const semester = cohortFor(student, offerings);
    if (semester == null) throw new Error(`${TERM_NAME} has no Open offerings for ${student.major} (${student.email}).`);
    const key = `${student.major}:${semester}`;
    if (!timetables.has(key)) timetables.set(key, buildTimetable(offerings.filter((o) => cohortOf(o).includes(key)), student.major, semester));
    plans.push({ student, semester, key, status: STATUS_CYCLE[index % STATUS_CYCLE.length] });
  }
  const records = [];
  for (const { student } of plans) {
    const picked = await recordCourses(student);
    if (picked.length < RECORD_PLAN.length) throw new Error(`Not enough unused catalogue courses for ${student.email}.`);
    picked.forEach((course, i) => records.push({
      student: student._id, courseCode: course.code, courseName: course.name,
      creditHours: course.creditHours ?? course.contactHours?.total ?? 4,
      semester: (course.curriculumPlacements.find((p) => p.semester <= 4) || {}).semester,
      academicYear: RECORD_YEAR, term: RECORD_PLAN[i].term, status: 'passed', grade: RECORD_PLAN[i].grade, _email: student.email,
    }));
  }
  return { term, timetables, plans, records };
}

// An incomplete draft is the same timetable with its last multi-slot course missing one slot.
function draftOf(snapshots) {
  const index = snapshots.map((c) => c.slots.length).lastIndexOf(Math.max(...snapshots.map((c) => c.slots.length)));
  const course = snapshots[index], dropped = course.slots.at(-1);
  const courses = snapshots.map((c, i) => (i === index ? { ...c, slots: c.slots.slice(0, -1) } : c));
  return { courses, issue: `${course.courseCode} still needs its ${dropped.type.toLowerCase()} slot.` };
}

function printPlan({ timetables, plans, records }) {
  console.log(`Term: "${TERM_NAME}" (existing). No term or offering is created; seat counters go up by one per student.`);
  for (const [key, { snapshots, group }] of timetables) {
    console.log(`Timetable ${key} (Group ${group}):`);
    snapshots.forEach((c) => console.log(`  ${c.courseCode}: ${c.slots.map((s) => `${s.type} ${s.meetingNumber ?? 1} ${s.day.slice(0, 3)} P${s.period}`).join(', ')}`));
  }
  console.log('Student schedules:');
  plans.forEach(({ student, key, status }) => console.log(`  ${student.studentId} ${student.email} (${student.major} sem ${student.semester} -> ${key}): ${status}${status === 'Draft' ? ' (incomplete: one slot missing)' : ''}`));
  console.log(`Course records (${RECORD_YEAR}): ${records.length} (${NEW_RECORD_TERMS.join(', ')} for each student)`);
}

// Adds (+1) or returns (-1) one seat per course and selected slot.
async function moveSeats(courses, delta, session) {
  for (const course of courses) {
    const offering = await CourseOffering.findById(course.offeringId).session(session);
    if (!offering) throw new Error(`Offering for ${course.courseCode} is missing.`);
    const next = (offering.enrolledCount || 0) + delta;
    if (next < 0 || next > offering.capacity) throw new Error(`${course.courseCode} has no seat capacity or its counts need reconciliation.`);
    offering.enrolledCount = next;
    for (const slot of offering.scheduleSlots) {
      if (!course.slots.some((s) => String(s.slotId) === String(slot._id))) continue;
      const count = (slot.enrolledCount || 0) + delta;
      if (count < 0 || count > slot.capacity) throw new Error(`${course.courseCode} ${slot.type} group ${slot.group} has no seat capacity or its counts need reconciliation.`);
      slot.enrolledCount = count;
    }
    offering.markModified('scheduleSlots'); await offering.save({ session });
  }
}

async function apply() {
  const data = await plan();
  if (data.alreadyApplied) { console.log('Advising schedules already exist in this term. Nothing changed. Run --remove first to recreate them.'); return; }
  printPlan(data);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      for (const { student, key, status } of data.plans) {
        const draft = status === 'Draft';
        const { snapshots, group } = data.timetables.get(key);
        const { courses, issue } = draft ? draftOf(snapshots) : { courses: snapshots, issue: null };
        await StudentSchedule.create([{ student: student._id, academicTerm: data.term._id, status, complete: !draft,
          validationIssues: draft ? [issue] : [], groupNumber: group, courses, processedAt: status === 'Processed' ? new Date() : undefined }], { session });
        await moveSeats(courses, 1, session);
      }
      await CourseRecord.insertMany(data.records.map(({ _email, ...record }) => record), { session });
    });
    console.log('Test data created. Remove it later with: node server/scripts/seedRequirementsDemo.js --remove');
  } finally { await session.endSession(); }
}

async function remove() {
  const term = await getTerm();
  const students = await Student.find({ type: 'Advising' }).select('_id').lean();
  const ids = students.map((s) => s._id);
  const session = await mongoose.startSession();
  try {
    let counts = {};
    await session.withTransaction(async () => {
      const schedules = await StudentSchedule.find({ academicTerm: term._id, student: { $in: ids } }).session(session);
      for (const schedule of schedules) await moveSeats(schedule.courses, -1, session);
      counts = {
        schedules: (await StudentSchedule.deleteMany({ _id: { $in: schedules.map((s) => s._id) } }, { session })).deletedCount,
        records: (await CourseRecord.deleteMany({ student: { $in: ids }, academicYear: RECORD_YEAR, term: { $in: NEW_RECORD_TERMS } }, { session })).deletedCount,
      };
    });
    console.log(`Removed test data: ${JSON.stringify(counts)}`);
  } finally { await session.endSession(); }
}

try {
  if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI in server/.env.');
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
  if (mode === 'apply') await apply();
  else if (mode === 'remove') await remove();
  else {
    const data = await plan();
    if (data.alreadyApplied) console.log('Advising schedules already exist in this term. Use --remove to delete them.');
    else { printPlan(data); console.log('\nRead-only plan. Nothing was written. Re-run with --apply to create it.'); }
  }
} catch (error) {
  console.error(`Seed ${mode} failed: ${error.message}`);
  console.error('No partial transaction was committed. Check MONGO_URI, the term, its offerings and the advising accounts, then retry.');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
