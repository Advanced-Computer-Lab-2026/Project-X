import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/advisingStudentRoutes.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import CourseRecord, { TERMS } from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import { RevokedToken } from '../models/RevokedToken.js';

const STAFF_ID = '000000000000000000000010', STUDENT_ID = '000000000000000000000001';
const query = value => { const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) }; return q; };
afterEach(() => mock.restoreAll());

const records = ['Winter', 'Spring', 'Summer', 'First-Makeup', 'Second-Makeup'].map((term, i) => ({
  _id: `00000000000000000000010${i}`, courseCode: `CSEN10${i}`, courseName: `Course ${i}`, creditHours: 6, academicYear: '2025-2026', term, status: 'passed', grade: 'A',
}));

async function withServer(role, run) {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  const isStaff = role !== 'ADVISING_STUDENT';
  const account = { _id: isStaff ? STAFF_ID : STUDENT_ID, role, email: isStaff ? 'staff@guc.edu.eg' : 'a@student.guc.edu.eg', fullName: 'Caller', accountStatus: 'ACTIVE' };
  const advisingStudent = { _id: STUDENT_ID, studentId: '64-12345', fullName: 'Target', email: 'target@student.guc.edu.eg', major: 'CS', faculty: 'MET', semester: 5, gpa: 1.7, type: 'Advising', advisor: { fullName: 'Adv One' } };
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', () => query(account));
  mock.method(Student, 'findById', () => query(account));
  const find = mock.method(Student, 'findOne', () => query(advisingStudent));
  mock.method(CourseRecord, 'find', () => query(records));
  mock.method(Course, 'find', () => query([
    { _id: '000000000000000000000050', code: 'CSEN900', name: 'Remaining', creditHours: 6, prerequisites: ['CSEN100'], offeringSeason: 'Winter' },
    { _id: '000000000000000000000051', code: 'DMET 502', name: 'Computer Graphics', creditHours: null, contactHours: { total: 6 } },
  ]));
  mock.method(CourseOffering, 'find', () => query([]));
  mock.method(AcademicTerm, 'findOne', () => query(null));
  // The latest history response includes approved mandatory-course removals.
  // This fixture has none, so keep that authoritative read offline and explicit.
  mock.method(AdvisingRequest, 'find', () => query([]));
  mock.method(StudentSchedule, 'findOne', () => query(null));
  const app = express(); app.use(express.json()); app.use('/api/advising-students', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const token = jwt.sign({ id: account._id, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const send = path => fetch(`http://127.0.0.1:${server.address().port}/api/advising-students${path}`, { headers: { Authorization: `Bearer ${token}` } });
  try { await run(send, find); } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}

test('transcript terms include first and second make-up (FR55)', () => {
  assert.deepEqual(TERMS, ['Winter', 'Spring', 'Summer', 'First-Makeup', 'Second-Makeup']);
});

test('Coordinator can open any advising student history and transcript (FR54-56)', () => withServer('COORDINATOR', async (send, find) => {
  const history = await send(`/${STUDENT_ID}`);
  assert.equal(history.status, 200);
  const { student } = await history.json();
  assert.equal(student.advisor.fullName, 'Adv One');
  assert.equal(student.major, 'CS');
  assert.equal(student.completedHours, 30);
  assert.equal(student.courseRecord.completed.length, 5);
  assert.deepEqual(student.courseRecord.remaining[0].prerequisites, ['CSEN100']);
  assert.equal(student.courseRecord.remaining[0].offeringSeason, 'Winter');
  assert.equal(student.courseRecord.remaining[0].creditHours, 6);
  assert.equal(student.courseRecord.remaining[1].creditHours, 6);
  assert.equal(find.mock.calls[0].arguments[0].type, 'Advising');

  const transcript = await send(`/${STUDENT_ID}/transcript`);
  assert.equal(transcript.status, 200);
  const body = await transcript.json();
  assert.deepEqual(body.years, ['2025-2026']);
  assert.deepEqual(body.records.map(r => r.term), TERMS);
  assert.equal((await send('/not-an-id/transcript')).status, 400);
}));

test('Advising student cannot reach another student\'s record through the staff routes', () => withServer('ADVISING_STUDENT', async send => {
  assert.equal((await send('/000000000000000000000099')).status, 403);
  assert.equal((await send('/000000000000000000000099/transcript')).status, 403);
  assert.equal((await send('/me/transcript')).status, 200);
}));
