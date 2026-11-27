import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import router from '../routes/advisingStudentRoutes.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { getApprovedExtraHours } from '../services/advisingAllowance.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';

const id = (n) => n.toString(16).padStart(24, '0');
const STUDENT_1 = id(1);
const STUDENT_2 = id(2);
const STUDENT_PROBATION = id(3);
const ADVISOR_1 = id(4);
const ADVISOR_2 = id(5);
const COORDINATOR = id(6);
const TERM = id(7);
const REQUEST_1 = id(8);

const query = (value) => {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    limit: () => q,
    lean: () => q,
    session: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

const student1Doc = {
  _id: STUDENT_1,
  role: 'ADVISING_STUDENT',
  accountStatus: 'ACTIVE',
  authVersion: 0,
  type: 'Advising',
  studentId: '64-10001',
  fullName: 'Farah Zaki',
  email: 'farah.zaki@student.guc.edu.eg',
  major: 'CS',
  semester: 6, // Base allowance: 30 hours
  gpa: 2.5,
  standing: 'Good Academic Standing',
  advisor: ADVISOR_1,
  pendingRequestType: 'None',
  workflowStatus: 'Draft',
};

const student2Doc = {
  _id: STUDENT_2,
  role: 'ADVISING_STUDENT',
  accountStatus: 'ACTIVE',
  authVersion: 0,
  type: 'Advising',
  studentId: '64-10002',
  fullName: 'Karim Nabil',
  email: 'karim.nabil@student.guc.edu.eg',
  major: 'DMET',
  semester: 7, // Base allowance: 28 hours
  gpa: 3.2,
  standing: 'Good Academic Standing',
  advisor: ADVISOR_2,
  pendingRequestType: 'None',
  workflowStatus: 'Draft',
};

const probationStudentDoc = {
  _id: STUDENT_PROBATION,
  role: 'ADVISING_STUDENT',
  accountStatus: 'ACTIVE',
  authVersion: 0,
  type: 'Advising',
  studentId: '64-10003',
  fullName: 'Omar Tarek',
  email: 'omar.tarek@student.guc.edu.eg',
  major: 'CS',
  semester: 6,
  gpa: 3.85, // >= 3.70 is probation!
  standing: 'Probation',
  advisor: ADVISOR_1,
  pendingRequestType: 'None',
  workflowStatus: 'Draft',
};

const termDoc = {
  _id: TERM,
  name: 'Winter 2026',
  termStart: new Date('2026-10-01'),
  termEnd: new Date('2027-02-01'),
};

afterEach(() => {
  mock.restoreAll();
});

function installNotificationTransactionMocks(captured) {
  mock.method(Student, 'findOne', () => query({ _id: STUDENT_1 }));
  mock.method(ActivityEvent, 'findOne', () => query(null));
  mock.method(ActivityEvent, 'create', async ([event]) => [{ ...event, _id: new mongoose.Types.ObjectId() }]);
  mock.method(ActivityEvent, 'updateOne', async (filter, update, options) => {
    captured.events.push({ filter, update, options });
    return { matchedCount: 1 };
  });
  mock.method(Notification, 'findOneAndUpdate', async (filter, update, options) => {
    captured.notifications.push({ filter, values: update.$setOnInsert, options });
    return update.$setOnInsert;
  });
}

function installCoordinatorSubmissionMocks(captured) {
  mock.method(User, 'find', filter => {
    assert.deepEqual(filter, { role: 'COORDINATOR', accountStatus: 'ACTIVE' });
    return query([{ _id: COORDINATOR }]);
  });
  mock.method(ActivityEvent, 'findOne', () => query(null));
  mock.method(ActivityEvent, 'create', async ([event], options) => {
    assert.ok(options.session); captured.event = event;
    return [{ ...event, _id: new mongoose.Types.ObjectId() }];
  });
  mock.method(ActivityEvent, 'updateOne', async (_filter, update, options) => {
    assert.ok(options.session); captured.eventStatus = update.$set.notificationStatus;
    return { matchedCount: 1 };
  });
  mock.method(Notification, 'findOneAndUpdate', async (_filter, update, options) => {
    assert.ok(options.session); captured.notice = update.$setOnInsert;
    return captured.notice;
  });
}

async function withApi(userObj, path, { method = 'GET', body, setup = () => {} } = {}) {
  const catalogue = ['CSEN301','CSEN701','CSEN901','CSEN902','A'].map((code, index) => ({
    _id: id(200 + index), code, name: `${code} course`, creditHours: 4, type: 'core',
    curriculumPlacements: [{ scope: 'Common', semester: 1 }], prerequisites: [], offeringSeason: 'Winter',
  }));
  mock.method(Course, 'find', () => query(catalogue));
  mock.method(CourseOffering, 'find', () => query(catalogue.map(c => ({
    _id: id(300 + catalogue.indexOf(c)), course: c._id, academicTerm: TERM, status: 'Open', capacity: 60, enrolledCount: 0,
  }))));
  mock.method(StudentSchedule, 'find', () => query([]));
  const oldSecret = process.env.JWT_SECRET;
  const oldExpiry = process.env.JWT_EXPIRES_IN;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '7d';

  mock.method(RevokedToken, 'exists', async () => null);
  const transactionSession = { testSession: true };
  mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (work) => work(transactionSession),
    endSession: async () => {},
  }));

  if (userObj.role === 'ADVISING_STUDENT' || userObj.role === 'NORMAL_STUDENT') {
    mock.method(Student, 'findById', (reqId) => {
      const targetId = String(reqId?._id || reqId);
      if (targetId === String(STUDENT_1)) return query(student1Doc);
      if (targetId === String(STUDENT_2)) return query(student2Doc);
      if (targetId === String(STUDENT_PROBATION)) return query(probationStudentDoc);
      return query(null);
    });
  } else {
    mock.method(User, 'findById', (reqId) => {
      return query({
        _id: userObj._id || userObj.id,
        fullName: userObj.fullName || 'Staff User',
        email: userObj.email || 'staff@guc.edu.eg',
        role: userObj.role,
        accountStatus: 'ACTIVE',
        advisingStatus: 'ACTIVE',
        authVersion: 0,
      });
    });
  }

  setup();

  const app = express();
  app.use(express.json());
  app.use('/api/advising-students', router);

  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });

  const token = jwt.sign(
    { id: userObj._id || userObj.id, role: userObj.role, authVersion: 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-students${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (oldSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = oldSecret;
    if (oldExpiry === undefined) delete process.env.JWT_EXPIRES_IN;
    else process.env.JWT_EXPIRES_IN = oldExpiry;
  }
}

// ---------------------------------------------------------------- Req 83: Advisor requests extra hours
test('Req 83: Advisor successfully requests extra credit hours with itemized costs (repeated EGP 1,000, new EGP 800)', async () => {
  const advisorUser = { _id: ADVISOR_1, role: 'ADVISOR', fullName: 'Dr. Advisor One', email: 'advisor1@guc.edu.eg' };
  let createdDoc = null; const coordinatorNotice = {};

  const res = await withApi(advisorUser, '/extra-hours-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_1,
      academicTermId: TERM,
      courses: [
        { courseCode: 'CSEN 301', courseName: 'Data Structures', creditHours: 2 }, // Repeated (student previously failed it)
        { courseCode: 'CSEN 701', courseName: 'Embedded Systems', creditHours: 1 }, // New
      ],
      graduatingWithinOneYear: false,
      reason: 'Need extra 3 credit hours to graduate on track.',
    },
    setup: () => {
      installCoordinatorSubmissionMocks(coordinatorNotice);
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(ExtraHoursRequest, 'findOne', () => query(null));
      mock.method(CourseRecord, 'find', () => query([
        { courseCode: 'CSEN 301', status: 'failed' }, // Makes CSEN 301 repeated!
      ]));
      mock.method(ExtraHoursRequest, 'create', async ([doc]) => {
        createdDoc = { _id: REQUEST_1, ...doc };
        return [createdDoc];
      });
      mock.method(ExtraHoursRequest, 'findById', () => query({
        ...createdDoc,
        student: student1Doc,
        advisor: advisorUser,
        academicTerm: termDoc,
      }));
      mock.method(Student, 'updateOne', async (_filter, update, options) => {
        assert.ok(options.session); assert.equal(update.$inc.workflowRevision, 1);
        return { acknowledged: true, matchedCount: 1 };
      });
    },
  });

  assert.equal(res.status, 201);
  assert.equal(createdDoc.requestedHours, 3);
  assert.equal(createdDoc.standardAllowance, 30);
  assert.equal(createdDoc.totalHours, 33);
  assert.equal(createdDoc.coordinatorDecision, 'Pending');
  assert.equal(createdDoc.settlementStatus, 'Unsettled');
  assert.equal(coordinatorNotice.event.action, 'EXTRA_HOURS_REQUEST_SUBMITTED');
  assert.equal(coordinatorNotice.eventStatus, 'SENT');
  assert.equal(coordinatorNotice.notice.recipientId, COORDINATOR);
  assert.equal(coordinatorNotice.notice.recipientModel, 'User');
  assert.equal(String(coordinatorNotice.notice.relatedEntityId), String(createdDoc._id));
  assert.match(coordinatorNotice.notice.message, /64-10001/);
  assert.doesNotMatch(coordinatorNotice.notice.message, /Need extra 3 credit hours/);

  // Verify itemized pricing
  const csen301 = createdDoc.itemizedCost.find((c) => c.courseCode === 'CSEN301');
  assert.equal(csen301.isRepeated, true);
  assert.equal(csen301.pricePerHour, 1000); // EGP 1,000
  assert.equal(csen301.subtotal, 2000); // 2 * 1000

  const csen701 = createdDoc.itemizedCost.find((c) => c.courseCode === 'CSEN701');
  assert.equal(csen701.isRepeated, false);
  assert.equal(csen701.pricePerHour, 800); // EGP 800
  assert.equal(csen701.subtotal, 800); // 1 * 800

  // Total cost: 2000 + 800 = 2800
  assert.equal(createdDoc.totalCost, 2800);
});

