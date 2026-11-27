import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import router from '../routes/advisingStudentRoutes.js';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import CourseOffering from '../models/CourseOffering.js';
import CourseRecord from '../models/CourseRecord.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import User from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';
import { removeCourseFromUnprocessedDrafts } from '../controllers/advisingRequestController.js';

const id = (n) => n.toString(16).padStart(24, '0');
const STUDENT_1 = id(1);
const STUDENT_2 = id(2);
const ADVISOR_1 = id(3);
const ADVISOR_2 = id(4);
const COORDINATOR = id(5);
const TERM = id(6);
const REQUEST_1 = id(7);
const SCHEDULE_DRAFT = id(8);
const SCHEDULE_READY = id(9);
const OFFERING_1 = id(10);
const SLOT_1 = id(11);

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
  studentId: '64-99999',
  fullName: 'Omar Tarek',
  email: 'omar.tarek@student.guc.edu.eg',
  major: 'CS',
  semester: 6,
  gpa: 2.4,
  standing: 'Probation',
  advisor: ADVISOR_2,
  pendingRequestType: 'None',
};

const advisor1User = {
  _id: ADVISOR_1,
  role: 'ADVISOR',
  fullName: 'Noura Hassan',
  email: 'noura.hassan@guc.edu.eg',
  accountStatus: 'ACTIVE',
  authVersion: 0,
};

const advisor2User = {
  _id: ADVISOR_2,
  role: 'ADVISOR',
  fullName: 'Karim Mansour',
  email: 'karim.mansour@guc.edu.eg',
  accountStatus: 'ACTIVE',
  authVersion: 0,
};

const coordinatorUser = {
  _id: COORDINATOR,
  role: 'COORDINATOR',
  fullName: 'Mona El-Sayed',
  email: 'mona.elsayed@guc.edu.eg',
  accountStatus: 'ACTIVE',
  authVersion: 0,
};

const termDoc = {
  _id: TERM,
  name: 'Winter 2027',
  termStart: new Date('2026-10-01'),
  termEnd: new Date('2027-02-01'),
};

let workflowRevisionWrites = 0;
let workflowRevisionSet = null;

afterEach(() => {
  mock.restoreAll();
});

async function withApi(userObj, path, { method = 'GET', body, setup = () => {} } = {}) {
  const oldSecret = process.env.JWT_SECRET;
  const oldExpiry = process.env.JWT_EXPIRES_IN;
  workflowRevisionWrites = 0;
  workflowRevisionSet = null;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '7d';

  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(mongoose, 'startSession', async () => {
    const session = {
      withTransaction: async (work) => work(session),
      endSession: async () => {},
    };
    return session;
  });
  mock.method(Student, 'updateOne', async (filter, update, options) => {
    assert.ok(options.session, 'request transition and workflow revision share the transaction');
    assert.equal(String(filter._id), String(STUDENT_1));
    assert.equal(update.$inc.workflowRevision, 1);
    workflowRevisionWrites += 1;
    workflowRevisionSet = update.$set;
    return { acknowledged: true, matchedCount: 1 };
  });

  if (userObj.role === 'ADVISING_STUDENT' || userObj.role === 'NORMAL_STUDENT') {
    mock.method(Student, 'findById', (reqId) => {
      const key = String(reqId?._id || reqId);
      if (key === String(STUDENT_1)) return query(student1Doc);
      if (key === String(STUDENT_2)) return query(student2Doc);
      return query(null);
    });
  } else {
    mock.method(User, 'findById', (reqId) => {
      const key = String(reqId?._id || reqId);
      if (key === String(COORDINATOR)) return query(coordinatorUser);
      if (key === String(ADVISOR_2)) return query(advisor2User);
      if (key === String(ADVISOR_1)) return query(advisor1User);
      return query({
        _id: userObj._id || userObj.id,
        fullName: userObj.fullName || 'Staff User',
        email: userObj.email || 'staff@guc.edu.eg',
        role: userObj.role,
        accountStatus: 'ACTIVE',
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
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/advising-students${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }
    );
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (oldSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = oldSecret;
    if (oldExpiry === undefined) delete process.env.JWT_EXPIRES_IN;
    else process.env.JWT_EXPIRES_IN = oldExpiry;
  }
}

// ---------------------------------------------------------------- FR 64: Access Control & Submission

test('FR 64: Student cannot submit mandatory-course removal via /advising-requests or legacy /me/advising-requests', async () => {
  const newPath = await withApi(student1Doc, '/advising-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_1,
      courseCode: 'CSEN 301',
      reason: 'Attempting student submission.',
    },
  });
  assert.equal(newPath.status, 403);

  const legacyPath = await withApi(student1Doc, '/me/advising-requests', {
    method: 'POST',
    body: {
      requestType: 'Mandatory Course Removal',
      courseCode: 'CSEN 301',
      reason: 'Legacy route removed.',
    },
  });
  assert.equal(legacyPath.status, 403);
});

test('FR 64: Coordinator cannot submit mandatory-course removal requests (Advisor-only)', async () => {
  const res = await withApi(coordinatorUser, '/advising-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_1,
      courseCode: 'CSEN 301',
      reason: 'Coordinator should review, not submit.',
    },
  });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'FORBIDDEN');
});

