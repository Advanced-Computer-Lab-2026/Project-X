const SHARED_TEST_DATABASE = 'projectx_m2test_koks';
const DATABASE_NAME = /^projectx_recovery_planner_test_[a-z0-9][a-z0-9_-]{2,61}$/i;
const SEED_CONFIRMATION = 'I_CONFIRM_RECOVERY_PLANNER_TEST_FIXTURES';

function databaseNameFromUri(uri) {
  let parsed;
  try { parsed = new URL(uri); } catch { throw new Error('RECOVERY_SEED_INVALID_TEST_URI'); }
  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) throw new Error('RECOVERY_SEED_INVALID_TEST_URI');
  let name;
  try { name = decodeURIComponent(parsed.pathname.replace(/^\//, '')); }
  catch { throw new Error('RECOVERY_SEED_INVALID_TEST_URI'); }
  if (!name || name.includes('/')) throw new Error('RECOVERY_SEED_DATABASE_REQUIRED');
  return name;
}

export function validateRecoveryPlannerSeedTarget(env = process.env, { apply = false } = {}) {
  const uri = env.MONGO_TEST_URI;
  if (typeof uri !== 'string' || !uri.trim()) throw new Error('RECOVERY_SEED_MONGO_TEST_URI_REQUIRED');
  const databaseName = databaseNameFromUri(uri.trim());
  const normalized = databaseName.toLowerCase();
  if (normalized === SHARED_TEST_DATABASE || ['admin', 'local', 'config'].includes(normalized)
      || /prod|production|shared|m2test/i.test(databaseName) || !DATABASE_NAME.test(databaseName)) {
    throw new Error('RECOVERY_SEED_DATABASE_NOT_ISOLATED');
  }
  if (env.RECOVERY_PLANNER_TEST_DB_NAME !== databaseName) throw new Error('RECOVERY_SEED_DATABASE_IDENTITY_MISMATCH');
  if (apply && env.RECOVERY_PLANNER_SEED_CONFIRM !== SEED_CONFIRMATION) {
    throw new Error('RECOVERY_SEED_EXPLICIT_CONFIRMATION_REQUIRED');
  }
  return Object.freeze({ uri: uri.trim(), databaseName });
}

export function assertConnectedRecoveryPlannerDatabase(actualName, target) {
  if (typeof actualName !== 'string' || !target?.databaseName || actualName !== target.databaseName
      || actualName.toLowerCase() === SHARED_TEST_DATABASE) {
    throw new Error('RECOVERY_SEED_CONNECTED_DATABASE_MISMATCH');
  }
  return true;
}