test('Req 83: Probation students cannot receive extra hours (rejected with 422)', async () => {
  const advisorUser = { _id: ADVISOR_1, role: 'ADVISOR', fullName: 'Dr. Advisor One', email: 'advisor1@guc.edu.eg' };

  const res = await withApi(advisorUser, '/extra-hours-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_PROBATION,
      academicTermId: TERM,
      courses: [{ courseCode: 'CSEN 301', creditHours: 3 }],
      graduatingWithinOneYear: false,
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(probationStudentDoc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(ExtraHoursRequest, 'findOne', () => query(null));
      mock.method(CourseRecord, 'find', () => query([]));
    },
  });

  assert.equal(res.status, 422);
  assert.match(res.body.error.message, /Probation students cannot receive extra hours/i);
});

test('Req 83: Student not graduating within one year is capped at 3 extra hours (rejected with 422 if > 3)', async () => {
  const advisorUser = { _id: ADVISOR_1, role: 'ADVISOR', fullName: 'Dr. Advisor One', email: 'advisor1@guc.edu.eg' };

  const res = await withApi(advisorUser, '/extra-hours-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_1,
      academicTermId: TERM,
      courses: [
        { courseCode: 'CSEN 301', creditHours: 2 },
        { courseCode: 'CSEN 701', creditHours: 2 }, // Total 4 hours!
      ],
      graduatingWithinOneYear: false, // Not graduating within 1 year
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(ExtraHoursRequest, 'findOne', () => query(null));
      mock.method(CourseRecord, 'find', () => query([]));
    },
  });

  assert.equal(res.status, 422);
  assert.match(res.body.error.message, /at most three hours above the standard allowance/i);
});

