import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });

const report = (stage, error) => {
  const category = error?.name === 'MongooseServerSelectionError' ? 'SERVER_SELECTION'
    : error?.name === 'MongoServerError' && [13, 18].includes(error.code) ? 'AUTHENTICATION'
      : error?.name === 'MongoNetworkError' ? 'NETWORK' : 'OPERATION_FAILED';
  console.error(JSON.stringify({ event: 'FR118_INDEX_SETUP_FAILED', stage, category }));
};

export async function createFr118Indexes() {
  if (!process.env.MONGO_URI) {
    report('configuration', { code: 'MONGO_URI_REQUIRED' });
    return false;
  }
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false });
  } catch (error) {
    report('connection', error);
    return false;
  }
  let ok = true;
  try {
    await StudentSemesterStanding.createIndexes();
    await ProbationWarning.createIndexes();
    await ActivityEvent.collection.createIndex(
      { targetType: 1, targetId: 1, idempotencyKey: 1 },
      {
        name: 'targetType_1_targetId_1_idempotencyKey_1',
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: 'string' } },
      },
    );
    console.log('FR-118 standing and warning indexes are ready.');
  } catch (error) {
    ok = false;
    report('index_creation', error);
  }
  try {
    await mongoose.disconnect();
  } catch (error) {
    ok = false;
    report('disconnection', error);
  }
  return ok;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createFr118Indexes().then((ok) => { if (!ok) process.exitCode = 1; }).catch(() => {
    report('index_creation', {});
    process.exitCode = 1;
    if (mongoose.connection.readyState !== 0) mongoose.disconnect().catch(() => {});
  });
}
