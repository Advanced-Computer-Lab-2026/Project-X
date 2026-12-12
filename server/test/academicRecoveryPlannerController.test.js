import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AcademicRecoveryPlan from '../models/AcademicRecoveryPlan.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import CourseRecord from '../models/CourseRecord.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { Notification } from '../models/Notification.js';
import { addRecoveryPlanFeedback, canAdvisorAccess, getMyRecoveryPlan, listMyRecoveryPlans, listSharedRecoveryPlans, saveRecoveryPlan, shareRecoveryPlan } from '../controllers/academicRecoveryPlannerController.js';
import { recoverySourceFingerprint } from '../services/academicRecoveryPlanner.js';

const studentId = new mongoose.Types.ObjectId();
const advisorId = new mongoose.Types.ObjectId();
const planId = new mongoose.Types.ObjectId();
const session = { withTransaction: async (work) => work(), endSession: async () => {}, marker: 'test-session' };
let observedReadSessions = null;
const query = (value) => ({ select() { return this; }, session(value) { observedReadSessions?.push(value); return this; }, populate() { return this; }, sort() { return this; }, lean: async () => value,
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
const overrides = (t, object, replacements) => {
  const originals = new Map();
  for (const [key, value] of Object.entries(replacements)) {
    originals.set(key, Object.getOwnPropertyDescriptor(object, key));
    Object.defineProperty(object, key, { configurable: true, writable: true, value });
  }
  t.after(() => { for (const [key, descriptor] of originals) descriptor ? Object.defineProperty(object, key, descriptor) : delete object[key]; });
};
const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const planDocument = () => new AcademicRecoveryPlan({ _id: planId, student: studentId, strategy: 'fastest', strategyLabel: 'Fastest completion',
  assignments: [], status: 'Draft', feedback: [] });
const academicStudent = () => ({ _id: studentId, type: 'Advising', active: true, major: 'CS', semester: 5,
  fullName: 'Synthetic Student', studentId: '99-00001', advisor: advisorId });
const mockEmptyAcademicSources = (t, student = academicStudent()) => {
  overrides(t, Student, { findOne: () => query(student) });
  overrides(t, Course, { find: () => query([]) });
  overrides(t, CourseRecord, { find: () => query([]) });
  overrides(t, AcademicTerm, { find: () => query([]) });
  overrides(t, StudentSchedule, { find: () => query([]) });
  overrides(t, ExitExamRequest, { find: () => query([]) });
  overrides(t, ExtraHoursRequest, { find: () => query([]) });
  return recoverySourceFingerprint({ student, catalogue: [], records: [], terms: [], offerings: [], schedules: [],
    activatedAllowances: [], approvedExitExams: [] });
};

test('Advisor can access only currently assigned active advising students; reassigned and inactive students are denied', async (t) => {
  let filter;
  overrides(t, Student, { findOne: (value) => { filter = value; return query(value.advisor?.equals?.(advisorId) || String(value.advisor) === String(advisorId) ? { _id: studentId } : null); } });
  overrides(t, User, { findOne: (value) => query(value._id?.equals?.(advisorId) || String(value._id) === String(advisorId) ? { _id: advisorId } : null) });
  assert.equal(await canAdvisorAccess({ student: studentId }, 'ADVISOR', advisorId), true);
  assert.equal(filter.active, true);
  assert.equal(await canAdvisorAccess({ student: studentId }, 'ADVISOR', new mongoose.Types.ObjectId()), false);
  assert.equal(await canAdvisorAccess({ student: studentId }, 'STUDENT', advisorId), false);
  assert.equal(await canAdvisorAccess({ student: studentId }, 'COORDINATOR', new mongoose.Types.ObjectId()), true);
});

test('student plan lookup is owner-scoped by the authenticated student ID', async (t) => {
  let filter;
  overrides(t, AcademicRecoveryPlan, { findOne: (value) => { filter = value; return query(null); } });
  overrides(t, Student, { findOne: () => query(null) });
  const res = response();
  await getMyRecoveryPlan({ params: { planId: String(planId) }, auth: { id: studentId } }, res, (error) => { throw error; });
  assert.equal(String(filter.student), String(studentId));
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.error.code, 'RECOVERY_PLAN_NOT_FOUND');
});

test('a newly saved plan retains its source fingerprint, reports Current after retrieval, and can be shared', async (t) => {
  const courseId = new mongoose.Types.ObjectId();
  const termId = new mongoose.Types.ObjectId();
  const now = Date.now();
  const student = { ...academicStudent(), gpa: 2.4, standing: 'Good Academic Standing',
    advisor: { _id: advisorId, fullName: 'Active Advisor' } };
  const course = { _id: courseId, code: 'CS101', name: 'Foundations of Computing', creditHours: 3,
    type: 'core', major: 'CS', prerequisites: [], curriculumPlacements: [{ scope: 'CS', semester: 1 }] };
  const term = { _id: termId, name: 'Winter 2027', termStart: new Date(now + 86_400_000), termEnd: new Date(now + 60 * 86_400_000) };
  const record = { courseCode: 'CS101', courseName: 'Foundations of Computing', creditHours: 3,
    status: 'failed', academicYear: '2025/2026', term: 'Winter' };
  const offering = { _id: new mongoose.Types.ObjectId(), course: courseId, academicTerm: termId, status: 'Open',
    capacity: 30, enrolledCount: 0, eligibleMajors: [], eligibleCohorts: [], scheduleSlots: [] };
  let persisted, sharePlan = null;
  const querySources = (t) => {
    overrides(t, Student, {
      findOne: () => query(student),
      findById: () => query({ gpa: student.gpa, standing: student.standing }),
    });
    overrides(t, Course, { find: () => query([course]) });
    overrides(t, CourseRecord, { find: () => query([record]) });
    overrides(t, AcademicTerm, { find: () => query([term]) });
    overrides(t, StudentSchedule, { find: () => query([]) });
    overrides(t, ExitExamRequest, { find: () => query([]) });
    overrides(t, ExtraHoursRequest, { find: () => query([]) });
    overrides(t, CourseOffering, { find: () => query([offering]) });
  };
  querySources(t);
  overrides(t, mongoose, { startSession: async () => session });
  overrides(t, AcademicRecoveryPlan, {
    create: async (values) => {
      const created = new AcademicRecoveryPlan({ ...values, _id: planId });
      persisted = created.toObject();
      return created;
    },
    find: () => query(persisted ? [AcademicRecoveryPlan.hydrate(persisted).toObject()] : []),
    findOne: () => query(sharePlan || (persisted ? AcademicRecoveryPlan.hydrate(persisted) : null)),
  });

  const saved = response();
  await saveRecoveryPlan({ body: { strategy: 'fastest' }, auth: { id: studentId } }, saved, (error) => { throw error; });
  assert.equal(saved.statusCode, 201);
  assert.equal(saved.body.data.sourceStatus, 'Current');
  assert.ok(persisted.sourceSummary.sourceFingerprint);

  // Hydration simulates the persisted schema round trip, rather than trusting only the create response.
  const reloaded = AcademicRecoveryPlan.hydrate(persisted);
  assert.equal(reloaded.sourceSummary.sourceFingerprint, persisted.sourceSummary.sourceFingerprint);
  const listed = response();
  await listMyRecoveryPlans({ auth: { id: studentId } }, listed, (error) => { throw error; });
  assert.equal(listed.body.data[0].sourceStatus, 'Current');

  const hydratedForShare = AcademicRecoveryPlan.hydrate(persisted);
  let planSavedWith, notificationOptions;
  sharePlan = hydratedForShare;
  hydratedForShare.save = async (options) => { planSavedWith = options.session; persisted = hydratedForShare.toObject(); };
  overrides(t, User, { findOne: () => ({ select() { return this; }, session() { return this; }, lean: async () => ({ _id: advisorId }) }) });
  overrides(t, Notification, { findOneAndUpdate: async (_filter, _values, options) => { notificationOptions = options; return {}; } });
  const shared = response();
  await shareRecoveryPlan({ params: { planId: String(planId) }, auth: { id: studentId } }, shared, (error) => { throw error; });
  assert.equal(shared.statusCode, 200);
  assert.equal(shared.body.data.sourceStatus, 'Current');
  assert.equal(persisted.status, 'Shared');
  assert.equal(planSavedWith, session);
  assert.equal(notificationOptions.session, session);
});

test('sharing verifies the active assigned Advisor and commits plan plus idempotent notification in one session', async (t) => {
  const plan = planDocument();
  let savedWith, notificationOptions, notificationValues;
  const readSessions = []; observedReadSessions = readSessions; t.after(() => { observedReadSessions = null; });
  plan.sourceSummary = { sourceFingerprint: mockEmptyAcademicSources(t) };
  overrides(t, mongoose, { startSession: async () => session });
  overrides(t, AcademicRecoveryPlan, { findOne: () => query(plan) });
  overrides(t, Student, { findOne: () => query(academicStudent()) });
  overrides(t, User, { findOne: () => ({ select() { return this; }, session() { return this; }, lean: async () => ({ _id: advisorId }) }) });
  plan.save = async (options) => { savedWith = options.session; };
  overrides(t, Notification, { findOneAndUpdate: async (_filter, values, options) => { notificationValues = values.$setOnInsert; notificationOptions = options; return {}; } });
  const res = response();
  await shareRecoveryPlan({ params: { planId: String(planId) }, auth: { id: studentId } }, res, (error) => { throw error; });
  assert.equal(res.statusCode, 200);
  assert.equal(plan.status, 'Shared');
  assert.equal(String(plan.advisorAtShare), String(advisorId));
  assert.equal(savedWith, session);
  assert.ok(readSessions.length >= 6);
  assert.ok(readSessions.every((value) => value === session));
  assert.equal(notificationOptions.session, session);
  assert.equal(String(notificationValues.recipientId), String(advisorId));
  assert.equal(String(notificationValues.sourceEventId), String(planId));
});

test('sharing refuses an inactive or removed Advisor before changing the plan', async (t) => {
  const plan = planDocument(); let saved = false, notified = false;
  plan.sourceSummary = { sourceFingerprint: mockEmptyAcademicSources(t) };
  overrides(t, mongoose, { startSession: async () => session });
  overrides(t, AcademicRecoveryPlan, { findOne: () => query(plan) });
  overrides(t, Student, { findOne: () => query(academicStudent()) });
  overrides(t, User, { findOne: () => ({ select() { return this; }, session() { return this; }, lean: async () => null }) });
  plan.save = async () => { saved = true; };
  overrides(t, Notification, { findOneAndUpdate: async () => { notified = true; } });
  const res = response();
  await shareRecoveryPlan({ params: { planId: String(planId) }, auth: { id: studentId } }, res, (error) => { throw error; });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.code, 'ACTIVE_ADVISOR_REQUIRED');
  assert.equal(saved, false);
  assert.equal(notified, false);
});

