import assert from 'node:assert/strict';
import { test, beforeEach, afterEach, mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/schedulingRoutes.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { RevokedToken } from '../models/RevokedToken.js';
import AcademicTerm from '../models/AcademicTerm.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import CourseOffering from '../models/CourseOffering.js';
import ScheduleSwapRequest, { SWAP_STATUS } from '../models/ScheduleSwapRequest.js';
import { submitSwapRequest, getMySwapRequests } from '../controllers/schedulingSwapController.js';

const id = (n) => n.toString(16).padStart(24, '0');
const TERM = id(1), SID = id(2), TEMPLATE_1 = id(3), TEMPLATE_2 = id(4), TEMPLATE_3 = id(5), OFFERING = id(6), SLOT_1 = id(7), SLOT_2 = id(8);

const query = (value) => {
  const q = {
    session: () => q,
    populate: () => q,
    sort: () => q,
    limit: () => q,
    lean: () => q,
    select: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

const futureDeadline = new Date(Date.now() + 7 * 24 * 3600 * 1000); // 7 days in future
const pastDeadline = new Date(Date.now() - 24 * 3600 * 1000); // 1 day in past

const mockTerm = (deadline = futureDeadline) => ({
  _id: new mongoose.Types.ObjectId(TERM),
  name: 'Winter 2026',
  swapDeadline: deadline,
});

const mockStudent = () => ({
  _id: new mongoose.Types.ObjectId(SID),
  studentId: '61-00002',
  fullName: 'Normal Student 02',
  type: 'Normal',
  role: 'NORMAL_STUDENT',
  active: true,
  accountStatus: 'ACTIVE',
  major: 'CS',
  semester: 1,
});

const mockCourse = () => ({
  offeringId: new mongoose.Types.ObjectId(OFFERING),
  courseCode: 'CSEN 102',
  courseName: 'Intro to CS',
  creditHours: 6,
  slots: [
    {
      slotId: new mongoose.Types.ObjectId(SLOT_1),
      type: 'Lecture',
      group: '1',
      day: 'Monday',
      startTime: '09:00',
      endTime: '10:30',
      location: 'H1',
    },
  ],
});

const mockProcessedSchedule = () => ({
  _id: new mongoose.Types.ObjectId(),
  student: new mongoose.Types.ObjectId(SID),
  academicTerm: new mongoose.Types.ObjectId(TERM),
  template: new mongoose.Types.ObjectId(TEMPLATE_1),
  groupNumber: '1',
  status: 'Processed',
  complete: true,
  courses: [mockCourse()],
});

beforeEach(() => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  mock.method(console, 'error', () => {});
  mock.method(RevokedToken, 'exists', async () => null);
});

afterEach(() => mock.restoreAll());

async function call(fn, req = {}) {
  const result = { status: 200 };
  const res = {
    status(n) {
      result.status = n;
      return this;
    },
    json(body) {
      result.body = body;
      return this;
    },
  };
  const defaultReq = {
    params: {},
    query: { termId: TERM },
    body: { termId: TERM, desiredGroupNumbers: ['2'] },
    user: { id: SID, role: 'NORMAL_STUDENT' },
    ...req,
  };
  await fn(defaultReq, res, (err) => {
    if (err) throw err;
  });
  return result;
}

test('submitSwapRequest rejects submission after swap deadline', async () => {
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm(pastDeadline)));

  const res = await call(submitSwapRequest, {
    body: { termId: TERM, desiredGroupNumbers: ['2'] },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'SWAP_DEADLINE_PASSED');
});

test('submitSwapRequest rejects advising students', async () => {
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm()));
  mock.method(Student, 'findById', () => Promise.resolve({ ...mockStudent(), type: 'Advising' }));

  const res = await call(submitSwapRequest, {
    body: { termId: TERM, desiredGroupNumbers: ['2'] },
  });

  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'NORMAL_STUDENTS_ONLY');
});

test('submitSwapRequest rejects if student does not have a processed schedule', async () => {
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm()));
  mock.method(Student, 'findById', () => Promise.resolve(mockStudent()));
  mock.method(StudentSchedule, 'findOne', () => Promise.resolve(null));

  const res = await call(submitSwapRequest, {
    body: { termId: TERM, desiredGroupNumbers: ['2'] },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'SCHEDULE_NOT_PROCESSED');
});

test('submitSwapRequest rejects if student already has an active swap request', async () => {
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm()));
  mock.method(Student, 'findById', () => Promise.resolve(mockStudent()));
  mock.method(StudentSchedule, 'findOne', () => Promise.resolve(mockProcessedSchedule()));
  mock.method(ScheduleSwapRequest, 'findOne', () => Promise.resolve({ _id: id(9), status: 'Open' }));

  const res = await call(submitSwapRequest, {
    body: { termId: TERM, desiredGroupNumbers: ['2'] },
  });

  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'ACTIVE_SWAP_REQUEST_EXISTS');
});