test('FR 64: Advisor cannot submit mandatory-course removal for an unassigned student', async () => {
  const res = await withApi(advisor1User, '/advising-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_2,
      academicTermId: TERM,
      courseCode: 'CSEN 301',
      reasonCategory: 'Incorrect Mandatory Designation (First Makeup Eligibility)',
      reason: 'Student is assigned to another advisor.',
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(student2Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
    },
  });

  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'FORBIDDEN');
});

test('FR 64: Rejects Second Makeup request when student has 3 unresolved failed courses (rule allows 1 or 2)', async () => {
  const res = await withApi(advisor1User, '/advising-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_1,
      academicTermId: TERM,
      courseCode: 'CSEN 301',
      reasonCategory: 'Incorrect Mandatory Designation (Second Makeup Eligibility)',
      reason: 'Checking second makeup eligibility with 3 failed courses.',
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(CourseRecord, 'find', () =>
        query([
          { courseCode: 'CSEN 301', courseName: 'Data Structures', status: 'failed', term: 'Spring', academicYear: 2026 },
          { courseCode: 'MATH 301', courseName: 'Linear Algebra', status: 'failed', term: 'Spring', academicYear: 2026 },
          { courseCode: 'PHYS 201', courseName: 'Mechanics', status: 'failed', term: 'Fall', academicYear: 2025 },
        ])
      );
    },
  });

  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'SECOND_MAKEUP_INELIGIBLE');
});

test('FR 64: Rejects non-mandatory course and duplicate pending removal request', async () => {
  const nonMandatory = await withApi(advisor1User, '/advising-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_1,
      courseCode: 'CSEN 102',
      reasonCategory: 'Other Academic Justification',
      reason: 'Course was already passed.',
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(CourseRecord, 'find', () =>
        query([
          { courseCode: 'CSEN 102', courseName: 'Intro to CS', status: 'passed', grade: 'B', term: 'Spring', academicYear: 2026 },
        ])
      );
    },
  });
  assert.equal(nonMandatory.status, 422);
  assert.equal(nonMandatory.body.error.code, 'NOT_A_MANDATORY_COURSE');

  mock.restoreAll();

  const duplicate = await withApi(advisor1User, '/advising-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_1,
      courseCode: 'CSEN 301',
      reasonCategory: 'Incorrect Mandatory Designation (First Makeup Eligibility)',
      reason: 'Duplicate request test.',
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(CourseRecord, 'find', () =>
        query([
          { courseCode: 'CSEN 301', courseName: 'Data Structures', status: 'failed', term: 'Spring', academicYear: 2026 },
        ])
      );
      mock.method(AdvisingRequest, 'findOne', () =>
        query({ _id: REQUEST_1, status: 'Pending', requestType: 'Mandatory Course Removal' })
      );
    },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'DUPLICATE_PENDING_REQUEST');
});