test('Req 83: Student graduating within one year can add hours up to the 34-hour maximum', async () => {
  const advisorUser = { _id: ADVISOR_2, role: 'ADVISOR', fullName: 'Dr. Advisor Two', email: 'advisor2@guc.edu.eg' };
  let createdDoc = null; const coordinatorNotice = {};

  // Student 2 has standard allowance 28 hours (semester 7).
  // With graduatingWithinOneYear = true, can add up to 6 hours (total 34h).
  const res = await withApi(advisorUser, '/extra-hours-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_2,
      academicTermId: TERM,
      courses: [
        { courseCode: 'CSEN 901', creditHours: 3 },
        { courseCode: 'CSEN 902', creditHours: 3 },
      ],
      graduatingWithinOneYear: true,
      reason: 'Final year senior adding remaining courses.',
    },
    setup: () => {
      installCoordinatorSubmissionMocks(coordinatorNotice);
      mock.method(Student, 'findById', () => query(student2Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(ExtraHoursRequest, 'findOne', () => query(null));
      mock.method(CourseRecord, 'find', () => query([]));
      mock.method(ExtraHoursRequest, 'create', async ([doc]) => {
        createdDoc = { _id: REQUEST_1, ...doc };
        return [createdDoc];
      });
      mock.method(ExtraHoursRequest, 'findById', () => query({
        ...createdDoc,
        student: student2Doc,
        advisor: advisorUser,
        academicTerm: termDoc,
      }));
      mock.method(Student, 'updateOne', async (_filter, update, options) => {
        assert.ok(options.session); assert.equal(update.$inc.workflowRevision, 1);
        return { acknowledged: true, matchedCount: 1 };
      });
    },
  });

  assert.equal(res.status, 201);
  assert.equal(createdDoc.requestedHours, 6);
  assert.equal(createdDoc.standardAllowance, 28);
  assert.equal(createdDoc.totalHours, 34);
  assert.equal(coordinatorNotice.event.action, 'EXTRA_HOURS_REQUEST_SUBMITTED');
  assert.equal(String(coordinatorNotice.notice.relatedEntityId), String(createdDoc._id));
});