test('submitSwapRequest rejects selecting current group number', async () => {
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm()));
  mock.method(Student, 'findById', () => Promise.resolve(mockStudent()));
  mock.method(StudentSchedule, 'findOne', () => Promise.resolve(mockProcessedSchedule())); // current group is '1'
  mock.method(ScheduleSwapRequest, 'findOne', () => Promise.resolve(null));

  const res = await call(submitSwapRequest, {
    body: { termId: TERM, desiredGroupNumbers: ['1'] },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'CANNOT_SELECT_CURRENT_GROUP');
});

test('submitSwapRequest rejects empty or missing desired group selection', async () => {
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm()));
  mock.method(Student, 'findById', () => Promise.resolve(mockStudent()));
  mock.method(StudentSchedule, 'findOne', () => Promise.resolve(mockProcessedSchedule()));
  mock.method(ScheduleSwapRequest, 'findOne', () => Promise.resolve(null));

  const res = await call(submitSwapRequest, {
    body: { termId: TERM, desiredGroupNumbers: [] },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'NO_DESIRED_GROUPS');
});

test('submitSwapRequest successfully saves swap request and auto-populates current group & schedule', async () => {
  const sched = mockProcessedSchedule();
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm()));
  mock.method(Student, 'findById', () => Promise.resolve(mockStudent()));
  mock.method(StudentSchedule, 'findOne', () => Promise.resolve(sched));
  mock.method(ScheduleSwapRequest, 'findOne', () => Promise.resolve(null));

  const group2Template = {
    _id: new mongoose.Types.ObjectId(TEMPLATE_2),
    name: 'CS Group 2',
    groupNumber: '2',
    academicTerm: new mongoose.Types.ObjectId(TERM),
    published: true,
    major: 'CS',
    semester: 1,
  };

  mock.method(ScheduleTemplate, 'find', () => Promise.resolve([group2Template]));
  mock.method(ScheduleTemplateOffering, 'find', () =>
    Promise.resolve([
      {
        template: group2Template._id,
        courseOffering: new mongoose.Types.ObjectId(OFFERING),
        slotIds: [new mongoose.Types.ObjectId(SLOT_2)],
      },
    ])
  );

  const mockOff = {
    _id: new mongoose.Types.ObjectId(OFFERING),
    academicTerm: new mongoose.Types.ObjectId(TERM),
    status: 'Open',
    eligibleMajors: ['CS'],
    eligibleSemesters: [1],
    course: { code: 'CSEN 102', name: 'Intro to CS', creditHours: 6, contactHours: { lecture: 2 } },
    scheduleSlots: [
      {
        _id: new mongoose.Types.ObjectId(SLOT_2),
        type: 'Lecture',
        group: '2',
        day: 'Tuesday',
        startTime: '10:00',
        endTime: '11:30',
        location: 'H2',
      },
    ],
  };

  mock.method(CourseOffering, 'find', () => query([mockOff]));
  mock.method(Student, 'findByIdAndUpdate', () => Promise.resolve(null));

  let savedData = null;
  mock.method(ScheduleSwapRequest.prototype, 'save', async function () {
    savedData = this;
    return this;
  });

  const res = await call(submitSwapRequest, {
    body: { termId: TERM, desiredGroupNumbers: ['2'] },
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  assert.equal(savedData.currentGroupNumber, '1');
  assert.deepEqual(savedData.desiredGroupNumbers, ['2']);
  assert.equal(savedData.status, 'Open');
});

test('getMySwapRequests returns active swap request and deadline info', async () => {
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm()));
  const activeReq = {
    _id: id(10),
    student: SID,
    academicTerm: TERM,
    currentGroupNumber: '1',
    desiredGroupNumbers: ['2'],
    status: 'Open',
    expiresAt: futureDeadline,
  };
  mock.method(ScheduleSwapRequest, 'find', () => query([activeReq]));

  const res = await call(getMySwapRequests, {
    query: { termId: TERM },
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.activeRequest._id, id(10));
  assert.equal(res.body.data.isDeadlinePassed, false);
});

test('getMySwapRequests automatically marks expired open requests', async () => {
  mock.method(AcademicTerm, 'findById', () => Promise.resolve(mockTerm(pastDeadline)));
  let savedStatus = null;
  const expiredOpenReq = {
    _id: id(11),
    student: SID,
    academicTerm: TERM,
    status: 'Open',
    expiresAt: pastDeadline,
    save: async function () {
      savedStatus = this.status;
    },
  };
  mock.method(ScheduleSwapRequest, 'find', () => query([expiredOpenReq]));

  const res = await call(getMySwapRequests, {
    query: { termId: TERM },
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.activeRequest, null);
  assert.equal(savedStatus, 'Expired');
  assert.equal(res.body.data.isDeadlinePassed, true);
});