test('FR 64: Assigned Advisor submits valid Second Makeup mandatory removal request when student has 2 failed courses', async () => {
  let createdPayload = null, eventPayload = null, noticePayload = null;

  const res = await withApi(advisor1User, '/advising-requests', {
    method: 'POST',
    body: {
      studentId: STUDENT_1,
      academicTermId: TERM,
      courseCode: 'csen301',
      reasonCategory: 'Incorrect Mandatory Designation (Second Makeup Eligibility)',
      reason: 'Student has only 2 failed courses and qualifies for a second makeup.',
    },
    setup: () => {
      mock.method(Student, 'findById', () => query(student1Doc));
      mock.method(User, 'find', filter => {
        assert.deepEqual(filter, { role: 'COORDINATOR', accountStatus: 'ACTIVE' });
        return query([{ _id: COORDINATOR }]);
      });
      mock.method(ActivityEvent, 'findOne', () => query(null));
      mock.method(ActivityEvent, 'create', async ([event], options) => {
        assert.ok(options.session); eventPayload = event; return [{ ...event, _id: new mongoose.Types.ObjectId() }];
      });
      mock.method(ActivityEvent, 'updateOne', async (_filter, _update, options) => { assert.ok(options.session); return { matchedCount: 1 }; });
      mock.method(Notification, 'findOneAndUpdate', async (_filter, update, options) => { assert.ok(options.session); noticePayload = update.$setOnInsert; return noticePayload; });
      mock.method(AcademicTerm, 'findById', () => query(termDoc));
      mock.method(CourseRecord, 'find', () =>
        query([
          { courseCode: 'CSEN 301', courseName: 'Data Structures', status: 'failed', term: 'Spring', academicYear: 2026 },
          { courseCode: 'MATH 301', courseName: 'Linear Algebra', status: 'failed', term: 'Spring', academicYear: 2026 },
        ])
      );
      let findOneCalls = 0;
      mock.method(AdvisingRequest, 'findOne', () => {
        findOneCalls += 1;
        if (findOneCalls <= 2) return query(null); // preflight and transactional duplicate check
        return query({ _id: REQUEST_1, requestType: 'Mandatory Course Removal', status: 'Pending' }); // status synchronization
      });
      mock.method(AdvisingRequest, 'create', async (docs) => {
        createdPayload = docs[0];
        return [{ _id: REQUEST_1, ...docs[0] }];
      });
      mock.method(AdvisingRequest, 'findById', () =>
        query({
          _id: REQUEST_1,
          ...createdPayload,
          student: student1Doc,
          requestedBy: advisor1User,
          academicTerm: termDoc,
        })
      );
    },
  });

  assert.equal(res.status, 201);
  assert.equal(workflowRevisionWrites, 1);
  assert.equal(createdPayload.requestType, 'Mandatory Course Removal');
  assert.equal(createdPayload.courseCode, 'CSEN 301');
  assert.equal(String(createdPayload.requestedBy), String(ADVISOR_1));
  assert.equal(
    createdPayload.reasonCategory,
    'Incorrect Mandatory Designation (Second Makeup Eligibility)'
  );
  assert.equal(workflowRevisionSet.pendingRequestType, 'Mandatory Course Removal');
  assert.equal(eventPayload.action, 'MANDATORY_COURSE_REMOVAL_SUBMITTED');
  assert.match(eventPayload.idempotencyKey, new RegExp(`mandatory-course-removal:${REQUEST_1}`));
  assert.equal(noticePayload.recipientId, COORDINATOR);
  assert.equal(noticePayload.recipientModel, 'User');
  assert.equal(String(noticePayload.relatedEntityId), String(REQUEST_1));
});

// ---------------------------------------------------------------- FR 65–67: Search & Filtering

