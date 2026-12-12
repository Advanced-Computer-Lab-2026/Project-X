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
import { findDuplicationConflicts, findSlotsWithoutInstructor } from '../services/offeringDuplication.js';
import { assertConnectedRecoveryPlannerDatabase, validateRecoveryPlannerSeedTarget } from './recoveryPlannerSeedTarget.js';

const ADVISOR_EMAIL = 'noura.hassan@guc.edu.eg';
const DEMO_OPEN_WINTER_2027_CODES = [
  'EDPT 201', 'PHYSP 301', 'MATH 501', 'CSEN 503', 'DMET 502', 'CSEN 701', 'CSEN 704',
  'DMET 702', 'DMET 901', 'CSEN 702', 'CHEMP 102', 'CHEMT 102', 'CSEN 502',
  'DE 404', 'SM 101', 'RPW 401', 'DE 101',
];
const COHORT = [
  {
    studentId: '99-77882', name: 'Pavel Rami', email: 'pavel.rami@student.guc.edu.eg', major: 'CS',
    semester: 10, gpa: 3.82, standing: 'Probation', advisingReason: 'Probation',
    outstanding: ['CSEN 301', 'CSEN 503', 'CSEN 605', 'CSEN 903', 'EDPT 201', 'DE 404', 'CSEN 703', 'MATH 501', 'CSEN 1001'],
    attempts: [
      { code: 'CSEN 301', semester: 3, status: 'failed' },
      { code: 'CSEN 605', semester: 5, status: 'failed' },
      { code: 'CSEN 903', semester: 9, status: 'unattended' },
      { code: 'EDPT 201', semester: 1, status: 'failed', academicYear: '2026-2027' },
      { code: 'DE 404', semester: 8, status: 'failed', academicYear: '2026-2027' },
      { code: 'CSEN 703', semester: 7, status: 'failed', academicYear: '2026-2027' },
    ],
  },
  {
    studentId: '99-77883', name: 'Peter Rashed', email: 'peter.rashed@student.guc.edu.eg', major: 'CS',
    semester: 10, gpa: 3.65, standing: 'Good Academic Standing', advisingReason: 'Unattended courses',
    outstanding: ['MATH 301', 'MATH 501', 'CSEN 503', 'SM 101', 'CSEN 501', 'CSEN 704', 'CHEMT 102', 'DE 404', 'CHEMP 102', 'CSEN 502'],
    attempts: [
      { code: 'MATH 301', semester: 3, status: 'failed' },
      { code: 'MATH 501', semester: 5, status: 'failed' },
      { code: 'CSEN 503', semester: 5, status: 'unattended' },
      { code: 'DE 404', semester: 8, status: 'failed', academicYear: '2026-2027' },
      { code: 'CSEN 502', semester: 5, status: 'failed', academicYear: '2026-2027' },
      { code: 'CHEMT 102', semester: 1, status: 'failed', academicYear: '2026-2027' },
      { code: 'CHEMP 102', semester: 1, status: 'failed', academicYear: '2026-2027' },
    ],
    mathRetake: { code: 'MATH 203', failedSemester: 2, failedYear: '2021-2022', passedSemester: 4, passedYear: '2022-2023', passedGrade: 'C' },
  },
  {
    studentId: '99-77884', name: 'Priya Rashed', email: 'priya.rashed@student.guc.edu.eg', major: 'DMET',
    semester: 10, gpa: 3.91, standing: 'Probation', advisingReason: 'Probation',
    outstanding: ['DMET 502', 'DMET 702', 'DMET 901', 'DMET 706', 'SM 101', 'PHYSP 301', 'EDPT 201', 'DMET 501', 'CSEN 601'],
    attempts: [
      { code: 'DMET 502', semester: 5, status: 'failed' },
      { code: 'DMET 901', semester: 9, status: 'failed' },
      { code: 'DMET 706', semester: 7, status: 'unattended' },
      { code: 'SM 101', semester: 4, status: 'failed', academicYear: '2026-2027' },
      { code: 'PHYSP 301', semester: 3, status: 'failed', academicYear: '2026-2027' },
    ],
  },
  {
    studentId: '99-77885', name: 'Paula Rami', email: 'paula.rami@student.guc.edu.eg', major: 'CS',
    semester: 10, gpa: 3.69, standing: 'Good Academic Standing', advisingReason: 'Unattended courses',
    outstanding: ['CSEN 601', 'CSEN 702', 'CSEN 703', 'CSEN 704', 'MATH 501', 'CSEN 1001', 'CSEN 301', 'CSEN 701', 'DE 101', 'DMET 502', 'RPW 401'],
    attempts: [
      { code: 'CSEN 601', semester: 6, status: 'failed' },
      { code: 'MATH 501', semester: 5, status: 'failed' },
      { code: 'CSEN 703', semester: 7, status: 'failed' },
      { code: 'CSEN 704', semester: 7, status: 'unattended' },
      { code: 'CSEN 701', semester: 7, status: 'failed', academicYear: '2026-2027' },
      { code: 'DMET 502', semester: 5, status: 'failed', academicYear: '2026-2027' },
    ],
  },
];

