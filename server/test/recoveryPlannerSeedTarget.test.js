import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { assertConnectedRecoveryPlannerDatabase, validateRecoveryPlannerSeedTarget } from '../scripts/recoveryPlannerSeedTarget.js';

const uri = 'mongodb://seed-user:seed-password@localhost:27017/projectx_recovery_planner_test_unit?replicaSet=rs0';
const env = (overrides = {}) => ({ MONGO_TEST_URI: uri, RECOVERY_PLANNER_TEST_DB_NAME: 'projectx_recovery_planner_test_unit', ...overrides });

test('seed preflight requires explicit test URI and never falls back to application URI', () => {
  assert.throws(() => validateRecoveryPlannerSeedTarget({ MONGO_URI: uri }), { message: 'RECOVERY_SEED_MONGO_TEST_URI_REQUIRED' });
  assert.throws(() => validateRecoveryPlannerSeedTarget(env({ MONGO_TEST_URI: '' })), { message: 'RECOVERY_SEED_MONGO_TEST_URI_REQUIRED' });
});

test('seed preflight rejects shared, system, production and ambiguous database targets', () => {
  for (const databaseName of ['projectx_m2test_koks', 'admin', 'local', 'config', 'projectx_prod', 'test']) {
    const candidate = `mongodb://localhost:27017/${databaseName}`;
    assert.throws(() => validateRecoveryPlannerSeedTarget({ MONGO_TEST_URI: candidate, RECOVERY_PLANNER_TEST_DB_NAME: databaseName }),
      { message: 'RECOVERY_SEED_DATABASE_NOT_ISOLATED' }, databaseName);
  }
});

test('seed preflight rejects malformed URI and URI/declared identity mismatch', () => {
  assert.throws(() => validateRecoveryPlannerSeedTarget(env({ MONGO_TEST_URI: 'not-a-uri' })), { message: 'RECOVERY_SEED_INVALID_TEST_URI' });
  assert.throws(() => validateRecoveryPlannerSeedTarget(env({ RECOVERY_PLANNER_TEST_DB_NAME: 'projectx_recovery_planner_test_other' })),
    { message: 'RECOVERY_SEED_DATABASE_IDENTITY_MISMATCH' });
});

test('fixture writes require an explicit seed confirmation token', () => {
  assert.throws(() => validateRecoveryPlannerSeedTarget(env(), { apply: true }), { message: 'RECOVERY_SEED_EXPLICIT_CONFIRMATION_REQUIRED' });
  assert.equal(validateRecoveryPlannerSeedTarget(env({ RECOVERY_PLANNER_SEED_CONFIRM: 'I_CONFIRM_RECOVERY_PLANNER_TEST_FIXTURES' }), { apply: true }).databaseName,
    'projectx_recovery_planner_test_unit');
});

test('connected database is checked exactly before fixture queries or writes', () => {
  const target = validateRecoveryPlannerSeedTarget(env());
  assert.equal(assertConnectedRecoveryPlannerDatabase(target.databaseName, target), true);
  assert.throws(() => assertConnectedRecoveryPlannerDatabase('projectx_m2test_koks', target), { message: 'RECOVERY_SEED_CONNECTED_DATABASE_MISMATCH' });
  assert.throws(() => assertConnectedRecoveryPlannerDatabase('projectx_recovery_planner_test_other', target), { message: 'RECOVERY_SEED_CONNECTED_DATABASE_MISMATCH' });
});

test('both seed entry points refuse MONGO_URI-only startup before connecting', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const script of ['seedRecoveryPlannerDemo.js', 'seedRecoveryPlannerCohort.js']) {
    const result = spawnSync(process.execPath, [path.resolve(here, '../scripts', script), '--apply'], {
      encoding: 'utf8', timeout: 15000,
      env: { ...process.env, MONGO_URI: 'mongodb://localhost:27017/projectx_m2test_koks', MONGO_TEST_URI: '', RECOVERY_PLANNER_TEST_DB_NAME: '' },
    });
    assert.equal(result.status, 1, `${script} must fail closed without a test URI`);
    assert.match(result.stderr, /RECOVERY_SEED_MONGO_TEST_URI_REQUIRED/);
    assert.doesNotMatch(result.stderr, /projectx_m2test_koks|localhost:27017/);
    assert.doesNotMatch(result.stderr, /MongooseServerSelectionError|ECONNREFUSED/);
  }
});
