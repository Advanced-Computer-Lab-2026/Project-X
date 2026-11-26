import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import router from '../routes/advisingStudentRoutes.js';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import CourseRecord from '../models/CourseRecord.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import User from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { getApprovedExtraHours } from '../services/advisingAllowance.js';

const id = (n) => n.toString(16).padStart(24, '0');
const STUDENT_1 = id(1);
const STUDENT_2 = id(2);
const ADVISOR_1 = id(3);
const ADVISOR_2 = id(4);
const COORDINATOR = id(5);
const TERM = id(6);
const REQUEST_1 = id(7);
const SCHEDULE_1 = id(8);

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
  studentId: '64-12345',
  fullName: 'Mira Salim',
  email: 'mira.salim@student.guc.edu.eg',
  major: 'CS',
  semester: 6,
  gpa: 2.8,
  standing: 'Good Standing',
  advisor: ADVISOR_1,
  pendingRequestType: 'None',
};

const student2Doc = {
  _id: STUDENT_2,
  role: 'ADVISING_STUDENT',
  accountStatus: 'ACTIVE',
  authVersion: 0,
  type: 'Advising',
  studentId: '64-54321',
  fullName: 'Hana Mostafa',
  email: 'hana.mostafa@student.guc.edu.eg',
  major: 'CS',
  semester: 6,
  gpa: 3.1,
  standing: 'Good Standing',
  advisor: ADVISOR_2,
  pendingRequestType: 'None',
};

const termDoc = {
  _id: TERM,
  name: 'Winter 2026',
  termStart: new Date('2026-10-01'),
  termEnd: new Date('2027-02-01'),
};

let workflowRevisionMockInstalled = false;
afterEach(() => {
  mock.restoreAll();
  workflowRevisionMockInstalled = false;
});