const normalize = (value) => normalizeCode(value);
const isCoreForMajor = (course, major) => {
  const placements = course.curriculumPlacements || [];
  if (placements.length) return placements.some((placement) => placement.scope === 'Common' || placement.scope === major);
  return ['core', 'huma'].includes(course.type) && (!course.major || course.major === major);
};
const courseHours = (course) => {
  const hours = Number(course?.creditHours ?? course?.contactHours?.total);
  return Number.isFinite(hours) && hours > 0 ? hours : null;
};

function recordsForStudent(demo, studentId, catalogue) {
  const byCode = new Map(catalogue.map((course) => [normalize(course.code), course]));
  for (const code of demo.outstanding) if (!byCode.has(normalize(code))) throw new Error(`DEMO_COURSE_MISSING:${code}`);
  const outstanding = new Set(demo.outstanding.map(normalize));
  const records = catalogue.filter((course) => isCoreForMajor(course, demo.major) && !outstanding.has(normalize(course.code)))
    .map((course) => {
      const placement = (course.curriculumPlacements || []).find(({ scope }) => scope === demo.major)
        || (course.curriculumPlacements || []).find(({ scope }) => scope === 'Common');
      const semester = Math.min(10, Math.max(1, Number(placement?.semester ?? course.recommendedSemester ?? 1)));
      const year = 2020 + Math.floor((semester - 1) / 2);
      const hours = courseHours(course);
      if (!hours) throw new Error(`COURSE_HOURS_MISSING:${course.code}`);
      return { student: studentId, courseCode: course.code, courseName: course.name, creditHours: hours,
        semester, academicYear: `${year}-${year + 1}`, term: semester % 2 ? 'Winter' : 'Spring',
        status: 'passed', grade: 'Pass', removalApproved: false };
    });
  for (const attempt of demo.attempts) {
    const course = byCode.get(normalize(attempt.code));
    const hours = courseHours(course);
    if (!hours) throw new Error(`COURSE_HOURS_MISSING:${course.code}`);
    records.push({ student: studentId, courseCode: course.code, courseName: course.name, creditHours: hours,
      semester: attempt.semester, academicYear: attempt.academicYear || '2025-2026', term: attempt.term || 'Winter', status: attempt.status,
      grade: attempt.status === 'failed' ? 'F' : null, removalApproved: false });
  }
  if (demo.mathRetake) {
    const course = byCode.get(normalize(demo.mathRetake.code));
    const passed = records.find((record) => normalize(record.courseCode) === normalize(demo.mathRetake.code) && record.status === 'passed');
    if (!course || !passed) throw new Error(`DEMO_RETAKE_HISTORY_MISSING:${demo.studentId}`);
    passed.semester = demo.mathRetake.passedSemester;
    passed.academicYear = demo.mathRetake.passedYear;
    passed.term = 'Spring';
    passed.grade = demo.mathRetake.passedGrade;
    records.push({ student: studentId, courseCode: course.code, courseName: course.name,
      creditHours: courseHours(course), semester: demo.mathRetake.failedSemester,
      academicYear: demo.mathRetake.failedYear, term: 'Spring', status: 'failed', grade: 'F', removalApproved: false });
  }
  return records;
}

