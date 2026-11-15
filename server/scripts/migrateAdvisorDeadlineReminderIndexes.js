import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { AdvisorDeadlineReminder } from '../models/AdvisorDeadlineReminder.js';

const stageCategories = {
  configuration: 'CONFIGURATION_ERROR',
  connection: 'CONNECTION_ERROR',
  indexes: 'INDEX_CREATION_ERROR',
  disconnection: 'DISCONNECTION_ERROR',
};

function reportFailure(stage, error) {
  const safeCategory = stageCategories[stage] || 'INDEX_SETUP_ERROR';
  const category = error?.name === 'MongooseServerSelectionError'
    ? 'SERVER_SELECTION'
    : error?.name === 'MongoServerError' && [13, 18].includes(error.code)
      ? 'AUTHENTICATION'
      : error?.name === 'MongoNetworkError'
        ? 'NETWORK'
        : safeCategory;
  console.error(JSON.stringify({ event: 'FR121_INDEX_SETUP_FAILED', stage, category }));
}

function loadConfiguration() {
  try {
    const result = dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
    if (result.error) throw result.error;
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is required.');
    return process.env.MONGO_URI;
  } catch (error) {
    reportFailure('configuration', error);
    return null;
  }
}

export async function createAdvisorDeadlineReminderIndexes() {
  const mongoUri = loadConfiguration();
  if (!mongoUri) return false;

  try {
    await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 10000,
      autoIndex: false,
      autoCreate: false,
    });
  } catch (error) {
    reportFailure('connection', error);
    return false;
  }

  let succeeded = false;
  try {
    await AdvisorDeadlineReminder.createIndexes();
    console.log('FR121 reminder indexes are ready.');
    succeeded = true;
  } catch (error) {
    reportFailure('indexes', error);
  }

  try {
    await mongoose.disconnect();
  } catch (error) {
    reportFailure('disconnection', error);
    succeeded = false;
  }

  return succeeded;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createAdvisorDeadlineReminderIndexes()
    .then((succeeded) => { if (!succeeded) process.exitCode = 1; })
    .catch(() => {
      reportFailure('indexes');
      process.exitCode = 1;
      if (mongoose.connection.readyState !== 0) mongoose.disconnect().catch(() => {});
    });
}