test('Advisor shared-plan list is limited to active assigned students and rejects inactive Advisor accounts', async (t) => {
  let advisorFilter, studentFilter, planFilter, allowAdvisor = true;
  overrides(t, User, { findOne: (filter) => { advisorFilter = filter; return query(allowAdvisor ? { _id: advisorId } : null); } });
  overrides(t, Student, { find: (filter) => { studentFilter = filter; return query([{ _id: studentId }]); } });
  overrides(t, AcademicRecoveryPlan, { find: (filter) => { planFilter = filter; return query([]); } });
  const res = response();
  await listSharedRecoveryPlans({ auth: { id: advisorId, role: 'ADVISOR' } }, res, (error) => { throw error; });
  assert.equal(advisorFilter.accountStatus, 'ACTIVE');
  assert.equal(studentFilter.active, true);
  assert.deepEqual(planFilter.student.$in, [studentId]);
  allowAdvisor = false; planFilter = null;
  const inactive = response();
  await listSharedRecoveryPlans({ auth: { id: advisorId, role: 'ADVISOR' } }, inactive, (error) => { throw error; });
  assert.deepEqual(inactive.body.data, []);
  assert.equal(planFilter, null);
});

test('feedback uses the authenticated account name, validates the subdocument, and persists once per retry key', async (t) => {
  const plan = planDocument(); plan.status = 'Shared'; let saves = 0, notifications = [];
  overrides(t, mongoose, { startSession: async () => session });
  overrides(t, AcademicRecoveryPlan, { findById: () => query(plan) });
  overrides(t, Student, { findOne: () => ({ select() { return this; }, session() { return this; }, lean: async () => ({ _id: studentId }) }) });
  overrides(t, User, { findOne: () => ({ select() { return this; }, session() { return this; }, lean: async () => ({ _id: advisorId }) }) });
  plan.save = async (options) => { assert.equal(options.session, session); await plan.validate(); saves += 1; };
  overrides(t, Notification, { findOneAndUpdate: async (filter, values, options) => { notifications.push({ filter, values, options }); return {}; } });
  const requestId = '01234567-89ab-4abc-8def-0123456789ab';
  const req = { params: { planId: String(planId) }, user: { fullName: 'Active Advisor' }, auth: { id: advisorId, role: 'ADVISOR' },
    body: { note: 'Review the Summer prerequisite.', idempotencyKey: requestId } };
  const first = response();
  await addRecoveryPlanFeedback(req, first, (error) => { throw error; });
  const second = response();
  await addRecoveryPlanFeedback(req, second, (error) => { throw error; });
  assert.equal(first.statusCode, 200); assert.equal(second.statusCode, 200);
  assert.equal(saves, 1); assert.equal(plan.feedback.length, 1); assert.equal(notifications.length, 1);
  assert.equal(plan.feedback[0].advisorName, 'Active Advisor');
  assert.equal(notifications[0].options.session, session);
  assert.equal(String(notifications[0].filter.sourceEventId), String(plan.feedback[0]._id));
  assert.equal(first.body.data.feedback[0].idempotencyKey, undefined);
});

