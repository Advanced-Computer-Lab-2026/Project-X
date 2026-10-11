import assert from 'node:assert/strict';
import { test, beforeEach, afterEach, mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/courseOfferingRoutes.js';
import CourseOffering from '../models/CourseOffering.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { User } from '../models/User.js';
import { errorHandler } from '../middleware/errorHandler.js';

const id = n => n.toString(16).padStart(24, '0');
const query = value => {
  const q = { populate: () => q, sort: () => q, select: () => q, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return q;
};

beforeEach(() => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  mock.method(RevokedToken, 'exists', async () => null);
});
afterEach(() => mock.restoreAll());

async function withHttp(work) {
  const app = express();
  app.use(express.json());
  app.use('/api/offerings', router);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await work(async (role) => fetch(`http://127.0.0.1:${server.address().port}/api/offerings`, {
      headers: role ? { Authorization: `Bearer ${jwt.sign({ id: id(1), role }, process.env.JWT_SECRET, { expiresIn: '1h' })}` } : {},
    }));
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

test('course offering routes are restricted to Administrators', async () => {
  let currentRole = 'ADMINISTRATOR';
  mock.method(User, 'findById', () => query({
    _id: id(1), fullName: 'Staff Member', role: currentRole,
    email: currentRole === 'ADMINISTRATOR' ? 'admin@guc.edu.eg' : 'coordinator@guc.edu.eg',
    accountStatus: 'ACTIVE',
  }));
  mock.method(CourseOffering, 'find', () => query([]));

  await withHttp(async send => {
    assert.equal((await send()).status, 401);
    currentRole = 'COORDINATOR';
    assert.equal((await send('COORDINATOR')).status, 403);
    currentRole = 'ADMINISTRATOR';
    assert.equal((await send('ADMINISTRATOR')).status, 200);
  });
});
