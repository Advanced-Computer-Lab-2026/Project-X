import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { test, mock } from 'node:test';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import CourseRecord from '../models/CourseRecord.js';
import { Notification } from '../models/Notification.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import User from '../models/User.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { decideSlotChangeRequest } from '../controllers/advisingSlotChangeController.js';
import { completeSwapRequest, createSwapRequest } from '../controllers/scheduleSwapController.js';
import { markReadyForReview, processSchedule, reopenSchedule } from '../services/advisingWorkflow.js';
import { resolveMongoTestDatabase } from './helpers/mongoTestTarget.js';

// This test is intentionally skipped unless an operator explicitly supplies MONGO_TEST_URI.
const mongoTestUri = process.env.MONGO_TEST_URI;
const testRunId = randomUUID();
const serverEnvPath = fileURLToPath(new URL('../.env', import.meta.url));
const serverEnv = existsSync(serverEnvPath) ? dotenv.parse(readFileSync(serverEnvPath)) : {};
const applicationMongoUri = process.env.MONGO_URI || serverEnv.MONGO_URI;
const oid = () => new mongoose.Types.ObjectId();

async function assertUniqueIndex(collection, expectedKeys, partialFilterExpression) {
  const indexes = await collection.listIndexes().toArray();
  const found = indexes.some((index) => {
    const entries = Object.entries(index.key || {});
    const expected = Object.entries(expectedKeys);
    const partialMatches = JSON.stringify(index.partialFilterExpression || null) === JSON.stringify(partialFilterExpression || null);
    return index.unique === true && entries.length === expected.length
      && expected.every(([key, direction], indexPosition) => entries[indexPosition]?.[0] === key
        && entries[indexPosition]?.[1] === direction)
      && partialMatches;
  });
  assert.ok(found, `Required unique index is missing on ${collection.collectionName}; this test never creates indexes.`);
}

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function invoke(handler, req) {
  const res = response();
  await handler(req, res);
  return res;
}

function slotSnapshot(slot) {
  return {
    slotId: slot._id, type: slot.type, meetingNumber: slot.meetingNumber,
    group: slot.group, day: slot.day, period: slot.period,
    startTime: slot.startTime, endTime: slot.endTime, location: slot.location,
  };
}

function courseSnapshot(offeringId, courseCode, courseName, creditHours, slots) {
  return { offeringId, courseCode, courseName, creditHours, slots: slots.map(slotSnapshot) };
}

function normalStudent(_id, suffix, { active = true, accountStatus = 'ACTIVE' } = {}) {
  return {
    _id, fullName: `FR117 ${testRunId} ${suffix}`, email: `fr117.${testRunId}.${suffix.toLowerCase()}@student.guc.edu.eg`,
    passwordHash: 'test-only-password-hash', role: 'NORMAL_STUDENT', accountStatus,
    studentId: `FR117-${testRunId}-${suffix}`, type: 'Normal', faculty: 'MET', major: 'CS', semester: 1,
    standing: 'Good Academic Standing', active, workflowStatus: 'Processed',
  };
}

function advisingStudent(_id, suffix, workflowStatus = 'Draft') {
  return {
    _id, fullName: `FR117 ${testRunId} ${suffix}`, email: `fr117.${testRunId}.${suffix.toLowerCase()}@student.guc.edu.eg`,
    passwordHash: 'test-only-password-hash', role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE',
    studentId: `FR117-${testRunId}-${suffix}`, type: 'Advising', gpa: 1.5, faculty: 'MET', major: 'CS', semester: 1,
    standing: 'Good Academic Standing', active: true, workflowStatus,
  };
}