function profileFor(demo, advisorId, id) {
  return { _id: id, fullName: demo.name, studentId: demo.studentId, email: demo.email, type: 'Advising',
    role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE', active: true, faculty: 'MET', major: demo.major,
    semester: demo.semester, gpa: demo.gpa, standing: demo.standing, advisor: advisorId,
    workflowStatus: 'Not Started', workflowRevision: 0, advisingReason: demo.advisingReason,
    blockingStep: '', pendingRequestType: 'None', preferences: [] };
}

function verifyAnalysis(demo, analysis) {
  const missing = demo.outstanding.filter((code) => !analysis.courses.some((course) => normalize(course.code) === normalize(code)));
  if (missing.length) throw new Error(`DEMO_OUTSTANDING_MISSING:${demo.studentId}:${missing.join(',')}`);
  const expectedFailed = demo.attempts.filter((attempt) => attempt.status === 'failed').length;
  const expectedUnattended = demo.attempts.filter((attempt) => attempt.status === 'unattended').length;
  if (analysis.summary.failed !== expectedFailed || analysis.summary.unattended !== expectedUnattended
      || analysis.summary.remaining !== demo.outstanding.length) {
    throw new Error(`DEMO_SUMMARY_MISMATCH:${demo.studentId}:${JSON.stringify(analysis.summary)}`);
  }
  if (!analysis.strategies.length || analysis.strategies.some((strategy) => strategy.status !== 'found')) {
    throw new Error(`DEMO_PATH_UNAVAILABLE:${demo.studentId}:${analysis.strategies.map(({ id, status }) => `${id.toUpperCase()}_${status.toUpperCase()}`).join(',')}`);
  }
  const strategySignatures = analysis.strategies.map((strategy) => strategy.assignments
    .map((item) => `${normalize(item.courseCode)}@${item.termName}`).sort().join('|'));
  if (new Set(strategySignatures).size !== 3) {
    throw new Error(`DEMO_STRATEGIES_NOT_DISTINCT:${demo.studentId}`);
  }
  for (const strategy of analysis.strategies) {
    const placed = new Set(strategy.assignments.map((item) => normalize(item.courseCode)));
    for (const code of demo.outstanding) if (!placed.has(normalize(code)) && analysis.courses.some((course) => normalize(course.code) === normalize(code))) {
      throw new Error(`DEMO_PLAN_MISSING:${demo.studentId}:${strategy.id}:${code}`);
    }
    const termTotals = new Map();
    for (const item of strategy.assignments) termTotals.set(String(item.termId), (termTotals.get(String(item.termId)) || 0) + item.creditHours);
    if (termTotals.size && [...termTotals.values()].some((hours) => hours > analysis.terms[0].creditLimit)) {
      throw new Error(`DEMO_CREDIT_LIMIT_EXCEEDED:${demo.studentId}:${strategy.id}`);
    }
  }
}