async function withApi(userObj, path, { method = 'GET', body, setup = () => {} } = {}) {
  const oldSecret = process.env.JWT_SECRET;
  const oldExpiry = process.env.JWT_EXPIRES_IN;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '7d';

  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(mongoose, 'startSession', async () => ({
    startTransaction: () => {},
    withTransaction: async (work) => work({ testSession: true }),
    commitTransaction: async () => {},
    abortTransaction: async () => {},
    endSession: () => {},
  }));
  if (!workflowRevisionMockInstalled) {
    mock.method(Student, 'updateOne', async (_filter, update, options) => {
      assert.ok(options.session, 'request transition and workflow revision share the transaction');
      assert.equal(update.$inc.workflowRevision, 1);
      return { acknowledged: true, matchedCount: 1 };
    });
    workflowRevisionMockInstalled = true;
  }

  if (userObj.role === 'ADVISING_STUDENT' || userObj.role === 'NORMAL_STUDENT') {
    mock.method(Student, 'findById', (reqId) => {
      const match = String(reqId) === STUDENT_2 ? student2Doc : student1Doc;
      return query({ ...match, authVersion: 0 });
    });
  } else {
    mock.method(User, 'findById', (reqId) => {
      const role = String(reqId) === COORDINATOR ? 'COORDINATOR' : 'ADVISOR';
      const email = String(reqId) === COORDINATOR ? 'coordinator@guc.edu.eg' : 'advisor@guc.edu.eg';
      return query({
        _id: reqId,
        fullName: 'Staff User',
        email,
        role,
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

// ---------------------------------------------------------------- FR64: Mandatory Course Removal
test('FR64: student can request mandatory course removal if course was failed or unattended', async () => {
  let createdDoc = null;
  const res = await withApi(student1Doc, '/me/advising-requests', {
    method: 'POST',
    body: {
      academicTermId: TERM,
      requestType: 'Mandatory Course Removal',
      courseCode: 'CSEN 301',
      reason: 'Need prerequisite course first',
    },
    setup: () => {
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(CourseRecord, 'findOne', () =>
        query({
          _id: id(20),
          student: STUDENT_1,
          courseCode: 'CSEN 301',
          courseName: 'Data Structures and Algorithms',
          status: 'failed',
          removalApproved: false,
        })
      );
      mock.method(AdvisingRequest, 'findOne', () => query(null));
      mock.method(AdvisingRequest, 'create', async ([doc]) => {
        createdDoc = { _id: REQUEST_1, ...doc };
        return [createdDoc];
      });
    },
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  assert.equal(createdDoc.requestType, 'Mandatory Course Removal');
  assert.equal(createdDoc.courseCode, 'CSEN 301');
  assert.equal(createdDoc.status, 'Pending');
});

test('FR64: mandatory course removal is rejected with 422 if course was never failed or unattended', async () => {
  const res = await withApi(student1Doc, '/me/advising-requests', {
    method: 'POST',
    body: {
      academicTermId: TERM,
      requestType: 'Mandatory Course Removal',
      courseCode: 'CSEN 401',
      reason: 'Course is too hard',
    },
    setup: () => {
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(CourseRecord, 'findOne', () => query(null));
    },
  });

  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'NOT_A_FAILED_COURSE');
});

test('FR64: mandatory course removal is rejected with 409 if removal was already approved', async () => {
  const res = await withApi(student1Doc, '/me/advising-requests', {
    method: 'POST',
    body: {
      academicTermId: TERM,
      requestType: 'Mandatory Course Removal',
      courseCode: 'CSEN 301',
      reason: 'Remove again',
    },
    setup: () => {
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(CourseRecord, 'findOne', () =>
        query({
          _id: id(20),
          student: STUDENT_1,
          courseCode: 'CSEN 301',
          status: 'failed',
          removalApproved: true,
        })
      );
    },
  });

  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'REMOVAL_ALREADY_APPROVED');
});

// ---------------------------------------------------------------- FR65: Extra Credit Hours
test('FR65: student can submit an extra credit hours request with valid hours (1-12)', async () => {
  let createdDoc = null;
  const res = await withApi(student1Doc, '/me/advising-requests', {
    method: 'POST',
    body: {
      academicTermId: TERM,
      requestType: 'Extra Hours',
      requestedHours: 3,
      reason: 'Graduating next semester',
    },
    setup: () => {
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(AdvisingRequest, 'findOne', () => query(null));
      mock.method(AdvisingRequest, 'create', async ([doc]) => {
        createdDoc = { _id: REQUEST_1, ...doc };
        return [createdDoc];
      });
    },
  });

  assert.equal(res.status, 201);
  assert.equal(createdDoc.requestType, 'Extra Hours');
  assert.equal(createdDoc.requestedHours, 3);
  assert.equal(createdDoc.currentAllowedHours, 30);
  assert.equal(createdDoc.status, 'Pending');
});

test('FR65: extra hours request rejects invalid hours (< 1 or > 12) with 400', async () => {
  const res = await withApi(student1Doc, '/me/advising-requests', {
    method: 'POST',
    body: {
      academicTermId: TERM,
      requestType: 'Extra Hours',
      requestedHours: 15,
      reason: 'Want more classes',
    },
    setup: () => {
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
    },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'INVALID_HOURS');
});

// ---------------------------------------------------------------- FR66: Exit Exam Request
test('FR66: student can request exit exam for a course and records Pending status', async () => {
  let createdDoc = null;
  const res = await withApi(student1Doc, '/me/advising-requests', {
    method: 'POST',
    body: {
      academicTermId: TERM,
      requestType: 'Exit Exam',
      courseCode: 'CSEN 202',
      reason: 'Need 1 course to complete graduation requirements',
    },
    setup: () => {
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(AdvisingRequest, 'findOne', () => query(null));
      mock.method(AdvisingRequest, 'create', async ([doc]) => {
        createdDoc = { _id: REQUEST_1, ...doc };
        return [createdDoc];
      });
    },
  });

  assert.equal(res.status, 201);
  assert.equal(createdDoc.requestType, 'Exit Exam');
  assert.equal(createdDoc.courseCode, 'CSEN 202');
  assert.equal(createdDoc.status, 'Pending');
});

// ---------------------------------------------------------------- FR67: Graduation Plan
test('FR67: student can submit a graduation plan with terms and expected completion', async () => {
  let createdDoc = null;
  const res = await withApi(student1Doc, '/me/advising-requests', {
    method: 'POST',
    body: {
      academicTermId: TERM,
      requestType: 'Graduation Plan',
      graduationPlan: {
        expectedGraduationTerm: 'Spring 2027',
        termsPlan: [
          { termName: 'Term 1', courses: [{ courseCode: 'CSEN 501', creditHours: 4 }] },
        ],
      },
      reason: 'Proposed roadmap to finish degree',
    },
    setup: () => {
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(AdvisingRequest, 'findOne', () => query(null));
      mock.method(AdvisingRequest, 'create', async ([doc]) => {
        createdDoc = { _id: REQUEST_1, ...doc };
        return [createdDoc];
      });
    },
  });

  assert.equal(res.status, 201);
  assert.equal(createdDoc.requestType, 'Graduation Plan');
  assert.equal(createdDoc.graduationPlan.expectedGraduationTerm, 'Spring 2027');
  assert.equal(createdDoc.status, 'Pending');
});

// ---------------------------------------------------------------- FR68: List & Withdraw
test('FR68: student can view their requests and withdraw a Pending request', async () => {
  const mockRequest = {
    _id: REQUEST_1,
    student: STUDENT_1,
    requestType: 'Extra Hours',
    status: 'Pending',
    save: async () => mockRequest,
  };

  const res = await withApi(student1Doc, `/me/advising-requests/${REQUEST_1}/withdraw`, {
    method: 'POST',
    setup: () => {
      mock.method(AdvisingRequest, 'findOne', (filter) => query(filter._id
        ? mockRequest
        : mockRequest.status === 'Pending' ? mockRequest : null));
      mock.method(AdvisingRequest, 'findOneAndUpdate', (filter, update, options) => {
        assert.equal(filter.status, 'Pending');
        assert.ok(options.session);
        Object.assign(mockRequest, update.$set);
        return query(mockRequest);
      });
    },
  });

  assert.equal(res.status, 200);
  assert.equal(mockRequest.status, 'Withdrawn');
  assert.ok(mockRequest.withdrawnAt instanceof Date);
});

test('FR68: student cannot withdraw an already resolved request (Approved/Rejected)', async () => {
  const mockApproved = {
    _id: REQUEST_1,
    student: STUDENT_1,
    requestType: 'Extra Hours',
    status: 'Approved',
  };

  const res = await withApi(student1Doc, `/me/advising-requests/${REQUEST_1}/withdraw`, {
    method: 'POST',
    setup: () => {
      mock.method(AdvisingRequest, 'findOne', () => query(mockApproved));
    },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'CANNOT_WITHDRAW');
});

// ---------------------------------------------------------------- FR69: Staff Review, Scoping & Decisions
test('FR69 & FR43: Advisor can only view requests from their assigned students', async () => {
  const advisorUser = { _id: ADVISOR_1, role: 'ADVISOR', id: ADVISOR_1, email: 'advisor@guc.edu.eg' };

  // 1. Viewing assigned student's request succeeds (200)
  const resAssigned = await withApi(advisorUser, `/advising-requests/${REQUEST_1}`, {
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () =>
        query({
          _id: REQUEST_1,
          student: student1Doc,
          requestType: 'Mandatory Course Removal',
          courseCode: 'CSEN 301',
          status: 'Pending',
        })
      );
    },
  });
  assert.equal(resAssigned.status, 200);

  // 2. Viewing other advisor's student returns 403 Forbidden
  const resOther = await withApi(advisorUser, `/advising-requests/${REQUEST_1}`, {
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () =>
        query({
          _id: REQUEST_1,
          student: student2Doc, // Assigned to ADVISOR_2
          requestType: 'Mandatory Course Removal',
          courseCode: 'CSEN 301',
          status: 'Pending',
        })
      );
    },
  });
  assert.equal(resOther.status, 403);
  assert.equal(resOther.body.error.code, 'FORBIDDEN');
});

test('FR69: Coordinator can view requests across all advising students', async () => {
  const coordUser = { _id: COORDINATOR, role: 'COORDINATOR', id: COORDINATOR, email: 'coordinator@guc.edu.eg' };

  const res = await withApi(coordUser, `/advising-requests/${REQUEST_1}`, {
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () =>
        query({
          _id: REQUEST_1,
          student: student2Doc,
          requestType: 'Extra Hours',
          status: 'Pending',
        })
      );
    },
  });
  assert.equal(res.status, 200);
});

test('FR69: Advisor approving Mandatory Course Removal updates CourseRecord removalApproved=true', async () => {
  const advisorUser = { _id: ADVISOR_1, role: 'ADVISOR', id: ADVISOR_1, email: 'advisor@guc.edu.eg' };
  let courseRecordUpdated = false;

  const mockReq = {
    _id: REQUEST_1,
    student: STUDENT_1,
    academicTerm: TERM,
    requestType: 'Mandatory Course Removal',
    courseCode: 'CSEN 301',
    status: 'Pending',
    save: async () => mockReq,
  };

  const res = await withApi(advisorUser, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: {
      decision: 'Approved',
      responseNote: 'Approved. You can take this next year.',
    },
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () => query(mockReq));
      mock.method(AdvisingRequest, 'findOne', () => query(null));
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(CourseRecord, 'updateMany', async (filter, update) => {
        if (update.$set?.removalApproved === true) courseRecordUpdated = true;
        return { acknowledged: true };
      });
    },
  });

  assert.equal(res.status, 200);
  assert.equal(mockReq.status, 'Approved');
  assert.equal(courseRecordUpdated, true);
});