test('FR 65–67: Coordinator searches by student ID, course code, or Advisor email and filters by status, advisorId, and date range', async () => {
  let capturedFindQuery = null;

  const res = await withApi(
    coordinatorUser,
    `/advising-requests?q=${encodeURIComponent('noura.hassan@guc.edu.eg')}&status=Pending&advisorId=${ADVISOR_1}&submittedFrom=2026-11-01&submittedTo=2026-11-30`,
    {
      setup: () => {
        mock.method(Student, 'find', () => query([student1Doc]));
        mock.method(User, 'find', () => query([{ _id: ADVISOR_1 }]));
        mock.method(AdvisingRequest, 'find', (mongoQuery) => {
          capturedFindQuery = mongoQuery;
          return query([
            {
              _id: REQUEST_1,
              requestType: 'Mandatory Course Removal',
              courseCode: 'CSEN 301',
              status: 'Pending',
              student: student1Doc,
              requestedBy: advisor1User,
              createdAt: new Date('2026-11-16T10:00:00Z'),
            },
          ]);
        });
      },
    }
  );

  assert.equal(res.status, 200);
  assert.equal(res.body.count, 1);
  assert.equal(res.body.data[0].requestedBy.email, 'noura.hassan@guc.edu.eg');

  const clauses = capturedFindQuery.$and;
  assert.ok(clauses.some((c) => c.requestType === 'Mandatory Course Removal'));
  assert.ok(clauses.some((c) => c.status === 'Pending'));
  const dateClause = clauses.find((c) => c.createdAt);
  assert.equal(dateClause.createdAt.$gte.toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(dateClause.createdAt.$lt.toISOString(), '2026-12-01T00:00:00.000Z');

  const advisorFilterClause = clauses.find(
    (c) => c.requestedBy === ADVISOR_1
  );
  assert.ok(advisorFilterClause, 'Expected advisorId filter to identify the recorded submitter');

  const searchClause = clauses.find(
    (c) => Array.isArray(c.$or) && c.$or.some((part) => part.courseCode instanceof RegExp)
  );
  assert.ok(searchClause, 'Expected FR 66 search clause matching courseCode, student, and advisor');
  assert.ok(searchClause.$or.some((part) => part.requestedBy?.$in?.includes(ADVISOR_1)));
});

test('FR 66: Nour search does not match legacy requests through a currently assigned Advisor', async () => {
  let studentLookups = 0;
  let capturedQuery;
  const res = await withApi(coordinatorUser, '/advising-requests?q=Nour', {
    setup: () => {
      mock.method(Student, 'find', (filter) => {
        studentLookups += 1;
        // Searching a student's identity is allowed; inferring a submitter from
        // the current advisor would incorrectly include Mira's legacy request.
        assert.ok(Array.isArray(filter.$or));
        assert.ok(filter.$or.some(part => part.fullName?.test('Nour Ashraf')));
        return query([{ _id: STUDENT_2 }]);
      });
      mock.method(User, 'find', () => query([{ _id: ADVISOR_1 }]));
      mock.method(AdvisingRequest, 'find', (filter) => { capturedQuery = filter; return query([]); });
    },
  });
  assert.equal(res.status, 200);
  assert.equal(studentLookups, 1);
  const search = capturedQuery.$and.find(part => part.$or).$or;
  assert.equal(search.length, 3);
  assert.ok(search.some(part => part.student?.$in?.includes(STUDENT_2)));
  assert.ok(search.some(part => part.requestedBy?.$in?.includes(ADVISOR_1)));
  assert.ok(!search.some(part => part.requestedBy === null));
});

test('FR 67: Submitting Advisor filter does not infer authorship from student assignments', async () => {
  let capturedQuery;
  const res = await withApi(coordinatorUser, `/advising-requests?advisorId=${ADVISOR_1}`, {
    setup: () => {
      mock.method(Student, 'find', () => { throw new Error('Student assignments must not determine request authorship'); });
      mock.method(AdvisingRequest, 'find', (filter) => { capturedQuery = filter; return query([]); });
    },
  });
  assert.equal(res.status, 200);
  assert.ok(capturedQuery.$and.some(part => part.requestedBy === ADVISOR_1));
});

test('FR 67: Validates bad status and inverted submission date range', async () => {
  const badStatus = await withApi(coordinatorUser, '/advising-requests?status=Archived');
  assert.equal(badStatus.status, 400);
  assert.equal(badStatus.body.error.code, 'INVALID_STATUS');

  const badDates = await withApi(
    coordinatorUser,
    '/advising-requests?submittedFrom=2026-11-20&submittedTo=2026-11-10'
  );
  assert.equal(badDates.status, 400);
  assert.equal(badDates.body.error.code, 'INVALID_DATE_RANGE');
});

test('FR 65: Advisor sees only own/assigned requests read-only', async () => {
  let capturedFindQuery = null;

  const res = await withApi(advisor1User, '/advising-requests', {
    setup: () => {
      mock.method(Student, 'find', () => query([{ _id: STUDENT_1 }]));
      mock.method(AdvisingRequest, 'find', (mongoQuery) => {
        capturedFindQuery = mongoQuery;
        return query([]);
      });
    },
  });

  assert.equal(res.status, 200);
  const scopeClause = capturedFindQuery.$and.find(
    (c) => Array.isArray(c.$or) && c.$or.some((p) => String(p.requestedBy) === String(ADVISOR_1))
  );
  assert.ok(scopeClause);
});

// ---------------------------------------------------------------- FR 68: View Selected Request Details

test('FR 68: Coordinator opens request details and sees unprocessed draft impact', async () => {
  const res = await withApi(coordinatorUser, `/advising-requests/${REQUEST_1}`, {
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () =>
        query({
          _id: REQUEST_1,
          requestType: 'Mandatory Course Removal',
          courseCode: 'CSEN 301',
          courseName: 'Data Structures',
          reasonCategory: 'Deferral (Completed > 157 Credit Hours)',
          reason: 'Completed 160 hours and deferring retake.',
          status: 'Pending',
          student: student1Doc,
          requestedBy: advisor1User,
        })
      );
      mock.method(StudentSchedule, 'find', () =>
        query([
          {
            _id: SCHEDULE_DRAFT,
            status: 'Draft',
            academicTerm: { _id: TERM, name: 'Winter 2027' },
            courses: [{ courseCode: 'CSEN301' }, { courseCode: 'CSEN 401' }],
          },
        ])
      );
    },
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.courseCode, 'CSEN 301');
  assert.equal(res.body.data.unprocessedDrafts.length, 1);
  assert.equal(res.body.data.unprocessedDrafts[0].termName, 'Winter 2027');
  assert.equal(res.body.data.unprocessedDrafts[0].status, 'Draft');
});

