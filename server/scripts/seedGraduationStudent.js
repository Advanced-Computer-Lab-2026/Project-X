import 'dotenv/config';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { hashPassword } from '../utils/password.js';
import { graduationAcademicHistory } from '../services/graduationAcademicHistory.js';
import { normalizeCode } from '../services/advisingAllowance.js';
import { checkGraduationFeasibility, loadGraduationFeasibility } from '../services/graduationFeasibility.js';
import { evaluateGraduationPlan } from '../services/graduationSubmission.js';

export function buildGraduationStudentFixture(catalogue, studentId, advisorId) {
  const profile = { _id: studentId, fullName: 'Ahmed Hany', studentId: '99-10301', email: 'ahmed.hany@student.guc.edu.eg',
    type: 'Advising', role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE', active: true, faculty: 'MET', major: 'CS', semester: 10,
    gpa: 2, standing: 'Good Academic Standing', advisor: advisorId, workflowStatus: 'Not Started', advisingReason: 'Transfer student', preferences: [] };
  const all = graduationAcademicHistory(profile, catalogue, []).remaining;
  if (all.some(course => !Number.isFinite(course.creditHours) || course.creditHours <= 0)) throw Error('CATALOGUE_CREDITS_INCOMPLETE');
  const remaining = new Set(['CSEN601','CSEN702','CSEN903']);
  for (const code of remaining) if (!all.some(course => normalizeCode(course.courseCode) === code)) throw Error('DEMO_COURSE_MISSING');
  // Never mark a dependent course passed while its prerequisite is outstanding.
  let changed = true;
  while (changed) {
    changed = false;
    for (const course of all) if (!remaining.has(normalizeCode(course.courseCode)) && course.prerequisites.some(code => remaining.has(normalizeCode(code)))) {
      remaining.add(normalizeCode(course.courseCode)); changed = true;
    }
  }
  const byCode = new Map(catalogue.map(course => [normalizeCode(course.code), course]));
  const records = all.filter(course => !remaining.has(normalizeCode(course.courseCode))).map(course => {
    const raw = byCode.get(normalizeCode(course.courseCode));
    const placement = raw.curriculumPlacements?.find(item => item.scope === 'CS') || raw.curriculumPlacements?.find(item => item.scope === 'Common');
    const digits = /^(?:\D+)(\d{3,4})$/.exec(normalizeCode(course.courseCode))?.[1];
    const semester = Number(placement?.semester ?? raw.recommendedSemester ?? (digits ? digits.slice(0,-2) : 1));
    const validSemester = Number.isInteger(semester) && semester >= 1 && semester <= 10 ? semester : 1;
    const year = 2020 + Math.floor((validSemester - 1) / 2);
    return { student: studentId, courseCode: course.courseCode, courseName: course.courseName, creditHours: course.creditHours,
      semester: validSemester, academicYear: `${year}-${year + 1}`, term: validSemester % 2 ? 'Winter' : 'Spring', status: 'passed', grade: 'Pass', removalApproved: false };
  });
  return { profile, records, history: graduationAcademicHistory(profile, catalogue, records) };
}

async function run() {
  if (!process.env.MONGO_URI) throw Error('MONGO_URI_REQUIRED');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000, socketTimeoutMS: 15000 });
  try {
    const conflict = await Student.exists({ $or: [{ studentId: '99-10301' }, { email: 'ahmed.hany@student.guc.edu.eg' }, { fullName: /^Ahmed Hany$/i }] });
    if (conflict) throw Error('AHMED_IDENTITY_ALREADY_EXISTS_NO_OVERWRITE');
    const advisor = await User.findOne({ role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: { $ne: 'REMOVED' } }).sort({ fullName: 1 }).select('_id fullName email').lean();
    if (!advisor) throw Error('ACTIVE_ADVISOR_REQUIRED');
    const [catalogue, calendar] = await Promise.all([Course.find().lean(), AcademicTerm.find().lean()]);
    const nextWinter = calendar.filter(term => /winter/i.test(term.name) && new Date(term.termEnd) >= new Date()).sort((a,b) => new Date(a.termStart) - new Date(b.termStart))[0];
    if (!nextWinter) throw Error('PLANNING_TERMS_REQUIRED');
    const year = new Date(nextWinter.termStart).getUTCFullYear(), academicYear = `${year}-${year + 1}`;
    const fixture = buildGraduationStudentFixture(catalogue, new mongoose.Types.ObjectId(), advisor._id);
    const known = calendar.map(term => ({ termId: String(term._id), verified: true, extraHours: 0, grants: [] }));
    const feasibility = checkGraduationFeasibility({ student: fixture.profile, ...fixture.history, calendar, academicYear, activatedAllowances: known });
    if (feasibility.status !== 'FEASIBLE' || !feasibility.validation.valid) throw Error(`DEMO_PLAN_${feasibility.status}`);
    for (const record of fixture.records) await new CourseRecord(record).validate();
    const preview = { database: mongoose.connection.name, student: fixture.profile.fullName, studentId: fixture.profile.studentId, email: fixture.profile.email,
      advisor: advisor.fullName, advisorEmail: advisor.email, academicYear, completedCourses: fixture.records.length,
      remainingCourses: fixture.history.remaining.map(course => ({ code: course.courseCode, name: course.courseName, hours: course.creditHours })),
      suggestion: feasibility.assignments, totals: feasibility.validation.terms.map(term => ({ term: term.term, year: term.year, hours: term.totalHours, limit: term.limit })) };
    if (!process.argv.includes('--apply')) { console.log(JSON.stringify({ mode: 'preview', ...preview })); return; }
    if (!process.env.SEED_INITIAL_PASSWORD) throw Error('SEED_INITIAL_PASSWORD_REQUIRED');
    const passwordHash = await hashPassword(process.env.SEED_INITIAL_PASSWORD);
    await new Student({ ...fixture.profile, passwordHash }).validate();
    await mongoose.connection.transaction(async session => {
      if (await Student.exists({ $or: [{ studentId: fixture.profile.studentId }, { email: fixture.profile.email }] }).session(session)) throw Error('IDENTITY_CHANGED_RETRY');
      await Student.create([{ ...fixture.profile, passwordHash }], { session });
      if (fixture.records.length) await CourseRecord.insertMany(fixture.records, { session, ordered: true });
    });
    const saved = await loadGraduationFeasibility(String(fixture.profile._id), academicYear);
    if (saved.status !== 'FEASIBLE') throw Error('SAVED_STUDENT_NEEDS_REVIEW');
    const validation = await evaluateGraduationPlan(String(fixture.profile._id), { academicYear, assignments: saved.assignments.map(({ courseCode, term }) => ({ courseCode, term })) });
    if (!validation.valid) throw Error('SAVED_PLAN_VALIDATION_FAILED');
    console.log(JSON.stringify({ mode: 'created', ...preview, verifiedFromMongo: true, planValidation: 'passed', password: 'Existing SEED_INITIAL_PASSWORD; not displayed', savedDraftsCreated: 0 }));
  } finally { await mongoose.disconnect(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(error => { console.error(JSON.stringify({ error: error.code === 11000 ? 'IDENTITY_EXISTS_NO_OVERWRITE' : error.name === 'Error' && /^[A-Z_]+$/.test(error.message) ? error.message : error.name })); process.exitCode = 1; });
}