test('FR69: Advisor approving Extra Hours sets approvedHours and updates schedule remaining allowance', async () => {
  const advisorUser = { _id: ADVISOR_1, role: 'ADVISOR', id: ADVISOR_1, email: 'advisor@guc.edu.eg' };
  let scheduleUpdated = false;

  const mockReq = {
    _id: REQUEST_1,
    student: STUDENT_1,
    academicTerm: TERM,
    requestType: 'Extra Hours',
    requestedHours: 3,
    status: 'Pending',
    save: async () => mockReq,
  };

  const mockSched = {
    _id: SCHEDULE_1,
    extraAllowedHours: 0,
    totalAllowedHours: 30,
    remainingHours: 12,
    save: async () => {
      scheduleUpdated = true;
      return mockSched;
    },
  };

  const res = await withApi(advisorUser, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: {
      decision: 'Approved',
      approvedHours: 3,
      responseNote: 'Granted for graduation requirements.',
    },
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () => query(mockReq));
      mock.method(AdvisingRequest, 'findOne', () => query(null));
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(StudentSchedule, 'find', () => query([mockSched]));
    },
  });

  assert.equal(res.status, 200);
  assert.equal(mockReq.status, 'Approved');
  assert.equal(mockReq.approvedHours, 3);
  assert.equal(scheduleUpdated, true);
  assert.equal(mockSched.extraAllowedHours, 3);
  assert.equal(mockSched.totalAllowedHours, 33);
  assert.equal(mockSched.remainingHours, 15);
});