test('FR 68: Advisor cannot open details for another advisor request', async () => {
  const res = await withApi(advisor1User, `/advising-requests/${REQUEST_1}`, {
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () =>
        query({
          _id: REQUEST_1,
          requestType: 'Mandatory Course Removal',
          courseCode: 'CSEN 301',
          status: 'Pending',
          student: student2Doc,
          requestedBy: advisor2User,
        })
      );
    },
  });

  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'FORBIDDEN');
});

// ---------------------------------------------------------------- FR 69: Coordinator Approve / Reject

test('FR 69: Advisor cannot approve or reject mandatory-course removal requests (Coordinator-only)', async () => {
  const res = await withApi(advisor1User, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: { decision: 'Approved', responseNote: 'Advisor should not decide own request.' },
  });

  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'FORBIDDEN');
});

test('FR 69: Coordinator must provide a non-empty responseNote for both approval and rejection', async () => {
  const res = await withApi(coordinatorUser, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: { decision: 'Rejected', responseNote: '   ' },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'NOTE_REQUIRED');
});

test('FR 69: Rejecting leaves mandatory CourseRecord and unprocessed drafts untouched', async () => {
  let courseUpdateCalled = false;
  let scheduleFindCalled = false;

  const requestDoc = {
    _id: REQUEST_1,
    student: STUDENT_1,
    requestedBy: ADVISOR_1,
    requestType: 'Mandatory Course Removal',
    courseCode: 'CSEN 301',
    status: 'Pending',
    async save() {
      return this;
    },
  };

  const res = await withApi(coordinatorUser, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: { decision: 'Rejected', responseNote: 'Student has 3 failed courses so no 2nd makeup.' },
    setup: () => {
      mock.method(CourseRecord, 'updateMany', async () => {
        courseUpdateCalled = true;
        return { modifiedCount: 0 };
      });
      mock.method(StudentSchedule, 'find', () => {
        scheduleFindCalled = true;
        return query([]);
      });
      let findByIdCount = 0;
      mock.method(AdvisingRequest, 'findById', () => {
        findByIdCount += 1;
        if (findByIdCount === 1) return query(requestDoc);
        return query({
          ...requestDoc,
          student: student1Doc,
          requestedBy: advisor1User,
          respondedBy: coordinatorUser,
        });
      });
      mock.method(AdvisingRequest, 'findOne', () => query(null));
    },
  });

  assert.equal(res.status, 200);
  assert.equal(workflowRevisionWrites, 1);
  assert.equal(res.body.data.status, 'Rejected');
  assert.equal(res.body.removedFromDraftCount, 0);
  assert.equal(courseUpdateCalled, false);
  assert.equal(scheduleFindCalled, false);
});