async function run() {
  const target = validateRecoveryPlannerSeedTarget(process.env, { apply: process.argv.includes('--apply') });
  await mongoose.connect(target.uri, { serverSelectionTimeoutMS: 10000, socketTimeoutMS: 20000 });
  try {
    assertConnectedRecoveryPlannerDatabase(mongoose.connection.name, target);
    const [advisor, catalogue, terms] = await Promise.all([
      User.findOne({ email: ADVISOR_EMAIL, role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' })
        .select('_id fullName email').lean(),
      Course.find().select('code name creditHours contactHours type major recommendedSemester prerequisites curriculumPlacements').lean(),
      AcademicTerm.find().select('name termStart termEnd').lean(),
    ]);
    if (!advisor) throw new Error('DEMO_ADVISOR_NOT_ACTIVE');
    const identityQuery = { $or: COHORT.flatMap(({ studentId, email }) => [{ studentId }, { email }]) };
    const existing = await Student.find(identityQuery).lean();
    if (existing.length && (existing.length !== COHORT.length || COHORT.some((demo) => {
      const student = existing.find((row) => row.studentId === demo.studentId || row.email === demo.email);
      return !student || student.studentId !== demo.studentId || student.email !== demo.email
        || student.fullName !== demo.name || student.major !== demo.major || String(student.advisor) !== String(advisor._id);
    }))) throw new Error('DEMO_COHORT_IDENTITY_COLLISION_NO_OVERWRITE');
    if (existing.length && process.argv.includes('--apply')) throw new Error('DEMO_COHORT_EXISTS_NO_OVERWRITE');

    const prepared = await Promise.all(COHORT.map(async (demo) => {
      const saved = existing.find((row) => row.studentId === demo.studentId);
      const profile = saved || profileFor(demo, advisor._id, new mongoose.Types.ObjectId());
      const records = saved ? await CourseRecord.find({ student: profile._id }).lean() : recordsForStudent(demo, profile._id, catalogue);
      const windows = terms.filter((term) => /\b(Winter|Spring|Summer)\b/i.test(term.name)
          && Number.isFinite(new Date(term.termStart).getTime()) && new Date(term.termEnd) >= new Date())
        .sort((a, b) => new Date(a.termStart) - new Date(b.termStart)).slice(0, 12);
      return { demo, profile, records, windows };
    }));
    const allWindows = [...new Map(prepared.flatMap(({ windows }) => windows).map((term) => [String(term._id), term])).values()];
    const offerings = allWindows.length ? await CourseOffering.find({ academicTerm: { $in: allWindows.map((term) => term._id) } })
      .select('course academicTerm status capacity enrolledCount eligibleMajors eligibleCohorts scheduleSlots').lean() : [];
    const winter2027 = allWindows.find((term) => term.name === 'Winter 2027');
    if (!winter2027) throw new Error('DEMO_WINTER_2027_MISSING');
    const courseIds = new Map(catalogue.map((course) => [normalize(course.code), course._id]));
    const demoOfferings = await CourseOffering.find({ academicTerm: winter2027._id,
      course: { $in: DEMO_OPEN_WINTER_2027_CODES.map((code) => courseIds.get(normalize(code))).filter(Boolean) } })
      .populate('course', 'code name').populate('instructors', 'fullName email').populate('coordinator', 'fullName email');
    if (demoOfferings.length !== DEMO_OPEN_WINTER_2027_CODES.length) throw new Error('DEMO_REQUIRED_OFFERING_MISSING');
    const offeringConflicts = findDuplicationConflicts(demoOfferings.map((offering) => ({
      ...offering.toObject(), courseCode: offering.course.code,
    })), []);
    const missingInstructors = findSlotsWithoutInstructor(demoOfferings.map((offering) => ({
      ...offering.toObject(), courseCode: offering.course.code,
    })));
    if (offeringConflicts.length || missingInstructors.length) throw new Error('DEMO_OFFERINGS_HAVE_CONFLICTS');
    const demoOfferingIds = new Set(demoOfferings.map((offering) => String(offering._id)));
    const plannerOfferings = offerings.map((offering) => demoOfferingIds.has(String(offering._id))
      ? { ...offering, status: 'Open' } : offering);
    const previews = prepared.map(({ demo, profile, records, windows }) => {
      const analysis = buildRecoveryAnalysis({ student: profile, catalogue, records, terms: windows, offerings: plannerOfferings });
      verifyAnalysis(demo, analysis);
      return { student: { name: demo.name, studentId: demo.studentId, email: demo.email, major: demo.major,
          semester: demo.semester, gpa: demo.gpa, standing: demo.standing, assignedAdvisor: advisor.fullName },
        courseHistoryRecords: records.length,
        summary: analysis.summary,
        recoveryCourses: analysis.courses.map(({ code, name, creditHours, status, prerequisites }) => ({ code, name, creditHours, status, prerequisites })),
        strategies: analysis.strategies.map(({ id, status, termsUsed, assignments, termLoads }) => ({ id, status, planningHorizon: termsUsed,
          assignments: assignments.map(({ courseCode, termName, creditHours }) => ({ courseCode, termName, creditHours })), termLoads })),
        termLimit: analysis.terms[0]?.creditLimit,
      };
    });
    const preview = { mode: existing.length ? 'verified-existing' : 'preview', database: mongoose.connection.name, assignedAdvisor: advisor.email,
      totalStudents: prepared.length, totalCourseHistoryRecords: prepared.reduce((sum, item) => sum + item.records.length, 0),
      students: previews, activatedWinterOfferings: demoOfferings.length,
      note: 'GPA values are independent profile snapshots; no course-weight or repeated-course GPA calculation is made.' };
    if (!process.argv.includes('--apply')) { console.log(JSON.stringify(preview)); return; }

    if (!process.env.SEED_INITIAL_PASSWORD || process.env.SEED_INITIAL_PASSWORD.length < 12) throw new Error('SEED_INITIAL_PASSWORD_REQUIRED');
    const passwordHash = await hashPassword(process.env.SEED_INITIAL_PASSWORD);
    for (const { profile, records } of prepared) {
      await new Student({ ...profile, passwordHash }).validate();
      for (const record of records) await new CourseRecord(record).validate();
    }
    await mongoose.connection.transaction(async (session) => {
      if (await Student.exists(identityQuery).session(session)) throw new Error('DEMO_IDENTITIES_CHANGED_RETRY');
      await CourseOffering.updateMany({ _id: { $in: [...demoOfferingIds] }, status: 'Draft' }, { $set: { status: 'Open' } }, { session });
      await Student.insertMany(prepared.map(({ profile }) => ({ ...profile, passwordHash })), { session, ordered: true });
      await CourseRecord.insertMany(prepared.flatMap(({ records }) => records), { session, ordered: true });
    });
    const saved = await Student.find({ studentId: { $in: COHORT.map(({ studentId }) => studentId) } })
      .select('fullName studentId email major semester gpa standing advisor').populate('advisor', 'fullName email').lean();
    if (saved.length !== COHORT.length) throw new Error('DEMO_COHORT_VERIFY_FAILED');
    const savedOfferings = await CourseOffering.find({ academicTerm: winter2027._id }).select('course academicTerm status capacity enrolledCount eligibleMajors eligibleCohorts scheduleSlots').lean();
    const savedById = new Map(savedOfferings.map((offering) => [String(offering._id), offering]));
    const savedPlannerOfferings = offerings.map((offering) => savedById.get(String(offering._id)) || offering);
    for (const { demo, profile, windows } of prepared) {
      const savedProfile = saved.find((student) => student.studentId === demo.studentId);
      const savedRecords = await CourseRecord.find({ student: savedProfile._id }).lean();
      verifyAnalysis(demo, buildRecoveryAnalysis({ student: savedProfile, catalogue, records: savedRecords,
        terms: windows, offerings: savedPlannerOfferings }));
    }
    console.log(JSON.stringify({ ...preview, mode: 'created', verifiedFromMongo: true, createdStudents: saved.length,
      insertedHistoryRecords: prepared.reduce((sum, item) => sum + item.records.length, 0),
      password: 'Use server/.env SEED_INITIAL_PASSWORD; value not displayed.' }));
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    const safeMessage = /^(?:RECOVERY_SEED_[A-Z_]+|DEMO_[A-Z0-9_:, -]+|COURSE_HOURS_MISSING:[A-Z0-9 ]+|SEED_INITIAL_PASSWORD_REQUIRED)$/;
    console.error(JSON.stringify({ error: safeMessage.test(error.message) ? error.message : error.name }));
    process.exitCode = 1;
  });
}
