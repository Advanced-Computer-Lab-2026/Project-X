import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { getProbationWarningSmtpConfiguration } from '../services/probationWarningMailer.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });

function hasIndex(indexes, keys, { unique = false, partialFilterExpression } = {}) {
  return indexes.some((index) => Object.entries(keys).every(([key, direction]) => index.key?.[key] === direction)
    && Object.keys(index.key || {}).length === Object.keys(keys).length
    && (!unique || index.unique === true)
    && (!partialFilterExpression || index.partialFilterExpression?.idempotencyKey?.$type === partialFilterExpression.idempotencyKey?.$type));
}

export async function verifyProbationWarningIndexes() {
  const indexesOrEmpty = async (collection) => collection.indexes().catch((error) => {
    if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') return [];
    throw error;
  });
  const [standingIndexes, warningIndexes, activityIndexes] = await Promise.all([
    indexesOrEmpty(StudentSemesterStanding.collection),
    indexesOrEmpty(ProbationWarning.collection),
    indexesOrEmpty(ActivityEvent.collection),
  ]);
  const checks = [
    hasIndex(standingIndexes, { student: 1, academicPeriodKey: 1 }, { unique: true }),
    hasIndex(standingIndexes, { student: 1, periodSequence: 1 }),
    hasIndex(warningIndexes, { student: 1, episodeKey: 1 }, { unique: true }),
    hasIndex(warningIndexes, { student: 1, episodeId: 1 }, { unique: true }),
    hasIndex(warningIndexes, { status: 1, nextAttemptAt: 1, leaseUntil: 1 }),
    hasIndex(activityIndexes, { targetType: 1, targetId: 1, idempotencyKey: 1 }, {
      unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    }),
  ];
  if (checks.some((valid) => !valid)) {
    const error = new Error('Required FR-118 indexes are missing.');
    error.code = 'FR118_INDEXES_MISSING';
    throw error;
  }
}

export async function connectProbationRunner({ mongoUri = process.env.MONGO_URI, mongooseClient = mongoose } = {}) {
  if (!mongoUri) {
    const error = new Error('MongoDB configuration is missing.');
    error.code = 'MONGO_URI_REQUIRED';
    throw error;
  }
  await mongooseClient.connect(mongoUri, { serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false });
}

export function validateProbationRunnerConfiguration(env = process.env) {
  if (!env?.MONGO_URI) {
    const error = new Error('MongoDB configuration is missing.');
    error.code = 'MONGO_URI_REQUIRED';
    throw error;
  }
  getProbationWarningSmtpConfiguration(env);
  return { mongoUri: env.MONGO_URI };
}

export async function runOneShot({
  env = process.env,
  mongooseClient = mongoose,
  verifyIndexes = verifyProbationWarningIndexes,
  dispatch,
} = {}) {
  const { mongoUri } = validateProbationRunnerConfiguration(env);
  await connectProbationRunner({ mongoUri, mongooseClient });
  try {
    await verifyIndexes();
    let stats;
    if (dispatch) stats = await dispatch();
    else {
      const { createProbationWarningRunner } = await import('../services/probationWarningDispatcher.js');
      stats = await createProbationWarningRunner()();
    }
    return { exitCode: stats.permanent || stats.unknown || stats.retryable || stats.expiredClaims ? 2 : 0, stats };
  } finally {
    await mongooseClient.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runOneShot().then(({ exitCode, stats }) => {
    console.log(JSON.stringify({ event: 'FR118_WARNING_RUN_COMPLETE', ...stats }));
    process.exitCode = exitCode;
  }).catch((error) => {
    const code = ['FR118_INDEXES_MISSING', 'MONGO_URI_REQUIRED', 'SMTP_NOT_CONFIGURED'].includes(error?.code)
      ? error.code : error?.name === 'MongooseServerSelectionError' ? 'SERVER_SELECTION' : 'RUN_FAILED';
    const messages = {
      FR118_INDEXES_MISSING: 'FR-118 indexes are missing. Run npm run probation:fr118:indexes manually before scheduling this runner.',
      MONGO_URI_REQUIRED: 'MONGO_URI is required to run the FR-118 warning dispatcher.',
      SMTP_NOT_CONFIGURED: 'SMTP settings are incomplete or invalid.',
    };
    console.error(JSON.stringify({ event: 'FR118_WARNING_RUN_FAILED', code, ...(messages[code] ? { message: messages[code] } : {}) }));
    process.exitCode = 1;
    if (mongoose.connection.readyState !== 0) mongoose.disconnect().catch(() => {});
  });
}
