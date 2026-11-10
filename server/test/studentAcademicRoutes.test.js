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
  mock.method(CourseRecord, 'find', () => query([{ courseCode: 'CSEN102', courseName: 'Computer Science', creditHours: 6, academicYear: '2025-2026', term: 'Winter', status: 'passed' }]));
  const catalogue = mock.method(Course, 'find', () => query([
    { code: 'CSEN 102', name: 'Introduction to Computer Science', major: null, curriculumOnly: true, curriculumPlacements: [{ scope: 'Common' }] },
    { code: 'CSEN 202', name: 'Introduction to Computer Programming', major: null, curriculumOnly: true, curriculumPlacements: [{ scope: 'Common' }], creditHours: null, prerequisites: ['CSEN 102'] },
    { code: 'DE 101', name: 'German 1', major: null, curriculumOnly: true, curriculumPlacements: [] },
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
    assert.equal(catalogue.mock.calls.length, 1);
    assert.deepEqual(data.student.courseRecord.remaining.map(course => course.courseCode), ['CSEN 202', 'DE 101']);
    assert.equal(data.student.courseRecord.remaining[0].courseName, 'Introduction to Computer Programming');
    assert.equal(data.student.courseRecord.remaining[0].creditHours, null);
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