test('FR 69: Approving marks CourseRecord.removalApproved, removes course from unprocessed drafts, and releases seats', async () => {
  let courseUpdateArgs = null;
  let scheduleFilter = null;
  let offeringSaved = false;

  const requestDoc = {
    _id: REQUEST_1,
    student: STUDENT_1,
    requestedBy: ADVISOR_1,
    requestType: 'Mandatory Course Removal',
    courseCode: 'CSEN 301',
    status: 'Pending',
    async save() {
      return this;
    },
  };

  const offeringDoc = {
    _id: OFFERING_1,
    enrolledCount: 5,
    scheduleSlots: [
      { _id: SLOT_1, day: 'Sunday', slotNumber: 1, slotType: 'Lecture', capacity: 30, enrolledCount: 5 },
    ],
    async save() {
      offeringSaved = true;
      return this;
    },
  };

  const draftScheduleDoc = {
    _id: SCHEDULE_DRAFT,
    student: STUDENT_1,
    academicTerm: TERM,
    status: 'Draft',
    complete: false,
    courses: [
      {
        courseCode: 'CSEN 301',
        courseName: 'Data Structures',
        creditHours: 4,
        mandatory: true,
        offeringId: OFFERING_1,
        slots: [{ slotId: SLOT_1 }],
      },
      {
        courseCode: 'CSEN 401',
        courseName: 'Computer Architecture',
        creditHours: 4,
        mandatory: false,
        offeringId: null,
        slots: [],
      },
    ],
    async save() {
      return this;
    },
  };

  const res = await withApi(coordinatorUser, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST',
    body: {
      decision: 'Approved',
      responseNote: 'Approved for deferral after verifying 160 completed credit hours.',
    },
    setup: () => {
      let findByIdCount = 0;
      mock.method(AdvisingRequest, 'findById', () => {
        findByIdCount += 1;
        if (findByIdCount === 1) return query(requestDoc);
        return query({
          ...requestDoc,
          student: student1Doc,
          requestedBy: advisor1User,
          respondedBy: coordinatorUser,
        });
      });
      mock.method(CourseRecord, 'find', () => query([{ courseCode: 'CSEN 301', status: 'failed', creditHours: 4, academicYear: '2025-2026', term: 'Winter' }]));
      mock.method(CourseRecord, 'updateMany', async (filter, update) => {
        courseUpdateArgs = { filter, update };
        return { modifiedCount: 1 };
      });
      mock.method(StudentSchedule, 'find', (filter) => {
        scheduleFilter = filter;
        return query([draftScheduleDoc]);
      });
      mock.method(CourseOffering, 'findById', () => query(offeringDoc));
      mock.method(AdvisingRequest, 'findOne', () => query(null));
    },
  });

  assert.equal(res.status, 200);
  assert.equal(workflowRevisionWrites, 1);
  assert.equal(res.body.data.status, 'Approved');
  assert.equal(res.body.removedFromDraftCount, 1);

  assert.deepEqual(courseUpdateArgs.update, { $set: { removalApproved: true } });
  assert.deepEqual(scheduleFilter.status, { $in: ['Draft', 'Ready for Student Review'] });
  assert.deepEqual(
    draftScheduleDoc.courses.map((c) => c.courseCode),
    ['CSEN 401']
  );
  assert.equal(offeringSaved, true);
  assert.equal(offeringDoc.enrolledCount, 4);
  assert.equal(offeringDoc.scheduleSlots[0].enrolledCount, 4);
});

