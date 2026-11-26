import assert from 'node:assert/strict';
import test from 'node:test';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { connectProbationRunner, verifyProbationWarningIndexes } from '../scripts/runProbationWarnings.js';

test('FR-118 runner connection disables implicit index and collection creation', async () => {
  let observed;
  await connectProbationRunner({ mongoUri: 'mongodb://offline.test/projectx', mongooseClient: {
    async connect(uri, options) { observed = { uri, options }; },
  } });
  assert.equal(observed.options.autoIndex, false);
  assert.equal(observed.options.autoCreate, false);
  assert.equal(observed.options.serverSelectionTimeoutMS, 10000);
});

test('FR-118 runner requires an explicit configured database URI', async () => {
  await assert.rejects(connectProbationRunner({ mongoUri: '', mongooseClient: { connect() { throw new Error('must not connect'); } } }),
    (error) => error.code === 'MONGO_URI_REQUIRED');
});

test('FR-118 runner checks all required indexes without creating them', async () => {
  const collections = [StudentSemesterStanding.collection, ProbationWarning.collection, ActivityEvent.collection];
  const originals = collections.map((collection) => collection.indexes);
  const createOriginals = [StudentSemesterStanding.createIndexes, ProbationWarning.createIndexes];
  let createCalls = 0;
  const standing = [
    { key: { student: 1, academicPeriodKey: 1 }, unique: true },
    { key: { student: 1, periodSequence: 1 } },
  ];
  const warning = [
    { key: { student: 1, episodeKey: 1 }, unique: true },
    { key: { student: 1, episodeId: 1 }, unique: true },
    { key: { status: 1, nextAttemptAt: 1, leaseUntil: 1 } },
  ];
  const activity = [{ key: { targetType: 1, targetId: 1, idempotencyKey: 1 }, unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } } }];
  collections[0].indexes = async () => standing;
  collections[1].indexes = async () => warning;
  collections[2].indexes = async () => activity;
  StudentSemesterStanding.createIndexes = async () => { createCalls += 1; };
  ProbationWarning.createIndexes = async () => { createCalls += 1; };
  try {
    await verifyProbationWarningIndexes();
    assert.equal(createCalls, 0);
  } finally {
    collections.forEach((collection, index) => { collection.indexes = originals[index]; });
    StudentSemesterStanding.createIndexes = createOriginals[0];
    ProbationWarning.createIndexes = createOriginals[1];
  }
});

test('FR-118 runner refuses to start when any required index is absent', async () => {
  const collections = [StudentSemesterStanding.collection, ProbationWarning.collection, ActivityEvent.collection];
  const originals = collections.map((collection) => collection.indexes);
  collections.forEach((collection) => { collection.indexes = async () => []; });
  try { await assert.rejects(verifyProbationWarningIndexes(), (error) => error.code === 'FR118_INDEXES_MISSING'); }
  finally { collections.forEach((collection, index) => { collection.indexes = originals[index]; }); }
});