test('failed feedback notification is propagated so the encompassing transaction can roll back', async (t) => {
  const plan = planDocument(); plan.status = 'Shared';
  const rollbackError = new Error('notification write failed'); let savedWith;
  const failingSession = { withTransaction: async (work) => { try { await work(); } catch (error) { throw error; } }, endSession: async () => {} };
  overrides(t, mongoose, { startSession: async () => failingSession });
  overrides(t, AcademicRecoveryPlan, { findById: () => query(plan) });
  overrides(t, Student, { findOne: () => ({ select() { return this; }, session() { return this; }, lean: async () => ({ _id: studentId }) }) });
  overrides(t, User, { findOne: () => ({ select() { return this; }, session() { return this; }, lean: async () => ({ _id: advisorId }) }) });
  plan.save = async (options) => { savedWith = options.session; await plan.validate(); };
  overrides(t, Notification, { findOneAndUpdate: async () => { throw rollbackError; } });
  let passedError;
  await addRecoveryPlanFeedback({ params: { planId: String(planId) }, user: { fullName: 'Active Advisor' }, auth: { id: advisorId, role: 'ADVISOR' },
    body: { note: 'Check this course.', idempotencyKey: '01234567-89ab-4abc-8def-0123456789ac' } }, response(), (error) => { passedError = error; });
  assert.equal(savedWith, failingSession);
  assert.equal(passedError, rollbackError);
});