test('FR 69 helper: Removing course from Ready-for-Student-Review draft closes slot requests and reverts invalid draft', async () => {
  let slotCloseCalled = false;
  let scheduleSaved = false;

  const readySchedule = {
    _id: SCHEDULE_READY,
    student: STUDENT_1,
    academicTerm: TERM,
    status: 'Ready for Student Review',
    complete: true,
    validationIssues: [],
    courses: [
      { courseCode: 'CSEN301', offeringId: null, slots: [], extraHoursRequest: id(50) },
      { courseCode: 'CSEN401', offeringId: null, slots: [] },
    ],
    async save() {
      scheduleSaved = true;
      return this;
    },
  };

  mock.method(StudentSchedule, 'find', () => query([readySchedule]));
  mock.method(AdvisingSlotChangeRequest, 'updateMany', async () => {
    slotCloseCalled = true;
    return { modifiedCount: 1 };
  });

  const removed = await removeCourseFromUnprocessedDrafts({
    studentId: STUDENT_1,
    courseCode: 'CSEN 301',
    validateSchedule: async () => [
      { code: 'SLOT_REQUIRED', message: 'Missing slots for CSEN401', hint: 'Choose slots.' },
    ],
  });

  assert.equal(removed, 1);
  assert.equal(slotCloseCalled, true);
  assert.equal(scheduleSaved, true);
  assert.equal(readySchedule.status, 'Draft');
  assert.equal(readySchedule.complete, false);
  assert.deepEqual(readySchedule.validationIssues, ['Missing slots for CSEN401 Choose slots.']);
  assert.deepEqual(
    readySchedule.courses.map((c) => c.courseCode),
    ['CSEN401']
  );
});

test('request form context is Advisor-only and limited to assigned students', async () => {
  assert.equal((await withApi(coordinatorUser, '/advising-requests/student/64-12345/context')).status, 403);
  assert.equal((await withApi(student1Doc, '/advising-requests/student/64-12345/context')).status, 403);
  const denied = await withApi(advisor1User, '/advising-requests/student/64-99999/context', {
    setup: () => mock.method(Student, 'findOne', () => query(student2Doc)),
  });
  assert.equal(denied.status, 403);
  assert.match(denied.body.error.hint, /assigned/);
  const context = await withApi(advisor1User, '/advising-requests/student/64-12345/context', {
    setup: () => {
      mock.method(Student, 'findOne', () => query(student1Doc));
      mock.method(CourseRecord, 'find', () => query([
        { courseCode: 'CSEN 301', courseName: 'Data Structures', status: 'failed', academicYear: '2025-2026', term: 'Winter' },
        { courseCode: 'MATH301', status: 'failed', removalApproved: true },
        { courseCode: 'CSEN 101', status: 'passed', creditHours: 157 },
        { courseCode: 'csen101', status: 'passed', creditHours: 157 },
      ]));
      mock.method(AdvisingRequest, 'find', () => query([{ courseCode: 'csen301' }]));
    },
  });
  assert.equal(context.status, 200);
  assert.equal(context.body.data.student.studentId, '64-12345');
  assert.equal(context.body.data.student.email, undefined);
  assert.equal(context.body.data.candidates.length, 1);
  assert.equal(context.body.data.candidates[0].pending, true);
  assert.equal(context.body.data.evidence.completedHours, 157);
  assert.equal(context.body.data.evidence.failedCourseCount, 2);
  assert.equal(context.body.data.candidates[0].reasons.find(item => item.category.includes('> 157')).issue.code, 'DEFERRAL_HOURS_INELIGIBLE');
});

