import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { connectReminderRunner, runOneShot } from '../scripts/runAdvisorDeadlineReminders.js';

const validEnvironment = Object.freeze({
  MONGO_URI: 'mongodb://offline.test/projectx',
  SMTP_HOST: 'smtp.offline.test',
  SMTP_PORT: '587',
  SMTP_FROM: 'notices@guc.edu.eg',
  SMTP_SECURE: 'false',
  SMTP_REQUIRE_TLS: 'true',
  SMTP_USER: 'offline-user',
  SMTP_PASSWORD: 'offline-password-sentinel',
  FR121_REMINDER_LEAD_DAYS: '7',
  FR121_TIME_ZONE: 'Africa/Cairo',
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
    async dispatch() { calls.dispatch += 1; return { sent: 0, failed: 0, unknown: 0, expiredClaims: 0 }; },
  };
}

test('FR-121 runner connection disables automatic indexes and collection creation', async () => {
  let capturedOptions;
  let connectCalls = 0;
  await connectReminderRunner({
    mongoUri: 'test-uri-sentinel',
    mongooseClient: {
      async connect(_uri, options) {
        connectCalls += 1;
        capturedOptions = options;
      },
    },
  });

  assert.equal(connectCalls, 1);
  assert.deepEqual(capturedOptions, {
    serverSelectionTimeoutMS: 10000,
    autoIndex: false,
    autoCreate: false,
  });
});

test('FR-121 runner checks installed indexes and never provisions collections or indexes', () => {
  const runnerSource = readFileSync(new URL('../scripts/runAdvisorDeadlineReminders.js', import.meta.url), 'utf8');
  assert.match(runnerSource, /await connectReminderRunner\(\{ mongoUri, mongooseClient \}\)/);
  assert.match(runnerSource, /\.collection\.indexes\(\)/);
  assert.doesNotMatch(runnerSource, /\.(?:createIndexes|createCollection|syncIndexes)\s*\(/);
});

test('FR-121 runner preflight propagates valid environment and only then connects and dispatches', async () => {
  const deps = runnerDependencies();
  const result = await runOneShot({ env: validEnvironment, ...deps });

  assert.equal(result.exitCode, 0);
  assert.deepEqual(deps.calls, { connect: 1, disconnect: 1, indexes: 1, dispatch: 1 });
});

test('FR-121 runner rejects missing MongoDB configuration before database or email work', async () => {
  const deps = runnerDependencies();
  await assert.rejects(runOneShot({ env: {}, ...deps }), (error) => error.code === 'MONGO_URI_REQUIRED');
  assert.deepEqual(deps.calls, { connect: 0, disconnect: 0, indexes: 0, dispatch: 0 });
});

test('FR-121 runner rejects invalid SMTP configuration without connecting or exposing credentials', async () => {
  const deps = runnerDependencies();
  const env = { ...validEnvironment, SMTP_PORT: 'not-a-port', SMTP_PASSWORD: 'fr121-secret-sentinel' };
  await assert.rejects(runOneShot({ env, ...deps }), (error) => {
    assert.equal(error.code, 'SMTP_NOT_CONFIGURED');
    assert.equal(error.message.includes(env.SMTP_PASSWORD), false);
    return true;
  });
  assert.deepEqual(deps.calls, { connect: 0, disconnect: 0, indexes: 0, dispatch: 0 });
});

test('FR-121 runner rejects invalid reminder settings before database or email work', async () => {
  const deps = runnerDependencies();
  const env = { ...validEnvironment, FR121_REMINDER_LEAD_DAYS: '0' };
  await assert.rejects(runOneShot({ env, ...deps }), /FR121_REMINDER_LEAD_DAYS/);
  assert.deepEqual(deps.calls, { connect: 0, disconnect: 0, indexes: 0, dispatch: 0 });
});
