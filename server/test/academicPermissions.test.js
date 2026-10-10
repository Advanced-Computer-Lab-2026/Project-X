import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { RevokedToken } from '../models/RevokedToken.js';
import Course from '../models/Course.js';
import termRoutes from '../routes/academicTermRoutes.js';
import courseRoutes from '../routes/courseRoutes.js';

test('academic writes require an Administrator and reads require authentication', async () => {
  const originals = [User.findById, Student.findById, RevokedToken.exists, Course.find];
  const previousSecret = process.env.JWT_SECRET, previousExpiry = process.env.JWT_EXPIRES_IN;
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  const app = express(); app.use(express.json()); app.use('/terms', termRoutes); app.use('/courses', courseRoutes);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const path of ['/terms', '/courses']) assert.equal((await fetch(base + path)).status, 401);
    RevokedToken.exists = async () => null;
    Course.find = () => ({ select: async () => [] });
    for (const role of ['COORDINATOR', 'ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT', 'ADMINISTRATOR']) {
      const id = '64b000000000000000000001';
      const Model = role.endsWith('STUDENT') ? Student : User;
      Model.findById = () => ({ select: async () => ({ _id: id, role, accountStatus: 'ACTIVE', authVersion: 0, fullName: 'Test', email: role.endsWith('STUDENT') ? 'test@student.guc.edu.eg' : 'test@guc.edu.eg' }) });
      const token = jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const writes = [['POST', '/terms'], ['PATCH', '/terms/invalid'], ['POST', '/courses'], ['PATCH', '/courses/invalid'], ['DELETE', '/courses/invalid'], ['POST', '/courses/import']];
      for (const [method, path] of writes) {
        const res = await fetch(base + path, { method, headers, body: '{}' });
        assert.equal(res.status, role === 'ADMINISTRATOR' ? 400 : 403, `${role}: ${method} ${path}`);
      }
    }
  } finally {
    [User.findById, Student.findById, RevokedToken.exists, Course.find] = originals;
    if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret;
    if (previousExpiry === undefined) delete process.env.JWT_EXPIRES_IN; else process.env.JWT_EXPIRES_IN = previousExpiry;
    server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  }
});
