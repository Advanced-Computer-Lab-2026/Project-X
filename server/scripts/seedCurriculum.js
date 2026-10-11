// Curriculum and development-schedule seed.
//
//   node server/scripts/seedCurriculum.js                      offline preview, no database connection
//   node server/scripts/seedCurriculum.js --dev-assumptions    preview with the labelled development assumptions
//   ... --compare --db <name>_dev                              read-only comparison with a development database
//   ... --apply   --db <name>_dev                              write to a development database
//
// Other flags: --official-only (no synthetic data), --full (list every record), --json <file> (write the plan).
//
// Safety rules: the default mode never connects; writing needs --apply AND --db; the database name must
// end in "_dev" and may not be a protected or default database; existing records are never overwritten
// (courses are the only records that can be updated, field by field); nothing is ever deleted; existing
// users, passwords of existing accounts, advising students and student course records are never touched.
// New synthetic accounts get a fresh hash of SEED_INITIAL_PASSWORD (the project's seeded-account
// password); the value is never printed and no stored hash is read or copied.
import { writeFileSync } from 'node:fs';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Course from '../models/Course.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import Student from '../models/Student.js';
import { User } from '../models/User.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { hashPassword } from '../utils/password.js';
import { buildPlan, normalizeCode, SYNTHETIC_LABEL } from '../seed/curriculum/plan.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const mode = flag('--apply') ? 'apply' : flag('--compare') ? 'compare' : 'offline';
const PROTECTED_DATABASES = ['test', 'admin', 'local', 'config'];
const COURSE_FIELDS = ['code', 'name', 'creditHours', 'type', 'major', 'recommendedSemester', 'offeringSeason', 'prerequisites'];
const PLACEHOLDER_HASH = '<hashed from SEED_INITIAL_PASSWORD at apply time>';

const offeringDocument = ({ courseCode, courseName, creditHours, placements, ...document }) => document;
const termDocument = ({ key, season, ...document }) => document;
const scheduleDocument = ({ studentId, ...document }) => ({ ...document, processedAt: new Date() });

