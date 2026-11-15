import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { connectReminderRunner } from '../scripts/runAdvisorDeadlineReminders.js';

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
  assert.match(runnerSource, /await connectReminderRunner\(\)/);
  assert.match(runnerSource, /\.collection\.indexes\(\)/);
  assert.doesNotMatch(runnerSource, /\.(?:createIndexes|createCollection|syncIndexes)\s*\(/);
});
