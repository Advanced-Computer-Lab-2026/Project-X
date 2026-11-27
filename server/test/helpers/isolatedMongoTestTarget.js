import { parseMongoConnectionTarget } from './mongoTestTarget.js';

export const FR117_REFUND_TEST_DATABASE = 'projectx_fr117_refund_test';

/** Require the explicitly allowlisted FR-117 disposable database on the configured deployment. */
export function resolveFr117RefundTestDatabase({ testUri, applicationUri }) {
  if (!testUri) throw new Error('MONGO_TEST_URI must be explicitly set; connection details are redacted.');
  if (!applicationUri) throw new Error('MONGO_URI is required to verify the test target; connection details are redacted.');
  const target = parseMongoConnectionTarget(testUri);
  const application = parseMongoConnectionTarget(applicationUri);
  if (target.databaseName !== FR117_REFUND_TEST_DATABASE) {
    throw new Error('MONGO_TEST_URI must target the explicitly allowlisted FR-117 refund test database; connection details are redacted.');
  }
  if (target.databaseName === application.databaseName) {
    throw new Error('The FR-117 test database must be separate from the application database; connection details are redacted.');
  }
  if (['admin', 'local', 'config'].includes(target.databaseName.toLowerCase())) {
    throw new Error('MongoDB system databases are not valid test targets; connection details are redacted.');
  }
  if (JSON.stringify(target.hosts) !== JSON.stringify(application.hosts)) {
    throw new Error('MONGO_TEST_URI must target the configured MongoDB deployment; connection details are redacted.');
  }
  return target.databaseName;
}