test('Req 83: Total hours may not exceed 34 even if graduating within one year (rejected with 422)', async () => {
  const advisorUser = { _id: ADVISOR_2, role: 'ADVISOR', fullName: 'Dr. Advisor Two', email: 'advisor2@guc.edu.eg' };

  // Student 2 has standard allowance 28 hours. Requesting 7 hours = 35 total hours > 34 max!
  const res = await withApi(advisorUser, '/extra-hours-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_2,
      academicTermId: TERM,
      courses: [
        { courseCode: 'CSEN 901', creditHours: 4 },
        { courseCode: 'CSEN 902', creditHours: 3 },
      ],
      graduatingWithinOneYear: true,
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(student2Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(ExtraHoursRequest, 'findOne', () => query(null));
      mock.method(CourseRecord, 'find', () => query([]));
    },
  });

  assert.equal(res.status, 422);
  assert.match(res.body.error.message, /may not exceed 34 total hours/i);
});

test('Req 83: Advisor cannot request extra hours for another advisor’s student (403 Forbidden)', async () => {
  const advisorUser = { _id: ADVISOR_1, role: 'ADVISOR', fullName: 'Dr. Advisor One', email: 'advisor1@guc.edu.eg' };

  // Student 2 belongs to ADVISOR_2!
  const res = await withApi(advisorUser, '/extra-hours-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_2,
      academicTermId: TERM,
      courses: [{ courseCode: 'CSEN 301', creditHours: 2 }],
      graduatingWithinOneYear: false,
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(student2Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
    },
  });

  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'FORBIDDEN');
});

// ---------------------------------------------------------------- Req 84, 85, 86: Coordinator views, searches and filters
test('Req 84: Coordinator views all extra-hours requests with complete details and itemized costs', async () => {
  const coordUser = { _id: COORDINATOR, role: 'COORDINATOR', fullName: 'Prof. Coordinator', email: 'coord@guc.edu.eg' };

  const mockRequests = [
    {
      _id: REQUEST_1,
      student: student1Doc,
      advisor: { fullName: 'Dr. Advisor One', email: 'advisor1@guc.edu.eg' },
      requestedHours: 3,
      standardAllowance: 30,
      totalHours: 33,
      courses: [{ courseCode: 'CSEN301', creditHours: 3, isRepeated: true, pricePerHour: 1000, subtotal: 3000 }],
      itemizedCost: [{ courseCode: 'CSEN301', creditHours: 3, isRepeated: true, pricePerHour: 1000, subtotal: 3000 }],
      totalCost: 3000,
      coordinatorDecision: 'Pending',
      settlementStatus: 'Unsettled',
      createdAt: new Date(),
    },
  ];

  const res = await withApi(coordUser, '/extra-hours-requests', {
    setup: () => {
      mock.method(ExtraHoursRequest, 'find', () => query(mockRequests));
    },
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.count, 1);
  assert.equal(res.body.data.requests[0].totalCost, 3000);
  assert.equal(res.body.data.requests[0].itemizedCost[0].isRepeated, true);
});

test('Req 85: Coordinator searches extra-hours requests using a student ID', async () => {
  const coordUser = { _id: COORDINATOR, role: 'COORDINATOR', fullName: 'Prof. Coordinator', email: 'coord@guc.edu.eg' };
  let studentSearchFilter = null;

  const res = await withApi(coordUser, '/extra-hours-requests?studentId=64-10001', {
    setup: () => {
      mock.method(Student, 'find', (filter) => {
        studentSearchFilter = filter;
        return query([{ _id: STUDENT_1 }]);
      });
      mock.method(ExtraHoursRequest, 'find', () => query([]));
    },
  });

  assert.equal(res.status, 200);
  assert.ok(studentSearchFilter.$or.some((clause) => clause.studentId instanceof RegExp));
});

test('Req 86: Coordinator filters extra-hours requests by advisor, decision, settlement option and settlement status', async () => {
  const coordUser = { _id: COORDINATOR, role: 'COORDINATOR', fullName: 'Prof. Coordinator', email: 'coord@guc.edu.eg' };
  let capturedQuery = null;

  const res = await withApi(
    coordUser,
    `/extra-hours-requests?advisorId=${ADVISOR_1}&decision=Approved&settlementOption=Next Installment&settlementStatus=Unsettled`,
    {
      setup: () => {
        mock.method(ExtraHoursRequest, 'find', (q) => {
          capturedQuery = q;
          return query([]);
        });
      },
    }
  );

  assert.equal(res.status, 200);
  assert.equal(capturedQuery.advisor, ADVISOR_1);
  assert.equal(capturedQuery.coordinatorDecision, 'Approved');
  assert.equal(capturedQuery.settlementOption, 'Next Installment');
  assert.equal(capturedQuery.settlementStatus, 'Unsettled');
});

// ---------------------------------------------------------------- Req 87: Coordinator approves or rejects
test('Req 87: Coordinator rejection requires a response note', async () => {
  const coordUser = { _id: COORDINATOR, role: 'COORDINATOR', fullName: 'Prof. Coordinator', email: 'coord@guc.edu.eg' };

  // Rejection without response note -> 400
  const resNoNote = await withApi(coordUser, `/extra-hours-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: {
      decision: 'Rejected',
      responseNote: '',
    },
  });

  assert.equal(resNoNote.status, 400);
  assert.equal(resNoNote.body.error.code, 'NOTE_REQUIRED');
});

test('Req 87: Coordinator rejects an extra-hours request and provides a response note', async () => {
  const coordUser = { _id: COORDINATOR, role: 'COORDINATOR', fullName: 'Prof. Coordinator', email: 'coord@guc.edu.eg' };

  const mockReq = {
    _id: REQUEST_1,
    student: STUDENT_1,
    coordinatorDecision: 'Pending',
    save: async () => mockReq,
  };

  const captured = { events: [], notifications: [] };
  const res = await withApi(coordUser, `/extra-hours-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: {
      decision: 'Rejected',
      responseNote: 'Course prerequisites not completed in previous term.',
    },
    setup: () => {
      installNotificationTransactionMocks(captured);
      mock.method(ExtraHoursRequest, 'findById', () => query(mockReq));
      mock.method(Student, 'updateOne', async (_filter, update, options) => {
        assert.ok(options.session); assert.equal(update.$inc.workflowRevision, 1);
        return { acknowledged: true, matchedCount: 1 };
      });
    },
  });

  assert.equal(res.status, 200);
  assert.equal(mockReq.coordinatorDecision, 'Rejected');
  assert.equal(mockReq.responseNote, 'Course prerequisites not completed in previous term.');
  assert.equal(captured.notifications.length, 1);
  assert.equal(captured.notifications[0].values.recipientId, STUDENT_1);
  assert.equal(captured.notifications[0].values.type, 'EXTRA_HOURS_REJECTED');
  assert.equal(captured.notifications[0].values.recipientModel, 'Student');
  assert.equal(captured.notifications[0].values.relatedEntityId, REQUEST_1);
  assert.match(captured.notifications[0].values.message, /rejected/i);
  assert.doesNotMatch(captured.notifications[0].values.message, /Course prerequisites/);
  assert.match(captured.notifications[0].values.sourceEventId.toString(), /./);
});

