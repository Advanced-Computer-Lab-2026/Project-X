import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/advisingStudentRoutes.js';
import Student from '../models/Student.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { RevokedToken } from '../models/RevokedToken.js';
const ID = '000000000000000000000001', TERM = '000000000000000000000002';
const query = value => { const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) }; return q; };
afterEach(() => mock.restoreAll());
for (const role of ['NORMAL_STUDENT', 'ADVISING_STUDENT']) test(`${role} has private academic history, transcript and preferences access`, async () => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  const student = { _id: ID, role, email: 'test@student.guc.edu.eg', fullName: 'Student', major: 'CS', faculty: 'MET', active: true, accountStatus: 'ACTIVE', type: role === 'NORMAL_STUDENT' ? 'Normal' : 'Advising' };
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(Student, 'findById', () => query(student));
  const find = mock.method(Student, 'findOne', () => query(student));
  const update = mock.method(Student, 'findByIdAndUpdate', () => query(student));
  mock.method(AdvisingRequest, 'find', () => query([{ courseCode: 'DMET502', reasonCategory: 'Deferral (Completed > 157 Credit Hours)', responseNote: 'Verified academic deferral.', respondedAt: '2026-11-27' }]));
  mock.method(CourseRecord, 'find', () => query([{ courseCode: 'CSEN102', courseName: 'Computer Science', creditHours: 6, academicYear: '2025-2026', term: 'Winter', status: 'passed' }]));
  mock.method(Course, 'find', () => query([
    { code: 'CSEN 102', name: 'Computer Science', creditHours: null, contactHours: { total: 6 } },
    { code: 'DMET 502', name: 'Computer Graphics', creditHours: null, contactHours: { total: 6 } },
    { code: 'MATH 203', name: 'Mathematics I', creditHours: 4, contactHours: { total: 8 } },
  ]));
  mock.method(CourseOffering, 'find', () => query([]));
  mock.method(AcademicTerm, 'findOne', () => query(null));
  mock.method(AcademicTerm, 'exists', async () => ({ _id: TERM }));
  const schedule = mock.method(StudentSchedule, 'findOne', () => query({ complete: true, status: 'Processed', courses: [{ courseCode: 'CSEN701', courseName: 'Embedded Systems', creditHours: 5, slots: [{ type: 'Lecture' }] }] }));
  const app = express(); app.use(express.json()); app.use('/api/advising-students', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const token = jwt.sign({ id: ID, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const send = (path, method = 'GET', body) => fetch(`http://127.0.0.1:${server.address().port}/api/advising-students${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    const history = await send(`/me?termId=${TERM}&studentId=99-99999&id=000000000000000000000099`); assert.equal(history.status, 200);
    const data = await history.json(); assert.equal(data.student.totalRegisteredCreditHours, 5);
    assert.deepEqual(data.student.courseRecord.remaining.map(({ courseCode, creditHours }) => [courseCode, creditHours]), [
      ['DMET 502', 6], ['MATH 203', 4],
    ]);
    assert.equal(data.student.courseRecord.remaining[0].mandatoryRemoval.responseNote, 'Verified academic deferral.');
    assert.equal(find.mock.calls[0].arguments[0]._id, ID); assert.equal(find.mock.calls[0].arguments[0].type, student.type);
    assert.equal(schedule.mock.calls[0].arguments[0].academicTerm, TERM);
    const transcript = await send('/me/transcript'); assert.equal(transcript.status, 200); assert.equal((await transcript.json()).records.length, 1);
    assert.equal((await send('/me/preferences', 'PUT', { preferences: [], studentId: '99-99999', _id: '000000000000000000000099' })).status, 200);
    assert.equal(update.mock.calls[0].arguments[0], ID);
    assert.equal((await send('/000000000000000000000099')).status, 403);
    assert.equal((await send('/000000000000000000000099/transcript')).status, 403);
    assert.equal((await send('/000000000000000000000099/mandatory-candidates')).status, 403);
    assert.equal((await send('/000000000000000000000099/preferences', 'PUT', { preferences: [] })).status, 403);
    assert.equal((await send('/')).status, 403);
    assert.equal((await send('/filters')).status, 403);
    assert.equal((await send('/me?termId=invalid')).status, 400);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
