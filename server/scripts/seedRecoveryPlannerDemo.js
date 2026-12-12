import 'dotenv/config';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import { hashPassword } from '../utils/password.js';
import { buildRecoveryAnalysis } from '../services/academicRecoveryPlanner.js';
import { normalizeCode } from '../services/advisingAllowance.js';
import { assertConnectedRecoveryPlannerDatabase, validateRecoveryPlannerSeedTarget } from './recoveryPlannerSeedTarget.js';

const DEMO = Object.freeze({
  studentId: '99-77881',
  email: 'recovery.planner.demo@student.guc.edu.eg',
  name: 'Recovery Planner Demo Student',
  advisorEmail: 'noura.hassan@guc.edu.eg',
  currentSemester: 9,
  gpa: 3.82,
  standing: 'Probation',
  attempts: [
    { code: 'CSEN 301', semester: 3, status: 'failed' },
    { code: 'CSEN 605', semester: 5, status: 'failed' },
    { code: 'CSEN 903', semester: 9, status: 'unattended' },
  ],
  requiredOutstanding: ['CSEN 301', 'CSEN 503', 'CSEN 605', 'CSEN 903'],
});

const normalize = (value) => normalizeCode(value);
const isCoreForMajor = (course, major) => {
  const placements = course.curriculumPlacements || [];
  if (placements.length) return placements.some((placement) => placement.scope === 'Common' || placement.scope === major);
  return ['core', 'huma'].includes(course.type) && (!course.major || course.major === major);
};
const courseHours = (course) => {
  const hours = Number(course.creditHours ?? course.contactHours?.total);
  return Number.isFinite(hours) && hours > 0 ? hours : null;
};
const curriculumSemester = (course) => {
  const placement = (course.curriculumPlacements || []).find(({ scope }) => scope === 'CS')
    || (course.curriculumPlacements || []).find(({ scope }) => scope === 'Common');
  return Number(placement?.semester ?? course.recommendedSemester ?? 1);
};

export function buildRecoveryPlannerDemo({ catalogue, advisorId, studentObjectId = new mongoose.Types.ObjectId() }) {
  const byCode = new Map(catalogue.map((course) => [normalize(course.code), course]));
  for (const code of DEMO.requiredOutstanding) {
    if (!byCode.has(normalize(code))) throw new Error(`DEMO_COURSE_MISSING:${code}`);
  }

  const profile = {
    _id: studentObjectId,
    fullName: DEMO.name,
    studentId: DEMO.studentId,
    email: DEMO.email,
    type: 'Advising',
    role: 'ADVISING_STUDENT',
    accountStatus: 'ACTIVE',
    active: true,
    faculty: 'MET',
    major: 'CS',
    semester: DEMO.currentSemester,
    gpa: DEMO.gpa,
    standing: DEMO.standing,
    advisor: advisorId,
    workflowStatus: 'Not Started',
    workflowRevision: 0,
    advisingReason: 'Probation',
    blockingStep: '',
    pendingRequestType: 'None',
    preferences: [],
  };
  const outstanding = new Set(DEMO.requiredOutstanding.map(normalize));
  const records = catalogue.filter((course) => isCoreForMajor(course, profile.major)
      && !outstanding.has(normalize(course.code)))
    .map((course) => {
      const semester = Math.min(10, Math.max(1, curriculumSemester(course)));
      const year = 2020 + Math.floor((semester - 1) / 2);
      const hours = courseHours(course);
      if (!hours) throw new Error(`COURSE_HOURS_MISSING:${course.code}`);
      return {
        student: studentObjectId,
        courseCode: course.code,
        courseName: course.name,
        creditHours: hours,
        semester,
        academicYear: `${year}-${year + 1}`,
        term: semester % 2 ? 'Winter' : 'Spring',
        status: 'passed',
        grade: 'Pass',
        removalApproved: false,
      };
    });

  for (const attempt of DEMO.attempts) {
    const course = byCode.get(normalize(attempt.code));
    const hours = courseHours(course);
    if (!hours) throw new Error(`COURSE_HOURS_MISSING:${course.code}`);
    records.push({
      student: studentObjectId,
      courseCode: course.code,
      courseName: course.name,
      creditHours: hours,
      semester: attempt.semester,
      academicYear: '2025-2026',
      term: 'Winter',
      status: attempt.status,
      grade: attempt.status === 'failed' ? 'F' : null,
      removalApproved: false,
    });
  }
  return { profile, records };
}

