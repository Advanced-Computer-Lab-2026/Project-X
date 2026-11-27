import assert from 'node:assert/strict';
import test from 'node:test';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { connectProbationRunner, runOneShot, verifyProbationWarningIndexes } from '../scripts/runProbationWarnings.js';

const validEnvironment = Object.freeze({
  MONGO_URI: 'mongodb://offline.test/projectx',
  SMTP_HOST: 'smtp.offline.test',
  SMTP_PORT: '587',
  SMTP_FROM: 'notices@guc.edu.eg',
  SMTP_SECURE: 'false',
  SMTP_REQUIRE_TLS: 'true',
  SMTP_USER: 'offline-user',
  SMTP_PASSWORD: 'offline-password-sentinel',
});

function runnerDependencies() {
  const calls = { connect: 0, disconnect: 0, indexes: 0, dispatch: 0 };
  return {
    calls,
    mongooseClient: {
      async connect() { calls.connect += 1; },
      async disconnect() { calls.disconnect += 1; },
    },
    async verifyIndexes() { calls.indexes += 1; },
    async dispatch() { calls.dispatch += 1; return { sent: 0, permanent: 0, unknown: 0, retryable: 0, expiredClaims: 0 }; },
  };
}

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

test('FR-118 runner preflight propagates valid environment and only then connects and dispatches', async () => {
  const deps = runnerDependencies();
  const result = await runOneShot({ env: validEnvironment, ...deps });

  assert.equal(result.exitCode, 0);
  assert.deepEqual(deps.calls, { connect: 1, disconnect: 1, indexes: 1, dispatch: 1 });
});

test('FR-118 runner rejects missing MongoDB configuration before database or email work', async () => {
  const deps = runnerDependencies();
  await assert.rejects(runOneShot({ env: {}, ...deps }), (error) => error.code === 'MONGO_URI_REQUIRED');
  assert.deepEqual(deps.calls, { connect: 0, disconnect: 0, indexes: 0, dispatch: 0 });
});

test('FR-118 runner rejects invalid SMTP configuration without connecting or exposing credentials', async () => {
  const deps = runnerDependencies();
  const env = { ...validEnvironment, SMTP_HOST: '', SMTP_PASSWORD: 'fr118-secret-sentinel' };
  await assert.rejects(runOneShot({ env, ...deps }), (error) => {
    assert.equal(error.code, 'SMTP_NOT_CONFIGURED');
    assert.equal(error.message.includes(env.SMTP_PASSWORD), false);
    return true;
  });
  assert.deepEqual(deps.calls, { connect: 0, disconnect: 0, indexes: 0, dispatch: 0 });
});
