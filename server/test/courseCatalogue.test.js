import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Course from '../models/Course.js';
import { User } from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import courseRoutes from '../routes/courseRoutes.js';
import {
  normalizeCourseCode,
  normalizeCourseCodes,
} from '../../shared/courseCode.js';

const adminId = '64b000000000000000000001';
const originals = {
  courseFind: Course.find,
  courseBulkWrite: Course.bulkWrite,
  userFindById: User.findById,
  revokedExists: RevokedToken.exists,
  startSession: mongoose.startSession,
};

before(() => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
});

afterEach(() => {
  Course.find = originals.courseFind;
  Course.bulkWrite = originals.courseBulkWrite;
  User.findById = originals.userFindById;
  RevokedToken.exists = originals.revokedExists;
  mongoose.startSession = originals.startSession;
});

const course = (overrides = {}) => ({
  code: 'CSEN 301', name: 'Course', creditHours: 4, type: 'core',
  major: 'CSEN', recommendedSemester: 3, offeringSeason: 'fall', prerequisites: [],
  ...overrides,
});

test('course-code normalization uses the catalogue contract for codes and prerequisites', () => {
  assert.equal(normalizeCourseCode('CSEN301'), 'CSEN 301');
  assert.equal(normalizeCourseCode('csen 301'), 'CSEN 301');
  assert.equal(normalizeCourseCode('CSEN   301'), 'CSEN 301');
  assert.equal(normalizeCourseCode('DMET502'), 'DMET 502');
  assert.equal(normalizeCourseCode('de101'), 'DE 101');
  assert.deepEqual(normalizeCourseCodes(['csen301', 'CSEN 301', 'DE101']), ['CSEN 301', 'DE 101']);
});

test('Course schema normalizes codes and accepts only the confirmed majors and seasons', async () => {
  for (const major of ['CSEN/DMET', 'CSEN', 'DMET']) {
    const document = new Course(course({ code: 'csen301', major }));
    await document.validate();
    assert.equal(document.code, 'CSEN 301');
  }
  for (const season of ['fall', 'spring']) await new Course(course({ offeringSeason: season })).validate();
  for (const invalid of [course({ major: 'MET' }), course({ major: 'Anything' }), course({ offeringSeason: 'Winter' }), course({ offeringSeason: 'summer' }), course({ code: 'CSEN/DMET xxxx' })]) {
    await assert.rejects(new Course(invalid).validate());
  }
});

function installAdmin() {
  RevokedToken.exists = async () => null;
  User.findById = () => ({ select: async () => ({
    _id: adminId, fullName: 'Admin', email: 'admin@guc.edu.eg', role: 'ADMINISTRATOR', accountStatus: 'ACTIVE', authVersion: 0,
  }) });
}

function installCatalogue(store) {
  Course.find = (filter) => {
    const rows = filter.$or ? store.filter((item) => filter.$or.some(({ code }) => code.test(item.code))) : store;
    const query = {
      select: async () => rows,
      sort: async () => rows,
      session() { return this; },
    };
    return query;
  };
  Course.bulkWrite = async (operations) => {
    for (const operation of operations) {
      if (operation.insertOne) store.push({ ...operation.insertOne.document, _id: new mongoose.Types.ObjectId() });
      else {
        const item = store.find((record) => String(record._id) === String(operation.updateOne.filter._id));
        Object.assign(item, operation.updateOne.update.$set);
      }
    }
  };
  mongoose.startSession = async () => ({
    withTransaction: async (work) => work(),
    endSession: async () => {},
  });
}

async function withServer(run) {
  const app = express();
  app.use(express.json());
  app.use('/courses', courseRoutes);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try { await run(`http://127.0.0.1:${server.address().port}/courses`); }
  finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

const headers = () => ({
  Authorization: `Bearer ${jwt.sign({ id: adminId, role: 'ADMINISTRATOR' }, process.env.JWT_SECRET, { expiresIn: '1h' })}`,
  'Content-Type': 'application/json',
});

test('FR-128 updates a legacy compact code and resolves normalized same-batch prerequisites', async () => {
  installAdmin();
  const store = [{ _id: new mongoose.Types.ObjectId('64b000000000000000000011'), ...course({ code: 'CSEN301' }) }];
  installCatalogue(store);
  await withServer(async (base) => {
    const legacy = await fetch(`${base}/import`, { method: 'POST', headers: headers(), body: JSON.stringify({ courses: [course({ code: 'CSEN 301' })] }) });
    assert.equal(legacy.status, 200);
    assert.equal((await legacy.json()).updated, 1);
    assert.equal(store[0].code, 'CSEN 301');

    const sameBatch = await fetch(`${base}/import`, { method: 'POST', headers: headers(), body: JSON.stringify({ courses: [
      course({ code: 'DE101', major: 'CSEN/DMET', recommendedSemester: 1, offeringSeason: 'fall' }),
      course({ code: 'DE102', major: 'CSEN/DMET', recommendedSemester: 2, offeringSeason: 'spring', prerequisites: ['de101'] }),
    ] }) });
    const body = await sameBatch.json();
    assert.equal(sameBatch.status, 200);
    assert.equal(body.created, 2);
    assert.deepEqual(store.find((item) => item.code === 'DE 102').prerequisites, ['DE 101']);
  });
});

test('FR-128 rejects duplicate normalized codes and invalid rows before any write', async () => {
  installAdmin();
  const store = [];
  installCatalogue(store);
  await withServer(async (base) => {
    const duplicate = await fetch(`${base}/import`, { method: 'POST', headers: headers(), body: JSON.stringify({ courses: [course({ code: 'CSEN301' }), course({ code: 'CSEN 301' })] }) });
    assert.equal(duplicate.status, 400);
    assert.equal(store.length, 0);

    const invalid = await fetch(`${base}/import`, { method: 'POST', headers: headers(), body: JSON.stringify({ courses: [course(), course({ code: 'DMET 502', major: 'MET' })] }) });
    assert.equal(invalid.status, 400);
    assert.equal(store.length, 0);
  });
});