function checkDemoAnalysis(analysis) {
  const missing = DEMO.requiredOutstanding.filter((code) => !analysis.courses.some((course) => normalize(course.code) === normalize(code)));
  if (missing.length) throw new Error(`DEMO_COURSES_NOT_OUTSTANDING:${missing.join(',')}`);
  if (analysis.summary.failed !== 2 || analysis.summary.unattended !== 1 || analysis.summary.remaining !== 4) {
    throw new Error(`DEMO_SUMMARY_MISMATCH:${JSON.stringify(analysis.summary)}`);
  }
  if (!analysis.blocked.some(({ courseCode, blockedBy }) => normalize(courseCode) === normalize('CSEN 503')
      && blockedBy.some((code) => normalize(code) === normalize('CSEN 301')))) {
    throw new Error('DEMO_PREREQUISITE_BLOCK_MISSING');
  }
  if (analysis.terms.some((term) => term.creditLimit !== 18)) throw new Error('DEMO_ALLOWANCE_MISMATCH');
  for (const strategy of analysis.strategies) {
    if (strategy.status !== 'found') throw new Error(`DEMO_STRATEGY_${strategy.id.toUpperCase()}_${strategy.status}`);
    const planned = new Set(strategy.assignments.map((item) => normalize(item.courseCode)));
    for (const code of DEMO.requiredOutstanding) if (!planned.has(normalize(code))) throw new Error(`DEMO_PLAN_MISSING:${strategy.id}:${code}`);
  }
}