test('FR-117 Stage 1 persists eligible student notices atomically across swaps and advising transitions', {
  skip: !mongoTestUri && 'Set MONGO_TEST_URI explicitly to opt in to the FR-117 MongoDB integration test.',
}, async () => {
  const databaseName = resolveMongoTestDatabase({ testUri: mongoTestUri, applicationUri: applicationMongoUri });
  const connection = mongoose.connection;
  const termId = oid(), otherTermId = oid(), courseId = oid(), otherOfferingCourseId = oid();
  const offeringId = oid(), otherTermOfferingId = oid(), otherOfferingId = oid();
  const coordinatorId = oid();
  const requesterId = oid(), eligibleId = oid(), wrongGroupId = oid(), wrongCoursesId = oid();
  const inactiveId = oid(), draftId = oid(), otherTermStudentId = oid();
  const advisingId = oid(), rollbackAdvisingId = oid();
  const requesterScheduleId = oid(), eligibleScheduleId = oid(), wrongGroupScheduleId = oid();
  const wrongCoursesScheduleId = oid(), inactiveScheduleId = oid(), draftScheduleId = oid();
  const otherTermScheduleId = oid(), advisingScheduleId = oid(), rollbackScheduleId = oid();
  const requesterTemplateId = oid(), destinationTemplateId = oid(), otherGroupTemplateId = oid(), otherTermTemplateId = oid();
  const slotIds = { lecture: oid(), alternateLecture: oid(), tutorial: oid(), lab: oid(), otherLecture: oid(), otherTutorial: oid(), otherLab: oid() };
  const slots = [
    { _id: slotIds.lecture, type: 'Lecture', meetingNumber: 1, group: 'FR117-A', day: 'Saturday', period: 1, startTime: '08:15', endTime: '09:45', location: 'FR117 test room', capacity: 50, enrolledCount: 1 },
    { _id: slotIds.alternateLecture, type: 'Lecture', meetingNumber: 1, group: 'FR117-B', day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'FR117 test room', capacity: 50, enrolledCount: 1 },
    { _id: slotIds.tutorial, type: 'Tutorial', meetingNumber: 1, group: 'FR117-T', day: 'Monday', period: 2, startTime: '10:00', endTime: '11:30', location: 'FR117 test room', capacity: 50, enrolledCount: 1 },
    { _id: slotIds.lab, type: 'Lab', meetingNumber: 1, group: 'FR117-L', day: 'Tuesday', period: 3, startTime: '11:45', endTime: '13:15', location: 'FR117 test room', capacity: 50, enrolledCount: 1 },
  ];
  const otherTermSlots = [
    { _id: slotIds.otherLecture, type: 'Lecture', meetingNumber: 1, group: 'FR117-OTHER', day: 'Saturday', period: 1, startTime: '08:15', endTime: '09:45', location: 'FR117 test room', capacity: 50, enrolledCount: 1 },
    { _id: slotIds.otherTutorial, type: 'Tutorial', meetingNumber: 1, group: 'FR117-OTHER', day: 'Monday', period: 2, startTime: '10:00', endTime: '11:30', location: 'FR117 test room', capacity: 50, enrolledCount: 1 },
    { _id: slotIds.otherLab, type: 'Lab', meetingNumber: 1, group: 'FR117-OTHER', day: 'Tuesday', period: 3, startTime: '11:45', endTime: '13:15', location: 'FR117 test room', capacity: 50, enrolledCount: 1 },
  ];
  const courseCode = `F117${testRunId.slice(0, 8).toUpperCase()}`;
  const otherCourseCode = `F117X${testRunId.slice(0, 7).toUpperCase()}`;
  const courseName = `FR117 ${testRunId} Course`;
  const swapStudents = [
    normalStudent(requesterId, 'Requester'), normalStudent(eligibleId, 'Eligible'),
    normalStudent(wrongGroupId, 'WrongGroup'), normalStudent(wrongCoursesId, 'WrongCourses'),
    normalStudent(inactiveId, 'Inactive', { accountStatus: 'INACTIVE' }), normalStudent(draftId, 'Draft'),
    normalStudent(otherTermStudentId, 'OtherTerm'),
  ];
  const advisingStudents = [advisingStudent(advisingId, 'Advising', 'Draft'), advisingStudent(rollbackAdvisingId, 'Rollback', 'Draft')];
  const studentFixtures = [...swapStudents, ...advisingStudents];
  const studentIds = studentFixtures.map(({ _id }) => _id);
  const userFixture = {
    _id: coordinatorId, fullName: `FR117 ${testRunId} Coordinator`, email: `fr117.${testRunId}@guc.edu.eg`,
    passwordHash: 'test-only-password-hash', role: 'COORDINATOR', accountStatus: 'ACTIVE',
  };
  const termFixtures = [
    { _id: termId, name: `FR117 ${testRunId} Term`, termStart: new Date('2027-01-01'), termEnd: new Date('2027-12-31'), teachingStart: new Date('2027-02-01'), teachingEnd: new Date('2027-11-30'), advisingDeadline: new Date('2027-06-01'), swapDeadline: new Date('2027-06-02') },
    { _id: otherTermId, name: `FR117 ${testRunId} Other Term`, termStart: new Date('2027-01-01'), termEnd: new Date('2027-12-31'), teachingStart: new Date('2027-02-01'), teachingEnd: new Date('2027-11-30'), advisingDeadline: new Date('2027-06-01'), swapDeadline: new Date('2027-06-02') },
  ];
  const templates = [
    { _id: requesterTemplateId, name: `FR117 ${testRunId} Group A`, groupNumber: 'A', published: true, academicTerm: termId, major: 'CS', semester: 1 },
    { _id: destinationTemplateId, name: `FR117 ${testRunId} Group B`, groupNumber: 'B', published: true, academicTerm: termId, major: 'CS', semester: 1 },
    { _id: otherGroupTemplateId, name: `FR117 ${testRunId} Group C`, groupNumber: 'C', published: true, academicTerm: termId, major: 'CS', semester: 1 },
    { _id: otherTermTemplateId, name: `FR117 ${testRunId} Other Term Group`, groupNumber: 'D', published: true, academicTerm: otherTermId, major: 'CS', semester: 1 },
  ];
  const selectedSlots = (lectureId) => [lectureId, slotIds.tutorial, slotIds.lab].map((slotId) => ({ slotId }));
  const templateOfferings = templates.map((template) => ({ _id: oid(), template: template._id, courseOffering: template.academicTerm.equals(otherTermId) ? otherTermOfferingId : offeringId,
    slotIds: template._id.equals(requesterTemplateId) ? selectedSlots(slotIds.lecture)
      : template._id.equals(otherGroupTemplateId) ? selectedSlots(slotIds.lecture)
        : selectedSlots(template._id.equals(otherTermTemplateId) ? slotIds.otherLecture : slotIds.alternateLecture) }));
  const scheduleCourses = (lectureId, code = courseCode, offering = offeringId, termSlots = slots) => [courseSnapshot(offering, code, courseName, 3, [
    termSlots.find((slot) => String(slot._id) === String(lectureId)),
    termSlots.find(({ type }) => type === 'Tutorial'),
    termSlots.find(({ type }) => type === 'Lab'),
  ])];
  const scheduleFixtures = [
    { _id: requesterScheduleId, student: requesterId, academicTerm: termId, template: requesterTemplateId, groupNumber: 'A', status: 'Processed', complete: true, validationIssues: [], courses: scheduleCourses(slotIds.lecture), processedAt: new Date() },
    { _id: eligibleScheduleId, student: eligibleId, academicTerm: termId, template: destinationTemplateId, groupNumber: 'B', status: 'Processed', complete: true, validationIssues: [], courses: scheduleCourses(slotIds.alternateLecture), processedAt: new Date() },
    { _id: wrongGroupScheduleId, student: wrongGroupId, academicTerm: termId, template: otherGroupTemplateId, groupNumber: 'C', status: 'Processed', complete: true, validationIssues: [], courses: scheduleCourses(slotIds.lecture), processedAt: new Date() },
    { _id: wrongCoursesScheduleId, student: wrongCoursesId, academicTerm: termId, template: destinationTemplateId, groupNumber: 'B', status: 'Processed', complete: true, validationIssues: [], courses: scheduleCourses(slotIds.alternateLecture, otherCourseCode), processedAt: new Date() },
    { _id: inactiveScheduleId, student: inactiveId, academicTerm: termId, template: destinationTemplateId, groupNumber: 'B', status: 'Processed', complete: true, validationIssues: [], courses: scheduleCourses(slotIds.alternateLecture), processedAt: new Date() },
    { _id: draftScheduleId, student: draftId, academicTerm: termId, template: destinationTemplateId, groupNumber: 'B', status: 'Draft', complete: false, validationIssues: [], courses: scheduleCourses(slotIds.alternateLecture) },
    { _id: otherTermScheduleId, student: otherTermStudentId, academicTerm: otherTermId, template: otherTermTemplateId, groupNumber: 'D', status: 'Processed', complete: true, validationIssues: [], courses: scheduleCourses(slotIds.otherLecture, courseCode, otherTermOfferingId, otherTermSlots), processedAt: new Date() },
    { _id: advisingScheduleId, student: advisingId, academicTerm: termId, status: 'Draft', complete: false, validationIssues: [], courses: scheduleCourses(slotIds.lecture) },
    { _id: rollbackScheduleId, student: rollbackAdvisingId, academicTerm: termId, status: 'Draft', complete: false, validationIssues: [], courses: scheduleCourses(slotIds.lecture) },
  ];
  const actor = { id: coordinatorId, fullName: userFixture.fullName, email: userFixture.email, role: 'COORDINATOR' };
  const requestIds = new Set();
  const eventIds = new Set();
  const notificationIds = new Set();
  const slotRequestIds = new Set();
  const templateOfferingIds = new Set(templateOfferings.map(({ _id }) => String(_id)));
  let connected = false;
  let fixtureWritesStarted = false;
  let phase = 'connection and deployment preflight';

  const captureLinkedRows = async () => {
    const [swapRequests, slotRequests, events] = await Promise.all([
      ScheduleSwapRequest.find({ requester: { $in: studentIds }, academicTerm: { $in: [termId, otherTermId] } }).select('_id').lean(),
      AdvisingSlotChangeRequest.find({ student: { $in: studentIds }, academicTerm: { $in: [termId, otherTermId] } }).select('_id').lean(),
      ActivityEvent.find({ targetType: 'Student', targetId: { $in: studentIds } }).select('_id targetId').lean(),
    ]);
    swapRequests.forEach(({ _id }) => requestIds.add(String(_id)));
    slotRequests.forEach(({ _id }) => slotRequestIds.add(String(_id)));
    events.forEach(({ _id }) => eventIds.add(String(_id)));
    const linkedIds = [...requestIds, ...slotRequestIds, ...scheduleFixtures.map(({ _id }) => String(_id))].map((id) => new mongoose.Types.ObjectId(id));
    const eventObjectIds = [...eventIds].map((id) => new mongoose.Types.ObjectId(id));
    const conditions = [{ recipientModel: 'Student', recipientId: { $in: studentIds } }];
    if (linkedIds.length) conditions.push({ relatedEntityId: { $in: linkedIds } });
    if (eventObjectIds.length) conditions.push({ sourceEventId: { $in: eventObjectIds } });
    const notices = await Notification.find({ $or: conditions }).select('_id').lean();
    notices.forEach(({ _id }) => notificationIds.add(String(_id)));
  };

  const assertNotice = async (event, recipientId, notificationType, relatedEntityId) => {
    assert.equal(event.notificationStatus, 'SENT');
    assert.equal(event.targetType, 'Student');
    assert.equal(String(event.targetId), String(recipientId));
    assert.match(event.idempotencyKey, /^fr117:/);
    const notice = await Notification.findOne({ sourceEventId: event._id, recipientModel: 'Student', recipientId }).lean();
    assert.ok(notice, `Expected one persisted ${notificationType} notice for the generated student.`);
    assert.equal(notice.type, notificationType);
    assert.equal(notice.recipientModel, 'Student');
    assert.equal(String(notice.recipientId), String(recipientId));
    assert.equal(String(notice.relatedEntityId), String(relatedEntityId));
    assert.equal(String(notice.sourceEventId), String(event._id));
    notificationIds.add(String(notice._id));
    eventIds.add(String(event._id));
    return notice;
  };

  try {
    try {
      await mongoose.connect(mongoTestUri, { dbName: databaseName, serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false });
    } catch {
      throw new Error('FR-117 MongoDB test connection failed; connection details are suppressed.');
    }
    connected = true;
    assert.equal(connection.db.databaseName, databaseName, 'Connected database must match the explicitly configured test target.');
    const topology = await connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName || topology.msg === 'isdbgrid', 'MongoDB transactions require a replica set or mongos.');

    phase = 'collection and unique-index preflight';
    const requiredModels = [User, Student, AcademicTerm, Course, CourseRecord, CourseOffering, ScheduleTemplate,
      ScheduleTemplateOffering, StudentSchedule, ScheduleSwapRequest, AdvisingSlotChangeRequest, ActivityEvent, Notification];
    const collections = new Set((await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name));
    for (const model of requiredModels) assert.ok(collections.has(model.collection.collectionName), `Required collection ${model.collection.collectionName} is missing; this test never creates collections.`);
    await Promise.all([
      assertUniqueIndex(User.collection, { email: 1 }),
      assertUniqueIndex(Student.collection, { email: 1 }),
      assertUniqueIndex(Student.collection, { studentId: 1 }),
      assertUniqueIndex(Course.collection, { code: 1 }),
      assertUniqueIndex(CourseOffering.collection, { course: 1, academicTerm: 1 }),
      assertUniqueIndex(ScheduleTemplate.collection, { academicTerm: 1, name: 1 }),
      assertUniqueIndex(ScheduleTemplate.collection, { academicTerm: 1, major: 1, semester: 1, groupNumber: 1 }, { major: { $type: 'string' }, semester: { $type: 'number' }, groupNumber: { $type: 'string' } }),
      assertUniqueIndex(ScheduleTemplateOffering.collection, { template: 1, courseOffering: 1 }),
      assertUniqueIndex(StudentSchedule.collection, { student: 1, academicTerm: 1 }),
      assertUniqueIndex(ScheduleSwapRequest.collection, { requester: 1 }, { status: 'Open' }),
      assertUniqueIndex(AdvisingSlotChangeRequest.collection, { schedule: 1, currentSlotId: 1 }, { status: 'Pending' }),
      assertUniqueIndex(ActivityEvent.collection, { targetType: 1, targetId: 1, idempotencyKey: 1 }, { idempotencyKey: { $type: 'string' } }),
      assertUniqueIndex(Notification.collection, { sourceEventId: 1, recipientModel: 1, recipientId: 1 }, { sourceEventId: { $type: 'objectId' } }),
    ]);

    phase = 'generated identity collision preflight';
    assert.equal(await User.countDocuments({ $or: [{ _id: coordinatorId }, { email: userFixture.email }] }), 0);
    assert.equal(await Student.countDocuments({ $or: studentFixtures.flatMap(({ _id, email, studentId }) => [{ _id }, { email }, { studentId }]) }), 0);
    assert.equal(await AcademicTerm.countDocuments({ _id: { $in: [termId, otherTermId] } }), 0);
    assert.equal(await AcademicTerm.countDocuments({ name: { $in: termFixtures.map(({ name }) => name) } }), 0);
    assert.equal(await Course.countDocuments({ $or: [{ _id: courseId }, { code: courseCode }, { _id: otherOfferingCourseId }, { code: otherCourseCode }] }), 0);
    assert.equal(await CourseOffering.countDocuments({ _id: { $in: [offeringId, otherTermOfferingId, otherOfferingId] } }), 0);
    assert.equal(await CourseOffering.countDocuments({ course: { $in: [courseId, otherOfferingCourseId] }, academicTerm: { $in: [termId, otherTermId] } }), 0);
    assert.equal(await ScheduleTemplate.countDocuments({ _id: { $in: templates.map(({ _id }) => _id) } }), 0);
    assert.equal(await ScheduleTemplate.countDocuments({ name: { $in: templates.map(({ name }) => name) } }), 0);
    assert.equal(await ScheduleTemplateOffering.countDocuments({ _id: { $in: templateOfferings.map(({ _id }) => _id) } }), 0);
    assert.equal(await StudentSchedule.countDocuments({ _id: { $in: scheduleFixtures.map(({ _id }) => _id) } }), 0);
    assert.equal(await StudentSchedule.countDocuments({ student: { $in: studentIds }, academicTerm: { $in: [termId, otherTermId] } }), 0);
    assert.equal(await ScheduleSwapRequest.countDocuments({ requester: { $in: studentIds } }), 0);
    assert.equal(await AdvisingSlotChangeRequest.countDocuments({ student: { $in: studentIds } }), 0);
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: { $in: studentIds } }), 0);
    assert.equal(await Notification.countDocuments({ recipientModel: 'Student', recipientId: { $in: studentIds } }), 0);

    phase = 'creating UUID-tagged fixtures';
    fixtureWritesStarted = true;
    await User.create(userFixture);
    await Student.create(studentFixtures);
    await AcademicTerm.create(termFixtures);
    await Course.create([
      { _id: courseId, code: courseCode, name: courseName, creditHours: 3, type: 'core', major: 'CS', recommendedSemester: 1, offeringSeason: 'Winter', prerequisites: [] },
      { _id: otherOfferingCourseId, code: otherCourseCode, name: `FR117 ${testRunId} Other Course`, creditHours: 3, type: 'core', major: 'CS', recommendedSemester: 1, offeringSeason: 'Winter', prerequisites: [] },
    ]);
    await CourseOffering.create([
      { _id: offeringId, course: courseId, academicTerm: termId, status: 'Open', capacity: 50, enrolledCount: 1, eligibleMajors: [], eligibleSemesters: [], scheduleSlots: slots },
      { _id: otherTermOfferingId, course: courseId, academicTerm: otherTermId, status: 'Open', capacity: 50, enrolledCount: 1, eligibleMajors: [], eligibleSemesters: [], scheduleSlots: otherTermSlots },
      { _id: otherOfferingId, course: otherOfferingCourseId, academicTerm: termId, status: 'Open', capacity: 50, enrolledCount: 1, eligibleMajors: [], eligibleSemesters: [], scheduleSlots: slots },
    ]);
    await ScheduleTemplate.create(templates);
    await ScheduleTemplateOffering.create(templateOfferings);
    await StudentSchedule.create(scheduleFixtures);

    phase = 'whole-schedule swap open eligibility and retry deduplication';
    const openReq = { user: { id: String(requesterId) }, body: { termId: String(termId), desiredTemplateIds: [String(destinationTemplateId)] } };
    mock.method(Notification, 'findOneAndUpdate', () => { throw new Error('FR117 test-only notice persistence failure'); });
    try {
      const failedOpen = await invoke(createSwapRequest, openReq);
      assert.equal(failedOpen.statusCode, 500);
    } finally {
      mock.restoreAll();
    }
    assert.equal(await ScheduleSwapRequest.countDocuments({ requester: requesterId, academicTerm: termId }), 0, 'Failed open must roll back its swap request.');
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', action: 'WHOLE_SCHEDULE_SWAP_OPENED' }), 0, 'Failed open must not leave notification events.');

    const openResults = await Promise.all([invoke(createSwapRequest, openReq), invoke(createSwapRequest, openReq)]);
    assert.deepEqual(openResults.map(({ statusCode }) => statusCode).sort(), [201, 409]);
    const openRequest = await ScheduleSwapRequest.findOne({ requester: requesterId, academicTerm: termId, status: 'Open' }).lean();
    assert.ok(openRequest);
    requestIds.add(String(openRequest._id));
    const openEvents = await ActivityEvent.find({ action: 'WHOLE_SCHEDULE_SWAP_OPENED', 'details.swapRequestId': String(openRequest._id) }).lean();
    assert.equal(openEvents.length, 1, 'A repeated/concurrent open request must persist one event per eligible recipient.');
    assert.equal(String(openEvents[0].targetId), String(eligibleId), 'Only the active matching student in the selected destination group is eligible.');
    const openNotice = await assertNotice(openEvents[0], eligibleId, 'WHOLE_SCHEDULE_SWAP_OPENED', openRequest._id);
    assert.doesNotMatch(`${openNotice.title} ${openNotice.message} ${JSON.stringify(openEvents[0].details)}`, /Requester|FR117-[0-9a-f-]+-Requester|fr117\.[^\s"']+\.requester/i,
      'Open notices must not identify the requester.');
    assert.equal(await ActivityEvent.countDocuments({ action: 'WHOLE_SCHEDULE_SWAP_OPENED', targetId: { $in: [requesterId, wrongGroupId, wrongCoursesId, inactiveId, draftId, otherTermStudentId] } }), 0,
      'Wrong group, wrong course set, inactive, unprocessed, other-term, and requester students receive no open notice.');
    assert.equal(await Notification.countDocuments({ relatedEntityId: openRequest._id, recipientModel: 'Student' }), 1);

    phase = 'whole-schedule swap completion recipients and concurrent retry';
    const completionReq = { user: { id: String(eligibleId) }, params: { id: String(openRequest._id) }, body: { termId: String(termId) } };
    const completionResults = await Promise.all([invoke(completeSwapRequest, completionReq), invoke(completeSwapRequest, completionReq)]);
    assert.deepEqual(completionResults.map(({ statusCode }) => statusCode).sort(), [200, 409]);
    const completed = await ScheduleSwapRequest.findById(openRequest._id).lean();
    assert.equal(completed.status, 'Completed');
    const completionEvents = await ActivityEvent.find({ action: 'WHOLE_SCHEDULE_SWAP_COMPLETED', 'details.swapRequestId': String(openRequest._id) }).lean();
    assert.equal(completionEvents.length, 2, 'Completion creates one event for each of the two affected students.');
    const completionRecipients = completionEvents.map(({ targetId }) => String(targetId)).sort();
    assert.deepEqual(completionRecipients, [String(requesterId), String(eligibleId)].sort());
    for (const event of completionEvents) await assertNotice(event, event.targetId, 'WHOLE_SCHEDULE_SWAP_COMPLETED', openRequest._id);
    assert.equal(await Notification.countDocuments({ sourceEventId: { $in: completionEvents.map(({ _id }) => _id) }, recipientModel: 'Student' }), 2);

    phase = 'advising ready, process concurrency, reopen, and retry protection';
    await markReadyForReview(advisingScheduleId, actor);
    let readyEvent = await ActivityEvent.findOne({ targetType: 'Student', targetId: advisingId, action: 'ADVISING_SCHEDULE_READY_FOR_REVIEW' }).lean();
    assert.ok(readyEvent);
    await assertNotice(readyEvent, advisingId, 'ADVISING_SCHEDULE_READY_FOR_REVIEW', advisingScheduleId);
    const processResults = await Promise.allSettled([processSchedule(advisingScheduleId, actor), processSchedule(advisingScheduleId, actor)]);
    assert.equal(processResults.filter(({ status }) => status === 'fulfilled').length, 1);
    assert.equal(processResults.filter(({ status }) => status === 'rejected').length, 1);
    let processEvents = await ActivityEvent.find({ targetType: 'Student', targetId: advisingId, action: 'ADVISING_SCHEDULE_PROCESSED' }).lean();
    assert.equal(processEvents.length, 1);
    await assertNotice(processEvents[0], advisingId, 'ADVISING_SCHEDULE_PROCESSED', advisingScheduleId);
    const beforeRepeatedProcessEvents = await ActivityEvent.countDocuments({ targetType: 'Student', targetId: advisingId });
    const beforeRepeatedProcessNotices = await Notification.countDocuments({ recipientModel: 'Student', recipientId: advisingId });
    await assert.rejects(processSchedule(advisingScheduleId, actor));
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: advisingId }), beforeRepeatedProcessEvents);
    assert.equal(await Notification.countDocuments({ recipientModel: 'Student', recipientId: advisingId }), beforeRepeatedProcessNotices);
    await reopenSchedule(advisingScheduleId, actor, 'FR117 integration verification');
    const reopenedEvent = await ActivityEvent.findOne({ targetType: 'Student', targetId: advisingId, action: 'ADVISING_SCHEDULE_REOPENED' }).lean();
    assert.ok(reopenedEvent);
    await assertNotice(reopenedEvent, advisingId, 'ADVISING_SCHEDULE_REOPENED', advisingScheduleId);

    phase = 'advising slot-change approval and rejection, including rollback and concurrency';
    await markReadyForReview(advisingScheduleId, actor);
    const scheduleForDecisions = await StudentSchedule.findById(advisingScheduleId).lean();
    const lecture = scheduleForDecisions.courses[0].slots.find(({ type }) => type === 'Lecture');
    const tutorial = scheduleForDecisions.courses[0].slots.find(({ type }) => type === 'Tutorial');
    const [approveRequest, rejectRequest] = await AdvisingSlotChangeRequest.create([
      { student: advisingId, academicTerm: termId, schedule: advisingScheduleId, offering: offeringId, courseCode, courseName, componentType: 'Lecture', currentSlotId: lecture.slotId, currentSlot: lecture, preferenceNote: `FR117 PRIVATE preference ${testRunId}` },
      { student: advisingId, academicTerm: termId, schedule: advisingScheduleId, offering: offeringId, courseCode, courseName, componentType: 'Tutorial', currentSlotId: tutorial.slotId, currentSlot: tutorial, preferenceNote: `FR117 PRIVATE preference ${testRunId}` },
    ]);
    slotRequestIds.add(String(approveRequest._id));
    slotRequestIds.add(String(rejectRequest._id));
    const approveReq = { auth: { id: String(coordinatorId), role: 'COORDINATOR' }, params: { requestId: String(approveRequest._id) }, body: { action: 'approve', replacementSlotId: String(slotIds.alternateLecture) } };
    const rollbackRejectReq = { auth: { id: String(coordinatorId), role: 'COORDINATOR' }, params: { requestId: String(rejectRequest._id) }, body: { action: 'reject', responseNote: `FR117 PRIVATE response ${testRunId}` } };
    mock.method(Notification, 'findOneAndUpdate', () => { throw new Error('FR117 test-only notice persistence failure'); });
    try {
      const failedDecision = await invoke(decideSlotChangeRequest, rollbackRejectReq);
      assert.equal(failedDecision.statusCode, 500);
    } finally {
      mock.restoreAll();
    }
    assert.equal((await AdvisingSlotChangeRequest.findById(rejectRequest._id).lean()).status, 'Pending', 'Failed notification must roll back the rejection.');
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: advisingId, action: 'ADVISING_SLOT_CHANGE_REJECTED' }), 0);

    const approveResults = await Promise.all([invoke(decideSlotChangeRequest, approveReq), invoke(decideSlotChangeRequest, approveReq)]);
    assert.deepEqual(approveResults.map(({ statusCode }) => statusCode).sort(), [200, 409]);
    const approvedEvent = await ActivityEvent.findOne({ targetType: 'Student', targetId: advisingId, action: 'ADVISING_SLOT_CHANGE_APPROVED' }).lean();
    assert.ok(approvedEvent);
    const approvedNotice = await assertNotice(approvedEvent, advisingId, 'ADVISING_SLOT_CHANGE_APPROVED', approveRequest._id);
    assert.doesNotMatch(approvedNotice.message, /PRIVATE preference|PRIVATE response/);
    assert.equal(await Notification.countDocuments({ sourceEventId: approvedEvent._id, recipientModel: 'Student', recipientId: advisingId }), 1);
    const rejectedResponse = await invoke(decideSlotChangeRequest, rollbackRejectReq);
    assert.equal(rejectedResponse.statusCode, 200);
    const rejectedEvent = await ActivityEvent.findOne({ targetType: 'Student', targetId: advisingId, action: 'ADVISING_SLOT_CHANGE_REJECTED' }).lean();
    assert.ok(rejectedEvent);
    const rejectedNotice = await assertNotice(rejectedEvent, advisingId, 'ADVISING_SLOT_CHANGE_REJECTED', rejectRequest._id);
    assert.doesNotMatch(rejectedNotice.message, /PRIVATE preference|PRIVATE response/);
    assert.equal(await Notification.countDocuments({ sourceEventId: rejectedEvent._id, recipientModel: 'Student', recipientId: advisingId }), 1);
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: advisingId, action: { $in: ['ADVISING_SLOT_CHANGE_APPROVED', 'ADVISING_SLOT_CHANGE_REJECTED'] } }), 2);

    phase = 'advising transition rollback verification';
    mock.method(Notification, 'findOneAndUpdate', () => { throw new Error('FR117 test-only notice persistence failure'); });
    try {
      await assert.rejects(markReadyForReview(rollbackScheduleId, actor));
    } finally {
      mock.restoreAll();
    }
    const rolledBackSchedule = await StudentSchedule.findById(rollbackScheduleId).lean();
    assert.equal(rolledBackSchedule.status, 'Draft');
    assert.equal(rolledBackSchedule.workflowHistory.length, 0);
    assert.equal((await Student.findById(rollbackAdvisingId).lean()).workflowStatus, 'Draft');
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: rollbackAdvisingId }), 0);
    assert.equal(await Notification.countDocuments({ recipientModel: 'Student', recipientId: rollbackAdvisingId }), 0);

    phase = 'final event-notification consistency checks';
    await captureLinkedRows();
    for (const event of await ActivityEvent.find({ targetType: 'Student', targetId: { $in: studentIds }, notificationStatus: 'SENT' }).lean()) {
      const expectedRecipient = String(event.targetId);
      assert.equal(await Notification.countDocuments({ sourceEventId: event._id, recipientModel: 'Student', recipientId: expectedRecipient }), 1,
        'Every FR-117 SENT event must have exactly one matching student notification.');
    }
    assert.equal(await ActivityEvent.countDocuments({ targetType: 'Student', targetId: { $in: studentIds }, idempotencyKey: /^fr117:/, notificationStatus: 'PENDING' }), 0,
      'Committed FR-117 events must not remain pending.');
  } catch (error) {
    error.message = `FR-117 integration failure during ${phase}: ${error.message}`;
    throw error;
  } finally {
    mock.restoreAll();
    try {
      if (connected && fixtureWritesStarted && connection.db?.databaseName === databaseName) {
        let captureFailure = false;
        try { await captureLinkedRows(); } catch { captureFailure = true; }
        const eventObjectIds = [...eventIds].map((id) => new mongoose.Types.ObjectId(id));
        const noticeObjectIds = [...notificationIds].map((id) => new mongoose.Types.ObjectId(id));
        const swapRequestObjectIds = [...requestIds].map((id) => new mongoose.Types.ObjectId(id));
        const slotRequestObjectIds = [...slotRequestIds].map((id) => new mongoose.Types.ObjectId(id));
        const selectionObjectIds = [...templateOfferingIds].map((id) => new mongoose.Types.ObjectId(id));
        const relatedObjectIds = [...requestIds, ...slotRequestIds, ...scheduleFixtures.map(({ _id }) => String(_id))]
          .map((id) => new mongoose.Types.ObjectId(id));
        const notificationLink = [{ recipientModel: 'Student', recipientId: { $in: studentIds } }];
        if (relatedObjectIds.length) notificationLink.push({ relatedEntityId: { $in: relatedObjectIds } });
        if (eventObjectIds.length) notificationLink.push({ sourceEventId: { $in: eventObjectIds } });
        const linkedNotificationFilter = { _id: { $in: noticeObjectIds }, $or: notificationLink };
        const cleanup = [
          ['notifications', () => Notification.deleteMany(linkedNotificationFilter), () => Notification.find(linkedNotificationFilter).select('_id').lean()],
          ['activityEvents', () => ActivityEvent.deleteMany({ _id: { $in: eventObjectIds }, targetType: 'Student', targetId: { $in: studentIds } }), () => ActivityEvent.find({ _id: { $in: eventObjectIds }, targetType: 'Student', targetId: { $in: studentIds } }).select('_id').lean()],
          ['advisingSlotChangeRequests', () => AdvisingSlotChangeRequest.deleteMany({ _id: { $in: slotRequestObjectIds }, student: { $in: studentIds }, academicTerm: { $in: [termId, otherTermId] } }), () => AdvisingSlotChangeRequest.find({ _id: { $in: slotRequestObjectIds }, student: { $in: studentIds } }).select('_id').lean()],
          ['scheduleSwapRequests', () => ScheduleSwapRequest.deleteMany({ _id: { $in: swapRequestObjectIds }, requester: { $in: studentIds }, academicTerm: { $in: [termId, otherTermId] } }), () => ScheduleSwapRequest.find({ _id: { $in: swapRequestObjectIds }, requester: { $in: studentIds } }).select('_id').lean()],
          ['studentSchedules', () => StudentSchedule.deleteMany({ _id: { $in: scheduleFixtures.map(({ _id }) => _id) }, student: { $in: studentIds }, academicTerm: { $in: [termId, otherTermId] } }), () => StudentSchedule.find({ _id: { $in: scheduleFixtures.map(({ _id }) => _id) }, student: { $in: studentIds } }).select('_id').lean()],
          ['scheduleTemplateOfferings', () => ScheduleTemplateOffering.deleteMany({ _id: { $in: selectionObjectIds }, template: { $in: templates.map(({ _id }) => _id) }, courseOffering: { $in: [offeringId, otherTermOfferingId] } }), () => ScheduleTemplateOffering.find({ _id: { $in: selectionObjectIds }, template: { $in: templates.map(({ _id }) => _id) } }).select('_id').lean()],
          ['scheduleTemplates', () => ScheduleTemplate.deleteMany({ _id: { $in: templates.map(({ _id }) => _id) }, academicTerm: { $in: [termId, otherTermId] }, name: { $in: templates.map(({ name }) => name) } }), () => ScheduleTemplate.find({ _id: { $in: templates.map(({ _id }) => _id) }, academicTerm: { $in: [termId, otherTermId] } }).select('_id').lean()],
          ['courseOfferings', () => CourseOffering.deleteMany({ _id: { $in: [offeringId, otherTermOfferingId, otherOfferingId] }, course: { $in: [courseId, otherOfferingCourseId] }, academicTerm: { $in: [termId, otherTermId] } }), () => CourseOffering.find({ _id: { $in: [offeringId, otherTermOfferingId, otherOfferingId] }, course: { $in: [courseId, otherOfferingCourseId] } }).select('_id').lean()],
          ['courses', () => Course.deleteMany({ _id: { $in: [courseId, otherOfferingCourseId] }, code: { $in: [courseCode, otherCourseCode] } }), () => Course.find({ _id: { $in: [courseId, otherOfferingCourseId] } }).select('_id').lean()],
          ['students', () => Student.deleteMany({ _id: { $in: studentIds }, email: { $in: studentFixtures.map(({ email }) => email) }, studentId: { $in: studentFixtures.map(({ studentId }) => studentId) } }), () => Student.find({ _id: { $in: studentIds } }).select('_id').lean()],
          ['users', () => User.deleteMany({ _id: coordinatorId, email: userFixture.email }), () => User.find({ _id: coordinatorId, email: userFixture.email }).select('_id').lean()],
          ['academicTerms', () => AcademicTerm.deleteMany({ _id: { $in: [termId, otherTermId] }, name: { $in: termFixtures.map(({ name }) => name) } }), () => AcademicTerm.find({ _id: { $in: [termId, otherTermId] } }).select('_id').lean()],
        ];
        const deletions = await Promise.allSettled(cleanup.map(([, remove]) => remove()));
        const verifications = await Promise.allSettled(cleanup.map(([, , verify]) => verify()));
        const leftovers = [];
        if (captureFailure) leftovers.push('linked-record capture failed');
        for (let index = 0; index < cleanup.length; index += 1) {
          if (deletions[index].status === 'rejected') leftovers.push(`${cleanup[index][0]} cleanup failed`);
          if (verifications[index].status === 'rejected') leftovers.push(`${cleanup[index][0]} verification failed`);
          else if (verifications[index].value.length) leftovers.push(`${cleanup[index][0]} IDs ${verifications[index].value.map(({ _id }) => _id).join(',')}`);
        }
        const scopedReadChecks = await Promise.allSettled([
          ['activityEvents', () => ActivityEvent.find({ targetType: 'Student', targetId: { $in: studentIds } }).select('_id').lean()],
          ['notifications', () => Notification.find({ $or: [
            { recipientModel: 'Student', recipientId: { $in: studentIds } },
            { relatedEntityId: { $in: relatedObjectIds } },
            { sourceEventId: { $in: eventObjectIds } },
          ] }).select('_id').lean()],
          ['scheduleSwapRequests', () => ScheduleSwapRequest.find({ requester: { $in: studentIds } }).select('_id').lean()],
          ['advisingSlotChangeRequests', () => AdvisingSlotChangeRequest.find({ student: { $in: studentIds } }).select('_id').lean()],
        ].map(async ([label, query]) => ({ label, rows: await query() })));
        for (const result of scopedReadChecks) {
          if (result.status === 'rejected') leftovers.push('linked-record final read check failed');
          else if (result.value.rows.length) leftovers.push(`${result.value.label} IDs ${result.value.rows.map(({ _id }) => _id).join(',')}`);
        }
        if (leftovers.length) throw new Error(`FR-117 cleanup incomplete: ${leftovers.join('; ')}; run=${testRunId}; generated students=${studentIds.join(',')}; events=${[...eventIds].join(',')}; notifications=${[...notificationIds].join(',')}.`);
      }
    } finally {
      if (connected || mongoose.connection.readyState !== 0) await mongoose.disconnect();
    }
  }
});
