import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import * as swaps from '../controllers/scheduleSwapController.js';
import { selectCourseSlots } from '../services/schedulingRules.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';

const id = n => n.toString(16).padStart(24, '0');
const TERM = id(1), OTHER_TERM = id(2), OWNER = id(3), VIEWER = id(4), OUTSIDER = id(5), REQUEST = id(6);
const groups = ['1', '2', '3'].map((groupNumber, index) => ({
  _id: id(10 + index), name: `Test group ${groupNumber}`, groupNumber, major: 'CS', semester: 3, academicTerm: TERM, published: true,
}));
const groupDetails = ({ _id, name, groupNumber }) => ({ templateId: _id, name, groupNumber });

function query(value) {
  const result = {
    select: () => result, lean: () => result, sort: () => result, populate: () => result, session: () => result,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return result;
}

async function call(handler, { actor = OWNER, body = {}, termId = TERM } = {}) {
  const response = { status: 200 };
  const res = {
    status(value) { response.status = value; return this; },
    json(value) { response.body = value; return this; },
  };
  await handler({ user: { id: actor }, params: { id: REQUEST }, query: { termId }, body }, res);
  return response;
}

function fixture({ expired = false } = {}) {
  const term = { _id: TERM, name: 'Test term', swapDeadline: new Date(Date.now() + (expired ? -60000 : 60000)) };
  const student = _id => ({ _id, type: 'Normal', role: 'NORMAL_STUDENT', active: true, accountStatus: 'ACTIVE' });
  const course = { code: 'CSEN301', name: 'Algorithms', creditHours: 6, contactHours: { lecture: 2, tutorial: 2, lab: 2 } };
  const offering = { _id: id(20), academicTerm: TERM, course, status: 'Open', enrolledCount: 3,
    scheduleSlots: groups.flatMap(({ groupNumber }, groupIndex) => ['Lecture', 'Tutorial', 'Lab'].map((type, slotIndex) => ({
      _id: id(100 + 3 * groupIndex + slotIndex), type, group: groupNumber, period: groupIndex + 1, meetingNumber: 1,
      day: ['Sunday', 'Monday', 'Tuesday'][slotIndex], startTime: '08:15', endTime: '09:45',
      location: `Room ${groupNumber}-${slotIndex}`, capacity: 1, enrolledCount: 1,
    }))) };
  const selections = groups.map(group => ({ template: group._id, courseOffering: offering._id,
    slotIds: offering.scheduleSlots.filter(slot => slot.group === group.groupNumber).map(slot => slot._id) }));
  const records = [OWNER, VIEWER, OUTSIDER].map((studentId, index) => new StudentSchedule({
    _id: id(30 + index), student: studentId, academicTerm: TERM, template: groups[index]._id,
    groupNumber: groups[index].groupNumber, status: 'Processed', complete: true,
    courses: [selectCourseSlots(offering, selections[index].slotIds, 'CS', 3, groups[index].groupNumber)],
  }));
  const [source, destination] = records;
  const savedRequest = new ScheduleSwapRequest({
    _id: REQUEST, requester: OWNER, academicTerm: TERM, requesterSchedule: source._id,
    currentGroup: groupDetails(groups[0]), desiredGroups: [groupDetails(groups[1])], currentSchedule: source.courses,
  });
  const events = [], notices = [];
  const session = { withTransaction: mock.fn(async work => work()), endSession: mock.fn(async () => {}) };

  mock.method(AcademicTerm, 'findById', termId => query({ ...term, _id: termId }));
  mock.method(AcademicTerm, 'find', () => query([term]));
  mock.method(Student, 'findById', studentId => query(student(studentId)));
  mock.method(Student, 'findOne', ({ _id }) => query(student(_id)));
  mock.method(Student, 'find', ({ _id }) => query(_id.$in.map(student)));
  mock.method(StudentSchedule, 'findOne', filter => query(records.find(record => String(record.student) === String(filter.student)
    && String(record.academicTerm) === String(filter.academicTerm) && (!filter._id || String(record._id) === String(filter._id))
    && (!filter.status || record.status === filter.status))));
  mock.method(StudentSchedule, 'find', filter => query(filter.template?.$in
    ? records.filter(record => filter.template.$in.map(String).includes(String(record.template))
      && String(record.academicTerm) === String(filter.academicTerm) && String(record.student) !== String(OWNER)
      && record.status === filter.status && record.complete && !record.validationIssues.length)
    : records.filter(record => filter.student.$in.includes(String(record.student))
      && String(record.academicTerm) === String(filter.academicTerm) && record.status === filter.status && record.complete && !record.validationIssues.length)));
  mock.method(ScheduleTemplate, 'findById', templateId => query(groups.find(group => group._id === String(templateId))));
  mock.method(ScheduleTemplate, 'find', () => query(groups));
  mock.method(ScheduleTemplateOffering, 'find', () => query(selections));
  mock.method(CourseOffering, 'find', () => query([offering]));
  offering.scheduleSlots.id = slotId => offering.scheduleSlots.find(slot => slot._id === slotId);
  mock.method(mongoose, 'startSession', async () => session);
  mock.method(ScheduleSwapRequest, 'init', async () => ScheduleSwapRequest);
  mock.method(ScheduleSwapRequest, 'findById', () => query(savedRequest));
  mock.method(ScheduleSwapRequest, 'findOne', filter => query(String(savedRequest.requester) === filter.requester ? savedRequest : null));
  mock.method(ScheduleSwapRequest, 'find', filter => query([savedRequest].filter(item =>
    (!filter.academicTerm || String(item.academicTerm) === String(filter.academicTerm))
    && (!filter.status || item.status === filter.status)
    && (!filter.requester || String(item.requester) === filter.requester)
    && (!filter['desiredGroups.templateId'] || item.desiredGroups.some(group => group.templateId.equals(filter['desiredGroups.templateId'])))
    && (!filter.$or || filter.$or.some(entry => entry.requester === String(item.requester)
      || (entry.completedBy === String(item.completedBy) && entry.status === item.status))))));
  mock.method(ScheduleSwapRequest, 'exists', () => query(null));
  mock.method(ScheduleSwapRequest, 'create', async docs => docs.map(doc => new ScheduleSwapRequest(doc)));
  const applyChange = async (filter, { $set }) => {
    if (savedRequest.status !== filter.status) return null;
    savedRequest.set($set);
    return savedRequest;
  };
  mock.method(ScheduleSwapRequest, 'updateOne', applyChange);
  mock.method(ScheduleSwapRequest, 'updateMany', applyChange);
  mock.method(ScheduleSwapRequest, 'findOneAndUpdate', applyChange);
  mock.method(ActivityEvent, 'findOne', filter => query(events.find(event => event.idempotencyKey === filter.idempotencyKey) || null));
  mock.method(ActivityEvent, 'create', async docs => {
    const created = docs.map(doc => ({ ...doc, _id: new mongoose.Types.ObjectId() })); events.push(...created); return created;
  });
  mock.method(ActivityEvent, 'updateOne', (filter, update) => {
    const event = events.find(item => String(item._id) === String(filter._id));
    if (event) Object.assign(event, update.$set);
    return Promise.resolve({ matchedCount: event ? 1 : 0 });
  });
  mock.method(Notification, 'findOneAndUpdate', async (filter, update) => {
    let notice = notices.find(item => String(item.sourceEventId) === String(filter.sourceEventId)
      && String(item.recipientId) === String(filter.recipientId) && item.recipientModel === filter.recipientModel);
    if (!notice) { notice = { ...update.$setOnInsert, _id: new mongoose.Types.ObjectId() }; notices.push(notice); }
    return notice;
  });
  const save = mock.method(StudentSchedule.prototype, 'save', async function () { return this; });
  return { source, destination, offering, savedRequest, session, save, events, notices };
}

afterEach(() => mock.restoreAll());

test('FR35 snapshots the request and notifies only eligible students in selected destination groups', async () => {
  const { source, session, events, notices } = fixture();
  const body = { termId: TERM, desiredTemplateIds: groups.slice(1).map(group => group._id), currentSchedule: [], currentGroup: groups[2] };
  const result = await call(swaps.createSwapRequest, { body });
  assert.equal(result.status, 201);
  const { request } = result.body.data;
  assert.equal(request.status, 'Open');
  assert.equal(request.currentGroup.groupNumber, source.groupNumber);
  assert.deepEqual(request.desiredGroups.map(group => group.groupNumber), ['2', '3']);
  assert.deepEqual(request.currentSchedule.schedule.map(slot => slot.type), ['Lecture', 'Tutorial', 'Lab']);
  assert.equal(ScheduleSwapRequest.create.mock.calls[0].arguments[1].session, session);
  assert.equal(events.length, 2);
  assert.ok(events.every(event => event.action === 'WHOLE_SCHEDULE_SWAP_OPENED'));
  assert.deepEqual(new Set(notices.map(notice => String(notice.recipientId))), new Set([VIEWER, OUTSIDER]));
  assert.ok(notices.every(notice => String(notice.recipientId) !== OWNER
    && String(events.find(event => String(event._id) === String(notice.sourceEventId))?.targetId) === String(notice.recipientId)));
  assert.equal(notices.length, 2);
  assert.ok(notices.every(notice => notice.recipientModel === 'Student'));

  const send = desiredTemplateIds => call(swaps.createSwapRequest, { body: { termId: TERM, desiredTemplateIds } });
  assert.equal((await send([])).status, 400);
  assert.equal((await send([groups[1]._id, groups[1]._id.toUpperCase()])).status, 400);
  assert.equal((await send([groups[0]._id])).status, 409);
  mock.method(ScheduleSwapRequest, 'exists', () => query({ _id: REQUEST }));
  assert.match((await send([groups[1]._id])).body.error.message, /already have an open/);
  assert.equal(ScheduleSwapRequest.create.mock.callCount(), 1);
});

test('FR35 rejects submission after the deadline and persists expiry of an earlier request', async () => {
  const { savedRequest } = fixture({ expired: true });
  const result = await call(swaps.createSwapRequest, { body: { termId: TERM, desiredTemplateIds: [groups[1]._id] } });
  assert.equal(result.status, 409);
  assert.match(result.body.error.message, /deadline has passed/);
  assert.equal(savedRequest.status, 'Expired');
  assert.equal(ScheduleSwapRequest.create.mock.callCount(), 0);
});

test('FR35 can open a request in a new term after the previous term’s request expires', async () => {
  const { savedRequest } = fixture();
  savedRequest.academicTerm = OTHER_TERM;
  mock.method(AcademicTerm, 'find', () => query([{ _id: OTHER_TERM, swapDeadline: new Date(Date.now() - 60000) }]));
  mock.method(ScheduleSwapRequest, 'exists', () => query(savedRequest.status === 'Open' ? savedRequest : null));
  const result = await call(swaps.createSwapRequest, { body: { termId: TERM, desiredTemplateIds: [groups[1]._id] } });
  assert.equal(result.status, 201);
  assert.equal(savedRequest.status, 'Expired');
  assert.equal(result.body.data.request.status, 'Open');
});

test('FR36 shows the full timetable only to an eligible student and omits requester identity', async () => {
  const { source, destination } = fixture();
  const list = actor => call(swaps.getEligibleOpenSwapRequests, { actor });
  const result = await list(VIEWER);
  assert.equal(result.status, 200);
  const [incoming] = result.body.data.requests;
  assert.deepEqual(Object.keys(incoming).sort(), ['academicTerm', 'createdAt', 'currentGroup', 'currentSchedule', 'desiredGroups', 'requestId', 'status']);
  assert.equal(JSON.stringify(incoming).includes(OWNER), false);
  assert.equal(incoming.currentSchedule.schedule.length, 3);
  assert.deepEqual((await list(OUTSIDER)).body.data.requests, []);
  destination.courses[0].courseCode = 'OTHER301';
  assert.deepEqual((await list(VIEWER)).body.data.requests, []);
  destination.courses[0].courseCode = source.courses[0].courseCode;
  source.status = 'Draft';
  assert.deepEqual((await list(VIEWER)).body.data.requests, []);
});

test('FR37 exchanges both assignments and notifies only the two affected students', async () => {
  const { source, destination, savedRequest, offering, session, save, events, notices } = fixture();
  const originalSlots = [source, destination].map(record => record.courses[0].slots.map(slot => String(slot.slotId)));
  const complete = (actor, termId = TERM) => call(swaps.completeSwapRequest, { actor, body: { termId } });
  assert.equal((await complete(OUTSIDER)).status, 409);
  assert.equal((await complete(OWNER)).status, 409);
  assert.equal((await complete(VIEWER, OTHER_TERM)).status, 409);
  assert.equal(save.mock.callCount(), 0);

  assert.equal((await complete(VIEWER)).status, 200);
  assert.equal(events.length, 2);
  assert.ok(events.every(event => event.action === 'WHOLE_SCHEDULE_SWAP_COMPLETED'));
  assert.deepEqual(new Set(notices.map(notice => String(notice.recipientId))), new Set([OWNER, VIEWER]));
  assert.ok(notices.every(notice => String(events.find(event => String(event._id) === String(notice.sourceEventId))?.targetId) === String(notice.recipientId)));
  assert.equal(notices.length, 2);
  assert.deepEqual([source, destination].map(record => record.groupNumber), ['2', '1']);
  assert.deepEqual([source, destination].map(record => record.courses[0].slots.map(slot => String(slot.slotId))), originalSlots.toReversed());
  assert.deepEqual([source, destination].map(record => record.courses[0].courseCode), ['CSEN301', 'CSEN301']);
  assert.equal(offering.enrolledCount, 3);
  assert.ok(offering.scheduleSlots.every(slot => slot.enrolledCount === 1));
  assert.equal(savedRequest.status, 'Completed');
  assert.equal(String(savedRequest.completedBy), VIEWER);
  assert.equal(save.mock.callCount(), 2);
  for (const { arguments: [options] } of save.mock.calls) assert.equal(options.session, session);
  assert.equal(ScheduleSwapRequest.findOneAndUpdate.mock.calls[0].arguments[2].session, session);
  assert.equal((await complete(VIEWER)).status, 409);
  assert.equal(save.mock.callCount(), 2);
  assert.equal(notices.length, 2, 'a repeated completion does not duplicate notices');
});

test('FR37 rejects stale sections or mismatched subjects before writing either assignment', async () => {
  const { source, offering, save, events, notices } = fixture();
  const complete = () => call(swaps.completeSwapRequest, { actor: VIEWER, body: { termId: TERM } });
  source.courses[0].courseCode = 'OTHER301';
  assert.match((await complete()).body.error.message, /registered courses/);
  source.courses[0].courseCode = 'CSEN301';
  offering.scheduleSlots.splice(0, 1);
  assert.match((await complete()).body.error.message, /section.*no longer exists/);
  assert.equal(save.mock.callCount(), 0);
  assert.equal(ScheduleSwapRequest.findOneAndUpdate.mock.callCount(), 0);
  assert.equal(events.length, 0);
  assert.equal(notices.length, 0);
});

test('FR38 shows completed history to both participants and excludes other students and terms', async () => {
  const { savedRequest } = fixture();
  const history = (actor, termId = TERM) => call(swaps.getMySwapRequests, { actor, termId });
  assert.equal((await history(OWNER)).body.data[0].status, 'Open');
  assert.deepEqual((await history(VIEWER)).body.data, []);
  await call(swaps.completeSwapRequest, { actor: VIEWER, body: { termId: TERM } });
  const [ownerHistory] = (await history(OWNER)).body.data;
  const [viewerHistory] = (await history(VIEWER)).body.data;
  assert.equal(ownerHistory.submittedByViewer, true);
  assert.equal(viewerHistory.submittedByViewer, false);
  assert.equal(viewerHistory.status, 'Completed');
  assert.equal(viewerHistory.completedByGroup.groupNumber, '2');
  assert.equal(viewerHistory.currentGroup.groupNumber, '1');
  assert.equal(JSON.stringify(viewerHistory).includes(OWNER), false);
  assert.deepEqual((await history(OUTSIDER)).body.data, []);
  assert.deepEqual((await history(VIEWER, OTHER_TERM)).body.data, []);
  assert.equal(savedRequest.status, 'Completed');
  assert.equal((await call(swaps.withdrawSwapRequest)).status, 409);
});

test('FR39 allows only the owner of an open request to withdraw it', async () => {
  const { savedRequest, save } = fixture();
  assert.equal((await call(swaps.withdrawSwapRequest, { actor: VIEWER })).status, 404);
  assert.equal((await call(swaps.withdrawSwapRequest)).status, 200);
  assert.equal(savedRequest.status, 'Withdrawn');
  assert.equal((await call(swaps.getMySwapRequests)).body.data[0].status, 'Withdrawn');
  assert.equal((await call(swaps.withdrawSwapRequest)).status, 409);
  assert.deepEqual((await call(swaps.getEligibleOpenSwapRequests, { actor: VIEWER })).body.data.requests, []);
  assert.equal(save.mock.callCount(), 0);
});

test('FR37–39 persist expiry and block completion and withdrawal at the deadline', async () => {
  const { savedRequest, save } = fixture({ expired: true });
  const complete = () => call(swaps.completeSwapRequest, { actor: VIEWER, body: { termId: TERM } });
  assert.equal((await complete()).status, 409);
  assert.equal(savedRequest.status, 'Expired');
  assert.equal((await call(swaps.withdrawSwapRequest)).status, 409);
  savedRequest.status = 'Open';
  assert.equal((await call(swaps.withdrawSwapRequest)).status, 409);
  assert.equal(savedRequest.status, 'Expired');
  savedRequest.status = 'Open';
  assert.equal((await call(swaps.getMySwapRequests)).body.data[0].status, 'Expired');
  assert.equal(save.mock.callCount(), 0);
});