test('FR69: rejecting a request requires a responseNote and records Rejection', async () => {
  const advisorUser = { _id: ADVISOR_1, role: 'ADVISOR', id: ADVISOR_1, email: 'advisor@guc.edu.eg' };

  // Missing note -> 400
  const resNoNote = await withApi(advisorUser, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: {
      decision: 'Rejected',
      responseNote: '',
    },
  });
  assert.equal(resNoNote.status, 400);
  assert.equal(resNoNote.body.error.code, 'NOTE_REQUIRED');

  // With note -> 200
  const mockReq = {
    _id: REQUEST_1,
    student: STUDENT_1,
    academicTerm: TERM,
    requestType: 'Extra Hours',
    status: 'Pending',
    save: async () => mockReq,
  };

  const resWithNote = await withApi(advisorUser, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: {
      decision: 'Rejected',
      responseNote: 'GPA too low for extra credit hours this term.',
    },
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () => query(mockReq));
      mock.method(AdvisingRequest, 'findOne', () => query(null));
      mock.method(Student, 'findById', () => query(student1Doc));
    },
  });

  assert.equal(resWithNote.status, 200);
  assert.equal(mockReq.status, 'Rejected');
  assert.equal(mockReq.responseNote, 'GPA too low for extra credit hours this term.');
});

test('FR69: getApprovedExtraHours service dynamically aggregates approved extra hours from AdvisingRequest', async () => {
  let extraHoursFilter;
  mock.method(ExtraHoursRequest, 'find', (filter) => {
    extraHoursFilter = filter;
    return query([]);
  });
  mock.method(AdvisingRequest, 'find', () =>
    query([
      { student: STUDENT_1, academicTerm: TERM, requestType: 'Extra Hours', status: 'Approved', approvedHours: 3 },
      { student: STUDENT_1, academicTerm: TERM, requestType: 'Extra Hours', status: 'Approved', approvedHours: 2 },
    ])
  );

  const extra = await getApprovedExtraHours(STUDENT_1, TERM);
  assert.equal(extra, 5);
  assert.deepEqual(extraHoursFilter, {
    student: STUDENT_1,
    coordinatorDecision: 'Approved',
    settlementStatus: { $in: ['Settled', 'Deferred'] },
    academicTerm: TERM,
  });
});