test('Req 87: Coordinator approves an extra-hours request; approval alone does NOT activate extra hours', async () => {
  const coordUser = { _id: COORDINATOR, role: 'COORDINATOR', fullName: 'Prof. Coordinator', email: 'coord@guc.edu.eg' };

  const mockReq = {
    _id: REQUEST_1,
    student: STUDENT_1,
    academicTerm: TERM,
    coordinatorDecision: 'Pending',
    courses: [{ courseCode: 'CSEN 301', creditHours: 3 }],
    graduatingWithinOneYear: false,
    save: async () => mockReq,
  };

  const captured = { events: [], notifications: [] };
  const res = await withApi(coordUser, `/extra-hours-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: {
      decision: 'Approved',
      responseNote: 'Approved for registration. Student may proceed to settlement.',
    },
    setup: () => {
      installNotificationTransactionMocks(captured);
      mock.method(ExtraHoursRequest, 'findById', () => query(mockReq));
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(CourseRecord, 'find', () => query([]));
      mock.method(Student, 'updateOne', async (_filter, update, options) => {
        assert.ok(options.session); assert.equal(update.$inc.workflowRevision, 1);
        return { acknowledged: true, matchedCount: 1 };
      });
    },
  });

  assert.equal(res.status, 200);
  assert.equal(mockReq.coordinatorDecision, 'Approved');
  assert.equal(mockReq.settlementStatus, 'Unsettled'); // Awaiting student settlement
  assert.equal(captured.notifications.length, 1);
  assert.equal(captured.notifications[0].values.recipientId, STUDENT_1);
  assert.equal(captured.notifications[0].values.type, 'EXTRA_HOURS_APPROVED');
  assert.equal(captured.notifications[0].values.recipientModel, 'Student');
  assert.equal(captured.notifications[0].values.relatedEntityId, REQUEST_1);
  assert.match(captured.notifications[0].values.message, /choose how to settle/i);
  assert.doesNotMatch(captured.notifications[0].values.message, /paid|payment confirmed/i);
  assert.equal(captured.events.length, 1);

  // Verify: getApprovedExtraHours does NOT count Unsettled approved requests!
  mock.method(ExtraHoursRequest, 'find', (q) => {
    // Queries with settlementStatus: { $in: ['Settled', 'Deferred'] }
    assert.deepEqual(q.settlementStatus, { $in: ['Settled', 'Deferred'] });
    return query([]); // Returns empty because it is Unsettled!
  });
  const AdvisingRequest = (await import('../models/AdvisingRequest.js')).default;
  mock.method(AdvisingRequest, 'find', () => query([]));

  const activeHours = await getApprovedExtraHours(STUDENT_1, TERM);
  assert.equal(activeHours, 0); // Approval alone has NOT activated the extra hours!
});

test('Req 87: approval refuses a course whose offering closed after the request was submitted', async () => {
  const request = {
    _id: REQUEST_1, student: STUDENT_1, academicTerm: TERM,
    coordinatorDecision: 'Pending', courses: [{ courseCode: 'CSEN301', creditHours: 3 }],
    graduatingWithinOneYear: false,
  };
  let approved = false;
  const result = await withApi({ _id: COORDINATOR, role: 'COORDINATOR' }, `/extra-hours-requests/${REQUEST_1}/decision`, {
    method: 'POST', body: { decision: 'Approved' }, setup: () => {
      mock.method(ExtraHoursRequest, 'findById', () => query(request));
      mock.method(ExtraHoursRequest, 'findOneAndUpdate', async () => { approved = true; return request; });
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(CourseRecord, 'find', () => query([]));
      mock.method(CourseOffering, 'find', () => query([]));
    },
  });
  assert.equal(result.status, 422);
  assert.match(result.body.error.message, /offering/i);
  assert.equal(approved, false);
});

// ---------------------------------------------------------------- Req 88: Advising Student views approved request
test('Req 88: Advising Student views Coordinator-approved extra-hours request with courses, credit hours, price/hr, subtotals and total cost', async () => {
  const mockApprovedRequest = {
    _id: REQUEST_1,
    student: STUDENT_1,
    academicTerm: { _id: TERM, name: 'Winter 2026' },
    advisor: { _id: ADVISOR_1, fullName: 'Dr. Advisor One', email: 'advisor1@guc.edu.eg' },
    coordinator: { _id: COORDINATOR, fullName: 'Prof. Coordinator', email: 'coord@guc.edu.eg' },
    requestedHours: 3,
    standardAllowance: 30,
    totalHours: 33,
    graduatingWithinOneYear: false,
    coordinatorDecision: 'Approved',
    responseNote: 'Approved for registration.',
    settlementOption: 'None',
    settlementStatus: 'Unsettled',
    courses: [
      { courseCode: 'CSEN301', courseName: 'Data Structures', creditHours: 2, isRepeated: true, pricePerHour: 1000, subtotal: 2000 },
      { courseCode: 'CSEN701', courseName: 'Embedded Systems', creditHours: 1, isRepeated: false, pricePerHour: 800, subtotal: 800 },
    ],
    itemizedCost: [
      { courseCode: 'CSEN301', courseName: 'Data Structures', creditHours: 2, isRepeated: true, pricePerHour: 1000, subtotal: 2000 },
      { courseCode: 'CSEN701', courseName: 'Embedded Systems', creditHours: 1, isRepeated: false, pricePerHour: 800, subtotal: 800 },
    ],
    totalCost: 2800,
    createdAt: new Date(),
  };

  const res = await withApi(student1Doc, '/me/extra-hours-requests', {
    setup: () => {
      mock.method(ExtraHoursRequest, 'find', () => query([mockApprovedRequest]));
    },
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);

  const reqDoc = res.body.data[0];
  assert.equal(reqDoc.coordinatorDecision, 'Approved');
  assert.equal(reqDoc.totalCost, 2800);
  assert.equal(reqDoc.itemizedCost.length, 2);

  // Check course 1 (repeated: 1000 EGP/hr)
  assert.equal(reqDoc.itemizedCost[0].courseCode, 'CSEN301');
  assert.equal(reqDoc.itemizedCost[0].creditHours, 2);
  assert.equal(reqDoc.itemizedCost[0].isRepeated, true);
  assert.equal(reqDoc.itemizedCost[0].pricePerHour, 1000);
  assert.equal(reqDoc.itemizedCost[0].subtotal, 2000);

  // Check course 2 (new: 800 EGP/hr)
  assert.equal(reqDoc.itemizedCost[1].courseCode, 'CSEN701');
  assert.equal(reqDoc.itemizedCost[1].creditHours, 1);
  assert.equal(reqDoc.itemizedCost[1].isRepeated, false);
  assert.equal(reqDoc.itemizedCost[1].pricePerHour, 800);
  assert.equal(reqDoc.itemizedCost[1].subtotal, 800);
});

test('FR96 HTTP permits only Advisors, validates identifiers and hides other Advisors’ requests', async () => {
  for (const role of ['COORDINATOR', 'ADMINISTRATOR', 'ADVISING_STUDENT']) {
    const res = await withApi({ _id: role === 'ADVISING_STUDENT' ? STUDENT_1 : COORDINATOR, role }, `/extra-hours-requests/${REQUEST_1}/withdraw`, { method: 'POST', body: {} });
    assert.equal(res.status, 403);
  }
  const advisor = { _id: ADVISOR_1, role: 'ADVISOR' };
  const invalid = await withApi(advisor, '/extra-hours-requests/bad/withdraw', { method: 'POST', body: {} });
  assert.equal(invalid.status, 400);
  const missing = await withApi(advisor, `/extra-hours-requests/${REQUEST_1}/withdraw`, { method: 'POST', body: {}, setup: () => {
    mock.method(mongoose, 'startSession', async () => ({ withTransaction: work => work(), endSession: async () => {} }));
    mock.method(ExtraHoursRequest, 'findOne', filter => { assert.equal(filter.advisor, ADVISOR_1); return query(null); });
  } });
  assert.equal(missing.status, 404);
});

test('FR96 HTTP withdraws atomically, allows identical retries, and returns safe storage errors', async () => {
  const row = { _id: REQUEST_1, student: STUDENT_1, advisor: ADVISOR_1, coordinatorDecision: 'Pending', settlementStatus: 'Unsettled', settlementOption: 'None', statusHistory: [] };
  let failure = false, writes = 0;
  const setup = () => {
    mock.method(mongoose, 'startSession', async () => ({ withTransaction: work => work(), endSession: async () => {} }));
    mock.method(ExtraHoursRequest, 'findOne', () => { if (failure) throw Error('PRIVATE_STORAGE_DETAILS'); return query(structuredClone(row)); });
    mock.method(ExtraHoursRequest, 'findOneAndUpdate', async (filter, update, options) => {
      assert.equal(filter.withdrawnAt, null); assert.equal(filter.coordinatorDecision, 'Pending'); assert.ok(options.session);
      writes++; Object.assign(row, update.$set); row.statusHistory.push(update.$push.statusHistory); return row;
    });
    mock.method(ExtraHoursRequest, 'exists', () => query(null));
    mock.method(Student, 'updateOne', async (filter, update, options) => {
      assert.ok(options.session);
      if (update.$inc?.workflowRevision === 1) assert.equal(filter._id, STUDENT_1);
      else { assert.equal(filter.pendingRequestType, 'Extra Hours'); assert.equal(update.$set.pendingRequestType, 'None'); }
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
    });
  };
  const advisor = { _id: ADVISOR_1, role: 'ADVISOR' }, path = `/extra-hours-requests/${REQUEST_1}/withdraw`;
  const first = await withApi(advisor, path, { method: 'POST', body: { advisorId: ADVISOR_2, coordinatorDecision: 'Approved' }, setup });
  assert.equal(first.status, 200); assert.equal(first.body.data.displayStatus, 'Withdrawn'); assert.equal(first.body.data.canWithdraw, false);
  assert.equal(row.withdrawnBy, ADVISOR_1); assert.equal(row.coordinatorDecision, 'Pending');
  const retry = await withApi(advisor, path, { method: 'POST', body: {}, setup });
  assert.equal(retry.status, 200); assert.equal(writes, 1); assert.equal(row.statusHistory.length, 1);
  failure = true;
  const failed = await withApi(advisor, path, { method: 'POST', body: {}, setup });
  assert.equal(failed.status, 500); assert.ok(failed.body.error.hint); assert.ok(!JSON.stringify(failed.body).includes('PRIVATE_STORAGE_DETAILS'));
});

test('FR96 Coordinator decision cannot overwrite a withdrawal that wins during review', async () => {
  let studentWrites = 0;
  const row = { _id: REQUEST_1, student: STUDENT_1, academicTerm: TERM, advisor: ADVISOR_1, coordinatorDecision: 'Pending', settlementStatus: 'Unsettled', courses: [{ courseCode: 'A', creditHours: 3 }] };
  const result = await withApi({ _id: COORDINATOR, role: 'COORDINATOR' }, `/extra-hours-requests/${REQUEST_1}/decision`, { method: 'POST', body: { decision: 'Approved' }, setup: () => {
    mock.method(mongoose, 'startSession', async () => ({ withTransaction: work => work(), endSession: async () => {} }));
    mock.method(ExtraHoursRequest, 'findById', () => query({ ...structuredClone(row), withdrawnAt: new Date() }));
    mock.method(Student, 'findById', () => { studentWrites++; return query(student1Doc); });
  } });
  assert.equal(result.status, 409); assert.equal(result.body.error.code, 'ALREADY_DECIDED'); assert.equal(row.coordinatorDecision, 'Pending'); assert.equal(studentWrites, 0);
});

test('FR96 list exposes withdrawal to its owner and filters Withdrawn separately from Pending', async () => {
  const advisor = { _id: ADVISOR_1, role: 'ADVISOR' };
  const row = { _id: REQUEST_1, advisor: ADVISOR_1, coordinatorDecision: 'Pending', settlementStatus: 'Unsettled' };
  const pending = await withApi(advisor, '/extra-hours-requests?decision=Pending', { setup: () => {
    mock.method(ExtraHoursRequest, 'find', filter => { assert.equal(filter.withdrawnAt, null); return query([row]); });
  } });
  assert.equal(pending.body.data.requests[0].canWithdraw, true);
  row.withdrawnAt = new Date();
  const withdrawn = await withApi(advisor, '/extra-hours-requests?decision=Withdrawn', { setup: () => {
    mock.method(ExtraHoursRequest, 'find', filter => { assert.deepEqual(filter.withdrawnAt, { $ne: null }); assert.equal(filter.advisor, ADVISOR_1); return query([row]); });
  } });
  assert.equal(withdrawn.body.data.requests[0].displayStatus, 'Withdrawn'); assert.equal(withdrawn.body.data.requests[0].canWithdraw, false);
});

test('FR96 withdrawn requests do not block creating a new extra-hours request for the same term', async () => {
  const result = await withApi({ _id: ADVISOR_1, role: 'ADVISOR' }, '/extra-hours-requests', { method: 'POST', body: {
    studentId: STUDENT_1, academicTermId: TERM, courses: [{ courseCode: 'A', creditHours: 3 }],
  }, setup: () => {
    installCoordinatorSubmissionMocks({});
    mock.method(Student, 'findById', () => query(student1Doc)); mock.method(AcademicTerm, 'findById', () => query(termDoc));
    mock.method(ExtraHoursRequest, 'findOne', filter => { assert.equal(filter.withdrawnAt, null); return query(null); });
    mock.method(CourseRecord, 'find', () => query([]));
    mock.method(mongoose, 'startSession', async () => ({ withTransaction: work => work(), endSession: async () => {} }));
    mock.method(ExtraHoursRequest, 'create', async ([value]) => [{ ...value, _id: REQUEST_1 }]);
    mock.method(Student, 'updateOne', async (_filter, update, options) => {
      assert.ok(options.session); assert.equal(update.$inc.workflowRevision, 1);
      return { acknowledged: true, matchedCount: 1 };
    });
    mock.method(ExtraHoursRequest, 'findById', () => query({ _id: REQUEST_1 }));
  } });
  assert.equal(result.status, 201);
});

test('FR83 course-options API returns student-specific remaining courses and enforces assigned-Advisor access', async () => {
  const setup = () => {
    mock.method(Student,'findById',()=>query(student1Doc));
    mock.method(AcademicTerm,'findById',()=>query(termDoc));
    mock.method(CourseRecord,'find',()=>query([{courseCode:'CSEN301',status:'passed'},{courseCode:'CSEN701',status:'failed'}]));
  };
  const response=await withApi({_id:ADVISOR_1,role:'ADVISOR'},`/extra-hours-course-options/${STUDENT_1}?termId=${TERM}`,{setup});
  assert.equal(response.status,200);
  assert.ok(!response.body.data.courses.some(c=>c.code==='CSEN301'));
  assert.equal(response.body.data.courses.find(c=>c.code==='CSEN701').isRepeated,true);
  const denied=await withApi({_id:ADVISOR_2,role:'ADVISOR'},`/extra-hours-course-options/${STUDENT_1}?termId=${TERM}`,{setup});
  assert.equal(denied.status,403);
  const invalid=await withApi({_id:ADVISOR_1,role:'ADVISOR'},`/extra-hours-course-options/${STUDENT_1}?termId=invalid`,{setup});
  assert.equal(invalid.status,400);
});

test('FR83 rejects forged, passed and duplicate course selections before writing a request', async () => {
  for(const [courses,records,status] of [
    [[{courseCode:'FAKE',creditHours:1}],[],422],
    [[{courseCode:'CSEN301',creditHours:1}],[{courseCode:'CSEN301',status:'passed'}],422],
    [[{courseCode:'CSEN 301',creditHours:1},{courseCode:'csen301',creditHours:1}],[],400],
    [[null],[],400],
  ]) {
    const response=await withApi({_id:ADVISOR_1,role:'ADVISOR'},'/extra-hours-requests',{method:'POST',body:{studentId:STUDENT_1,academicTermId:TERM,courses},setup:()=>{
      mock.method(Student,'findById',()=>query(student1Doc));mock.method(AcademicTerm,'findById',()=>query(termDoc));
      mock.method(CourseRecord,'find',()=>query(records));mock.method(ExtraHoursRequest,'findOne',()=>query(null));
      mock.method(ExtraHoursRequest,'create',()=>assert.fail('Invalid selection must not be saved'));
    }});
    assert.equal(response.status,status);assert.ok(response.body.error.hint);
  }
});
