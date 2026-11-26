import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import express from 'express';
import { once } from 'node:events';
import Student from '../models/Student.js';
import User from '../models/User.js';
import CourseOffering from '../models/CourseOffering.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { getStaffDashboard } from '../controllers/dashboardController.js';
import routes from '../routes/dashboardRoutes.js';

afterEach(() => mock.restoreAll());
const id = '64b000000000000000000001';
const read = async role => {
  let status = 200, payload;
  await getStaffDashboard({ user: { id, role } }, { status(value) { status = value; return this; }, json(value) { payload = value; } });
  return { status, payload };
};
const preview = [{ _id: 'student1', fullName: 'Student One', studentId: '99-10001', type: 'Advising', accountStatus: 'ACTIVE' }];
function stubPreview(check = () => {}) {
  mock.method(Student, 'find', scope => {
    check(scope);
    return { select: () => ({ sort: () => ({ limit: limit => { assert.equal(limit, 5); return { lean: async () => preview }; } }), lean: async () => preview }) };
  });
}
test('administrator overview contains real totals and only five projected student records', async () => {
  stubPreview(scope => assert.deepEqual(scope, {}));
  mock.method(Student, 'countDocuments', async filter => filter.accountStatus ? 85 : 100);
  mock.method(User, 'countDocuments', async () => 6);
  mock.method(CourseOffering, 'countDocuments', async filter => { assert.deepEqual(filter, { status: 'Draft' }); return 3; });
  const result = await read('ADMINISTRATOR');
  assert.equal(result.status, 200);
  assert.deepEqual(result.payload.data.counts, { students: 100, activeStudents: 85, staff: 6, draftOfferings: 3 });
  assert.equal(result.payload.data.students[0].id, 'student1');
});
test('coordinator overview separates normal, advising and unassigned active students', async () => {
  stubPreview();
  mock.method(Student, 'countDocuments', async filter => filter.advisor === null ? 4 : filter.type === 'Normal' ? 80 : 20);
  mock.method(User, 'countDocuments', async filter => { assert.equal(filter.role, 'ADVISOR'); assert.equal(filter.accountStatus, 'ACTIVE'); return 5; });
  assert.deepEqual((await read('COORDINATOR')).payload.data.counts, { normalStudents: 80, advisingStudents: 20, unassignedAdvising: 4, activeAdvisors: 5 });
});
test('advisor students and pending requests are scoped to their assigned students', async () => {
  stubPreview(scope => assert.deepEqual(scope, { type: 'Advising', advisor: id }));
  for (const Model of [AdvisingSlotChangeRequest, AdvisingRequest]) mock.method(Model, 'countDocuments', async filter => {
    assert.deepEqual(filter, { status: 'Pending', student: { $in: ['student1'] } }); return 2;
  });
  const result = await read('ADVISOR');
  assert.equal(result.payload.data.scope, 'assigned');
  assert.deepEqual(result.payload.data.counts, { assignedStudents: 1, activeAssigned: 1, pendingSlots: 2, pendingExceptions: 2 });
});
test('overview refuses nonstaff callers and hides unexpected database details', async () => {
  assert.equal((await read('NORMAL_STUDENT')).status, 403);
  stubPreview();
  mock.method(Student, 'countDocuments', async () => { throw Error('private database details'); });
  mock.method(User, 'countDocuments', async () => 0);
  mock.method(CourseOffering, 'countDocuments', async () => 0);
  const result = await read('ADMINISTRATOR');
  assert.equal(result.status, 500);
  assert.ok(!JSON.stringify(result.payload).includes('private database'));
});
test('HTTP staff overview requires authentication and rejects student roles', async () => {
  const previous = process.env.JWT_SECRET;
  const previousLifetime = process.env.JWT_EXPIRES_IN;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(Student, 'findById', () => ({ select: async () => ({ _id: id, role: 'NORMAL_STUDENT', fullName: 'Test', email: 'test@student.guc.edu.eg', accountStatus: 'ACTIVE', authVersion: 0 }) }));
  const app = express(); app.use('/api/dashboard', routes);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/dashboard/staff`;
    assert.equal((await fetch(url)).status, 401);
    const token = jwt.sign({ id, role: 'NORMAL_STUDENT' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous;
    if (previousLifetime === undefined) delete process.env.JWT_EXPIRES_IN; else process.env.JWT_EXPIRES_IN = previousLifetime;
  }
});