async function run() {
  const target = validateRecoveryPlannerSeedTarget(process.env, { apply: process.argv.includes('--apply') });
  await mongoose.connect(target.uri, { serverSelectionTimeoutMS: 10000, socketTimeoutMS: 20000 });
  try {
    assertConnectedRecoveryPlannerDatabase(mongoose.connection.name, target);
    const [identityConflict, advisor, catalogue, terms] = await Promise.all([
      Student.findOne({ $or: [{ studentId: DEMO.studentId }, { email: DEMO.email }] }).lean(),
      User.findOne({ email: DEMO.advisorEmail, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' })
        .select('_id fullName email').lean(),
      Course.find().select('code name creditHours contactHours type major recommendedSemester prerequisites curriculumPlacements').lean(),
      AcademicTerm.find().select('name termStart termEnd').lean(),
    ]);
    if (!advisor) throw new Error('DEMO_ADVISOR_NOT_ACTIVE');
    let profile, records, verifiedExisting = false;
    if (identityConflict) {
      if (identityConflict.studentId !== DEMO.studentId || identityConflict.email !== DEMO.email
          || identityConflict.fullName !== DEMO.name || String(identityConflict.advisor) !== String(advisor._id)) {
        throw new Error('DEMO_IDENTITY_COLLISION_NO_OVERWRITE');
      }
      if (process.argv.includes('--apply')) throw new Error('DEMO_IDENTITY_EXISTS_NO_OVERWRITE');
      profile = identityConflict;
      records = await CourseRecord.find({ student: profile._id }).lean();
      verifiedExisting = true;
    } else {
      const fixture = buildRecoveryPlannerDemo({ catalogue, advisorId: advisor._id });
      profile = fixture.profile;
      records = fixture.records;
    }
    const windows = terms.filter((term) => /\b(Winter|Spring|Summer)\b/i.test(term.name)
        && Number.isFinite(new Date(term.termStart).getTime()) && new Date(term.termEnd) >= new Date())
      .sort((a, b) => new Date(a.termStart) - new Date(b.termStart)).slice(0, 12);
    const offerings = windows.length ? await CourseOffering.find({ academicTerm: { $in: windows.map((term) => term._id) } })
      .select('course academicTerm status capacity enrolledCount eligibleMajors eligibleCohorts scheduleSlots').lean() : [];
    const analysis = buildRecoveryAnalysis({ student: profile, catalogue, records, terms, offerings });
    checkDemoAnalysis(analysis);
    const preview = {
      database: mongoose.connection.name,
      student: { name: DEMO.name, studentId: DEMO.studentId, email: DEMO.email, major: profile.major,
        currentSemester: profile.semester, gpa: profile.gpa, standing: profile.standing,
        assignedAdvisor: advisor.fullName, advisorEmail: advisor.email },
      courses: analysis.courses.map(({ code, name, creditHours, status, prerequisites, options }) => ({
        code, name, creditHours, status, prerequisites,
        openTerms: options.map((option) => option.termName),
      })),
      detected: analysis.summary,
      termLimit: analysis.terms[0]?.creditLimit,
      strategies: analysis.strategies.map((strategy) => ({ id: strategy.id, status: strategy.status,
        termsUsed: strategy.termsUsed, searchComplete: strategy.searchComplete,
        termLoads: strategy.termLoads,
        assignments: strategy.assignments.map(({ courseCode, termName, creditHours }) => ({ courseCode, termName, creditHours })) })),
      historicalPassRecords: records.length - DEMO.attempts.length,
      savedPlansCreated: 0,
      notice: 'All three strategies validated against the live test database snapshot.',
    };
    if (!process.argv.includes('--apply')) { console.log(JSON.stringify({ mode: verifiedExisting ? 'verified-existing' : 'preview', ...preview })); return; }

    if (!process.env.SEED_INITIAL_PASSWORD || process.env.SEED_INITIAL_PASSWORD.length < 12) throw new Error('SEED_INITIAL_PASSWORD_REQUIRED');
    const passwordHash = await hashPassword(process.env.SEED_INITIAL_PASSWORD);
    await new Student({ ...profile, passwordHash }).validate();
    for (const record of records) await new CourseRecord(record).validate();
    await mongoose.connection.transaction(async (session) => {
      const conflict = await Student.exists({ $or: [{ studentId: DEMO.studentId }, { email: DEMO.email }] }).session(session);
      if (conflict) throw new Error('DEMO_IDENTITY_EXISTS_NO_OVERWRITE');
      await Student.create([{ ...profile, passwordHash }], { session });
      if (records.length) await CourseRecord.insertMany(records, { session, ordered: true });
    });
    const [savedStudent, savedRecords] = await Promise.all([
      Student.findById(profile._id).select('fullName studentId email major semester gpa standing advisor').populate('advisor', 'fullName email').lean(),
      CourseRecord.find({ student: profile._id }).lean(),
    ]);
    const savedAnalysis = buildRecoveryAnalysis({ student: savedStudent, catalogue, records: savedRecords, terms, offerings });
    checkDemoAnalysis(savedAnalysis);
    console.log(JSON.stringify({ mode: 'created', ...preview, verifiedFromMongo: true,
      recordCount: savedRecords.length, password: 'Use server/.env SEED_INITIAL_PASSWORD; value not displayed.' }));
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    const known = /^(?:RECOVERY_SEED_[A-Z_]+|DEMO_[A-Z0-9_:, -]+|COURSE_HOURS_MISSING:[A-Z0-9 ]+|SEED_INITIAL_PASSWORD_REQUIRED)$/;
    console.error(JSON.stringify({ error: known.test(error.message) ? error.message : error.name }));
    process.exitCode = 1;
  });
}