test('submission rejects 157-hour deferral before any writes; 158 hours stores server evidence', async () => {
  for (const hours of [157, 158]) {
    mock.restoreAll();
    let created = null, eventPayload = null, noticePayload = null;
    const result = await withApi(advisor1User, '/advising-requests', {
      method: 'POST',
      body: { studentId: STUDENT_1, academicTermId: TERM, courseCode: 'CSEN301', reasonCategory: 'Deferral (Completed > 157 Credit Hours)', reason: 'Academic deferral.', removalEvidence: { completedHours: 999 } },
      setup: () => {
        mock.method(Student, 'findById', () => query(student1Doc));
        mock.method(User, 'find', () => query([{ _id: COORDINATOR }]));
        mock.method(ActivityEvent, 'findOne', () => query(null));
        mock.method(ActivityEvent, 'create', async ([event], options) => {
          assert.ok(options.session); eventPayload = event; return [{ _id: id(12), ...event }];
        });
        mock.method(ActivityEvent, 'updateOne', async (_filter, _update, options) => {
          assert.ok(options.session); return { matchedCount: 1 };
        });
        mock.method(Notification, 'findOneAndUpdate', async (_filter, update, options) => {
          assert.ok(options.session); noticePayload = update.$setOnInsert; return noticePayload;
        });
        mock.method(AcademicTerm, 'findById', () => query(termDoc));
        mock.method(CourseRecord, 'find', () => query([
          { courseCode: 'CSEN301', status: 'failed', creditHours: 4, term: 'Winter', academicYear: '2025-2026' },
          { courseCode: 'PASSED', status: 'passed', creditHours: hours },
        ]));
        mock.method(AdvisingRequest, 'findOne', () => query(null));
        mock.method(AdvisingRequest, 'create', async docs => { created = docs[0]; return [{ _id: REQUEST_1, ...created }]; });
        mock.method(AdvisingRequest, 'findById', () => query({ _id: REQUEST_1, ...created }));
        mock.method(Student, 'findByIdAndUpdate', async () => student1Doc);
      },
    });
    assert.equal(result.status, hours === 157 ? 422 : 201);
    if (hours === 157) { assert.equal(created, null); assert.equal(result.body.error.code, 'DEFERRAL_HOURS_INELIGIBLE'); }
    else {
      assert.equal(created.removalEvidence.completedHours, 158);
      assert.equal(created.removalEvidence.failedCourseCount, 1);
      assert.equal(eventPayload.action, 'MANDATORY_COURSE_REMOVAL_SUBMITTED');
      assert.equal(noticePayload.type, 'MANDATORY_COURSE_REMOVAL_SUBMITTED');
      assert.equal(String(noticePayload.relatedEntityId), String(REQUEST_1));
      assert.ok(noticePayload.sourceEventId);
    }
  }
});

test('Coordinator approval revalidates a changed course before mutating request or academic records', async () => {
  const requestDoc = { _id: REQUEST_1, student: STUDENT_1, courseCode: 'CSEN301', requestType: 'Mandatory Course Removal', status: 'Pending' };
  const result = await withApi(coordinatorUser, `/advising-requests/${REQUEST_1}/decision`, {
    method: 'POST', body: { decision: 'Approved', responseNote: 'Reviewed.' },
    setup: () => {
      mock.method(AdvisingRequest, 'findById', () => query(requestDoc));
      mock.method(CourseRecord, 'find', () => query([{ courseCode: 'CSEN301', status: 'passed' }]));
      mock.method(CourseRecord, 'updateMany', () => { throw new Error('Must not modify a passed course'); });
      mock.method(StudentSchedule, 'find', () => { throw new Error('Must not modify schedules'); });
    },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'MANDATORY_COURSE_CHANGED');
  assert.equal(requestDoc.status, 'Pending');
});