function databaseName() {
  const name = option('--db');
  if (!name) throw new Error('Name the development database with --db <name>_dev.');
  const defaultName = (() => { try { return new URL(process.env.MONGO_URI).pathname.replace(/^\//, ''); } catch { return ''; } })();
  if (!/_dev$/.test(name) || PROTECTED_DATABASES.includes(name) || name === defaultName) {
    throw new Error(`Refusing database "${name}". The seed only works on a database whose name ends in "_dev" and is not the application's default database.`);
  }
  return name;
}

// Runs every planned record through its Mongoose model, without a database connection.
async function validateWithModels(plan) {
  const errors = [];
  const check = async (Model, document, label) => {
    try { await new Model(document).validate(); } catch (error) { errors.push(`${label}: ${error.message}`); }
  };
  for (const course of plan.courses) if (!course.unresolved.length) await check(Course, course.record, `Course ${course.record.code}`);
  for (const term of plan.terms) await check(AcademicTerm, termDocument(term), `Term ${term.name}`);
  for (const offering of plan.offerings) await check(CourseOffering, offeringDocument(offering), `Offering ${offering.courseCode}`);
  for (const template of plan.templates) await check(ScheduleTemplate, template, `Group ${template.name}`);
  for (const link of plan.templateOfferings) await check(ScheduleTemplateOffering, link, `Group link ${link._id}`);
  for (const student of plan.students) await check(Student, { ...student, passwordHash: PLACEHOLDER_HASH }, `Student ${student.studentId}`);
  for (const schedule of plan.schedules) await check(StudentSchedule, scheduleDocument(schedule), `Schedule ${schedule.studentId}`);
  for (const member of plan.staff) await check(User, { ...member, passwordHash: PLACEHOLDER_HASH }, `Staff ${member.email}`);
  return errors;
}

// Compares the plan with a database. Read-only. Returns what an apply would do.
async function compare(plan) {
  const actions = { insert: [], update: [], unchanged: [], conflict: [] };
  const note = (kind, collection, label, detail = '') => actions[kind].push({ collection, label, detail });
  const existingCourses = new Map((await Course.find().lean()).map((course) => [normalizeCode(course.code), course]));
  const courseIds = new Map();
  for (const course of plan.courses) {
    if (course.unresolved.length) continue;
    const existing = existingCourses.get(normalizeCode(course.record.code));
    courseIds.set(course.record._id, existing ? String(existing._id) : course.record._id);
    if (!existing) { note('insert', 'courses', course.record.code, course.record.name); continue; }
    const changes = COURSE_FIELDS.filter((field) => JSON.stringify(existing[field]) !== JSON.stringify(course.record[field]))
      .map((field) => `${field}: ${JSON.stringify(existing[field])} -> ${JSON.stringify(course.record[field])}`);
    note(changes.length ? 'update' : 'unchanged', 'courses', `${course.record.code} (${existing._id})`, changes.join('; '));
  }
  const sameOrConflict = async (Model, collection, filter, planned, label) => {
    const existing = await Model.findOne(filter).select('_id').lean();
    if (!existing) note('insert', collection, label);
    else if (String(existing._id) === planned._id) note('unchanged', collection, label);
    else note('conflict', collection, label, `a different record (${existing._id}) already uses this key; it is left untouched`);
  };
  for (const term of plan.terms) await sameOrConflict(AcademicTerm, 'academicterms', { name: term.name }, term, term.name);
  for (const offering of plan.offerings) await sameOrConflict(CourseOffering, 'courseofferings', { course: courseIds.get(offering.course), academicTerm: offering.academicTerm }, offering, offering.courseCode);
  for (const template of plan.templates) await sameOrConflict(ScheduleTemplate, 'scheduletemplates', { academicTerm: template.academicTerm, $or: [{ name: template.name }, { major: template.major, semester: template.semester, groupNumber: template.groupNumber }] }, template, template.name);
  for (const link of plan.templateOfferings) await sameOrConflict(ScheduleTemplateOffering, 'scheduletemplateofferings', { template: link.template, courseOffering: link.courseOffering }, link, link._id);
  for (const student of plan.students) await sameOrConflict(Student, 'students', { $or: [{ studentId: student.studentId }, { email: student.email }] }, student, student.studentId);
  for (const schedule of plan.schedules) await sameOrConflict(StudentSchedule, 'studentschedules', { student: schedule.student, academicTerm: schedule.academicTerm }, schedule, schedule.studentId);
  for (const member of plan.staff) await sameOrConflict(User, 'users', { email: member.email }, member, member.email);
  return { actions, courseIds };
}

async function apply(plan, { actions, courseIds }) {
  const inserting = (collection, label) => actions.insert.some((action) => action.collection === collection && action.label === label);
  const accounts = plan.students.filter((student) => inserting('students', student.studentId)).length + plan.staff.filter((member) => inserting('users', member.email)).length;
  let passwordHash;
  if (accounts) {
    const password = process.env.SEED_INITIAL_PASSWORD;
    if (!password || password.length < 12) throw new Error('SEED_INITIAL_PASSWORD (12 or more characters) must be set in server/.env for the synthetic accounts.');
    passwordHash = await hashPassword(password);
  }
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const options = { session };
      const newCourses = plan.courses.filter((course) => !course.unresolved.length && inserting('courses', course.record.code));
      if (newCourses.length) await Course.insertMany(newCourses.map((course) => course.record), options);
      for (const course of plan.courses) {
        const id = courseIds.get(course.record._id);
        if (!id || !actions.update.some((action) => action.collection === 'courses' && action.label.startsWith(`${course.record.code} (`))) continue;
        await Course.updateOne({ _id: id }, { $set: Object.fromEntries(COURSE_FIELDS.map((field) => [field, course.record[field]])) }, { ...options, runValidators: true });
      }
      const insert = async (Model, collection, items, label, shape = (item) => item) => {
        const documents = items.filter((item) => inserting(collection, label(item))).map(shape);
        if (documents.length) await Model.insertMany(documents, options);
      };
      await insert(AcademicTerm, 'academicterms', plan.terms, (term) => term.name, termDocument);
      await insert(CourseOffering, 'courseofferings', plan.offerings, (offering) => offering.courseCode, (offering) => ({ ...offeringDocument(offering), course: courseIds.get(offering.course) }));
      await insert(ScheduleTemplate, 'scheduletemplates', plan.templates, (template) => template.name);
      await insert(ScheduleTemplateOffering, 'scheduletemplateofferings', plan.templateOfferings, (link) => link._id);
      await insert(Student, 'students', plan.students, (student) => student.studentId, (student) => ({ ...student, passwordHash }));
      await insert(StudentSchedule, 'studentschedules', plan.schedules, (schedule) => schedule.studentId, scheduleDocument);
      await insert(User, 'users', plan.staff, (member) => member.email, (member) => ({ ...member, passwordHash }));
    });
  } finally { await session.endSession(); }
}

function printPlan(plan, modelErrors, comparison) {
  const line = (text = '') => console.log(text);
  const full = flag('--full');
  line(`MODE: ${mode === 'offline' ? 'offline preview (no database connection, nothing written)' : mode === 'compare' ? `read-only comparison with "${option('--db')}"` : `APPLY to "${option('--db')}"`}`);
  line(`SYNTHETIC LABEL: ${SYNTHETIC_LABEL}`);
  line('\nASSUMPTIONS IN USE');
  const assumptions = Object.entries(plan.assumptions);
  if (!assumptions.length) line('  none (run with --dev-assumptions to apply the labelled development assumptions)');
  for (const [name, text] of assumptions) line(`  - ${name}: ${text}`);
  line('\nBLOCKERS');
  for (const blocker of plan.blockers.length ? plan.blockers : ['none']) line(`  - ${blocker}`);
  line('\nVALIDATION');
  const errors = [...plan.errors, ...modelErrors];
  for (const error of errors.length ? errors : ['passed: course codes unique, prerequisites exist with no cycles, every record accepted by its model, no clashes inside any group, no room booked twice']) line(`  - ${error}`);

  const official = plan.courses.filter((course) => course.official), writable = official.filter((course) => !course.unresolved.length);
  line('\nSUMMARY (what a first run on an empty development database would insert)');
  line(`  courses, official     ${writable.length} of ${official.length} writable`);
  line(`  courses, synthetic    ${plan.courses.length - official.length} elective stand-ins`);
  line(`  academic terms        ${plan.terms.length} (synthetic)`);
  line(`  course offerings      ${plan.offerings.length} (synthetic), with ${plan.offerings.reduce((sum, offering) => sum + offering.scheduleSlots.length, 0)} timetable slots`);
  line(`  schedule groups       ${plan.templates.length} (synthetic), with ${plan.templateOfferings.length} course links`);
  line(`  normal students       ${plan.students.length} (synthetic)`);
  line(`  processed schedules   ${plan.schedules.length} (synthetic)`);
  line(`  staff accounts        ${plan.staff.length} (synthetic, development-only)`);
  line('  updates               0 on an empty database; --compare lists field-level course updates against a real one');
  line('  deletions             0 (this script never deletes)');

  line('\nCOURSES');
  for (const course of plan.courses) {
    const { record, hours } = course;
    line(`  ${course.official ? 'OFFICIAL ' : 'SYNTHETIC'} ${record.code.padEnd(12)} ${record.name}`);
    line(`            _id ${record._id} | contact hours L/T/Lab/total ${hours.lecture ?? '?'}/${hours.tutorial ?? '?'}/${hours.lab ?? '?'}/${hours.total} | credit hours ${record.creditHours ?? 'UNRESOLVED'} | type ${record.type ?? 'UNRESOLVED'} | major ${record.major} | semester ${record.recommendedSemester ?? 'UNRESOLVED'} | season ${record.offeringSeason ?? 'UNRESOLVED'}`);
    line(`            prerequisites ${record.prerequisites.join(', ') || 'none'} | source rows ${course.source.rows.join(', ')}`);
    for (const note of course.flags) line(`            FLAG: ${note}`);
  }
  const sample = (items) => (full ? items : items.slice(0, 3));
  const more = (items) => { if (!full && items.length > 3) line(`  ... ${items.length - 3} more (use --full or --json <file> to list all)`); };
  line('\nACADEMIC TERMS (synthetic)');
  for (const term of plan.terms) line(`  ${term._id} ${term.name} | ${term.termStart} to ${term.termEnd} | teaching ${term.teachingStart} to ${term.teachingEnd} | advising deadline ${term.advisingDeadline} | swap deadline ${term.swapDeadline}`);
  line('\nCOURSE OFFERINGS AND SLOTS (synthetic)');
  for (const offering of sample(plan.offerings)) {
    line(`  ${offering._id} ${offering.courseCode} | term ${offering.academicTerm} | majors ${offering.eligibleMajors.join('/')} | semesters ${offering.eligibleSemesters.join(',')} | capacity ${offering.capacity} | assigned ${offering.enrolledCount}`);
    for (const slot of offering.scheduleSlots) line(`      ${slot._id} ${slot.type.padEnd(8)} group ${slot.group} | ${slot.day.padEnd(9)} period ${slot.period} ${slot.startTime}-${slot.endTime} | room ${slot.location} | seats ${slot.enrolledCount}/${slot.capacity}`);
  }
  more(plan.offerings);
  line('\nSCHEDULE GROUPS (synthetic)');
  for (const template of sample(plan.templates)) line(`  ${template._id} ${template.name} | ${template.major} semester ${template.semester} group ${template.groupNumber} | term ${template.academicTerm} | ${plan.templateOfferings.filter((link) => link.template === template._id).length} courses`);
  more(plan.templates);
  line('\nNORMAL STUDENTS (synthetic)');
  for (const student of sample(plan.students)) line(`  ${student._id} ${student.studentId} ${student.fullName} | ${student.email} | ${plan.schedules.some((schedule) => schedule.studentId === student.studentId) ? 'assigned to group 1' : 'unassigned'}`);
  more(plan.students);
  line('\nSTAFF ACCOUNTS (synthetic, development-only)');
  for (const member of plan.staff) line(`  ${member._id} ${member.email} | ${member.fullName} | ${member.role} | ${member.accountStatus} | password: fresh hash of SEED_INITIAL_PASSWORD, value never printed`);

  if (comparison) {
    line('\nCOMPARISON WITH THE DATABASE');
    for (const kind of ['insert', 'update', 'conflict', 'unchanged']) {
      const items = comparison.actions[kind];
      line(`  ${kind.toUpperCase()}: ${items.length}`);
      if (kind !== 'unchanged' || full) for (const item of kind === 'insert' && !full ? items.slice(0, 10) : items) line(`    ${item.collection} ${item.label}${item.detail ? ` | ${item.detail}` : ''}`);
    }
  }
}

const plan = buildPlan({ devAssumptions: flag('--dev-assumptions'), synthetic: !flag('--official-only') });
const modelErrors = await validateWithModels(plan);
if (option('--json')) writeFileSync(option('--json'), JSON.stringify(plan, null, 2));

let comparison, exitCode = plan.errors.length || modelErrors.length ? 1 : 0;
try {
  if (mode !== 'offline') {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is required in server/.env.');
    const target = databaseName();
    await mongoose.connect(process.env.MONGO_URI, { dbName: target, serverSelectionTimeoutMS: 15000, autoIndex: false, autoCreate: false });
    // Trust the server's answer, not the argument: stop unless the open connection is on the named database.
    const connected = mongoose.connection.db.databaseName;
    if (connected !== target) throw new Error(`Connected to "${connected}", not "${target}". Nothing was read or written.`);
    console.log(`CONNECTED DATABASE: ${connected}`);
    comparison = await compare(plan);
  }
  printPlan(plan, modelErrors, comparison);
  if (mode === 'apply') {
    if (exitCode) throw new Error('Validation failed. Nothing was written.');
    if (comparison.actions.conflict.length) throw new Error('Conflicting records exist. Nothing was written.');
    await apply(plan, comparison);
    console.log('\nAPPLIED. Run again with --compare to confirm everything is now unchanged.');
  }
} catch (error) {
  console.error(`\nSTOPPED: ${error.message}`);
  exitCode = 1;
} finally {
  if (mongoose.connection.readyState) await mongoose.disconnect();
}
process.exitCode = exitCode;
