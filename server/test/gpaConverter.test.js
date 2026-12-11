import test, { afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/gpaConverterRoutes.js';
import { convertGpa, gradingKey } from '../services/gpaConversion.js';
import { Student } from '../models/Student.js';
import { User } from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { errorHandler } from '../middleware/errorHandler.js';

afterEach(() => mock.restoreAll());

test('matches reference band edges, interpolation, cumulative classes and honors', () => {
  const cases = [
    [0.7, 4, 'A+', 'Excellent', 'Highest Honors'],
    [0.99, 4, 'A+', 'Excellent', 'Highest Honors'],
    [1, 4, 'A', 'Excellent', 'High Honors'],
    [1.29, 3.8, 'A', 'Excellent', 'High Honors'],
    [1.3, 3.8, 'A-', 'Excellent', 'Honors'],
    [1.54, 3.62, 'A-', 'Excellent', 'Honors'],
    [1.55, 3.61, 'A-', 'Very Good', 'Honors'],
    [1.69, 3.5, 'A-', 'Very Good', 'Honors'],
    [1.7, 3.5, 'B+', 'Very Good', 'No Honors'],
    [1.99, 3.3, 'B+', 'Very Good', 'No Honors'],
    [2, 3.3, 'B', 'Very Good', 'No Honors'],
    [2.29, 3.1, 'B', 'Very Good', 'No Honors'],
    [2.3, 3.1, 'B-', 'Very Good', 'No Honors'],
    [2.54, 2.98, 'B-', 'Very Good', 'No Honors'],
    [2.55, 2.97, 'B-', 'Good', 'No Honors'],
    [2.69, 2.9, 'B-', 'Good', 'No Honors'],
    [2.7, 2.9, 'C+', 'Good', 'No Honors'],
    [2.99, 2.7, 'C+', 'Good', 'No Honors'],
    [3, 2.7, 'C', 'Good', 'No Honors'],
    [3.29, 2.5, 'C', 'Good', 'No Honors'],
    [3.3, 2.5, 'C-', 'Good', 'No Honors'],
    [3.54, 2.38, 'C-', 'Good', 'No Honors'],
    [3.55, 2.37, 'C-', 'Satisfactory', 'No Honors'],
    [3.69, 2.3, 'C-', 'Satisfactory', 'No Honors'],
    [3.7, 2.3, 'D+', 'Satisfactory', 'No Honors'],
    [3.71, 2.29, 'D+', 'Below Passing', 'No Honors'],
    [3.99, 2.1, 'D+', 'Below Passing', 'No Honors'],
    [4, 2.1, 'D', 'Below Passing', 'No Honors'],
    [4.99, 2, 'D', 'Below Passing', 'No Honors'],
    [5, 2, 'F', 'Below Passing', 'No Honors'],
  ];
  for (const [gpa, usGpa, letter, performance, honors] of cases) {
    assert.deepEqual(convertGpa(gpa), { gpa, usGpa, letter, performance, honors }, `GPA ${gpa}`);
  }
  assert.equal(convertGpa(1.695).gpa, 1.7);
  for (let cents = 70; cents <= 500; cents++) {
    const result = convertGpa(cents / 100);
    assert.ok(Number.isFinite(result.usGpa) && result.usGpa >= 0 && result.usGpa <= 4);
  }
  assert.equal(gradingKey.grades.at(-1).usMin, 0);
  assert.equal(gradingKey.grades.at(-1).usMax, 2);
  assert.equal(gradingKey.grades[0].standard, 'Outstanding performance');
});

test('rejects empty, non-numeric, non-finite and out-of-range GPA values', () => {
  for (const value of [undefined, null, '', '1.7', true, [], {}, NaN, Infinity, -Infinity, 0, 0.69, 5.001]) {
    assert.throws(() => convertGpa(value), RangeError);
  }
});

test('conversion API enforces login, supports all five roles and returns actionable validation errors', async () => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  const id = '000000000000000000000001';
  let role = 'NORMAL_STUDENT';
  let active = true;
  const account = () => ({ _id: id, role, accountStatus: active ? 'ACTIVE' : 'INACTIVE', email: role.endsWith('_STUDENT') ? 'test@student.guc.edu.eg' : 'test@guc.edu.eg', fullName: 'Test' });
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(Student, 'findById', () => ({ select: async () => account() }));
  mock.method(User, 'findById', () => ({ select: async () => account() }));
  const app = express(); app.use(express.json()); app.use('/gpa', router); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (path, body, auth = true) => fetch(`http://127.0.0.1:${server.address().port}/gpa${path}`, {
    method: path === '/key' ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' })}` } : {}) },
    ...(path !== '/key' ? { body: JSON.stringify(body) } : {}),
  });
  try {
    assert.equal((await send('/key', undefined, false)).status, 401);
    assert.equal((await send('/convert', { gpa: 1.7 }, false)).status, 401);
    for (role of ['NORMAL_STUDENT', 'ADVISING_STUDENT', 'ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
      const key = await send('/key'); assert.equal(key.status, 200); assert.deepEqual((await key.json()).data, gradingKey);
      const response = await send('/convert', { gpa: 1.7, studentId: 'someone-else' });
      assert.equal(response.status, 200); assert.equal((await response.json()).data.usGpa, 3.5);
    }
    for (const body of [{}, { gpa: null }, { gpa: 'abc' }, { gpa: -1 }, { gpa: 5.01 }]) {
      const response = await send('/convert', body); assert.equal(response.status, 400);
      const error = (await response.json()).error; assert.equal(error.code, 'INVALID_GPA'); assert.ok(error.hint);
    }
    active = false;
    assert.equal((await send('/convert', { gpa: 1.7 })).status, 403);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
