import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { AdvisorDeadlineReminder } from '../models/AdvisorDeadlineReminder.js';
import { Notification } from '../models/Notification.js';
import { getAdvisorDeadlineReminderConfig } from '../config/advisorDeadlineReminders.js';
import { getAdvisorDeadlineSmtpSettings } from '../services/advisorDeadlineMailer.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });

function assertReminderIndex(indexes) {
  const valid = indexes.some((index) => index.unique
    && index.key?.academicTerm === 1
    && index.key?.recipientId === 1
    && Object.keys(index.key).length === 2);
  if (!valid) {
    const error = new Error('FR121 reminder index is missing. Run the documented index setup before scheduling this runner.');
    error.code = 'FR121_INDEX_MISSING';
    throw error;
  }
}

function assertNotificationSourceIndex(indexes) {
  const valid = indexes.some((index) => index.unique
    && index.key?.sourceEventId === 1
    && index.key?.recipientModel === 1
    && index.key?.recipientId === 1
    && Object.keys(index.key).length === 3
    && index.partialFilterExpression?.sourceEventId?.$type === 'objectId');
  if (!valid) {
    const error = new Error('FR119A recipient-scoped notification index is missing. Apply the documented FR-119A index setup before scheduling this runner.');
    error.code = 'FR119A_NOTIFICATION_INDEX_MISSING';
    throw error;
  }
}

export async function connectReminderRunner({ mongoUri = process.env.MONGO_URI, mongooseClient = mongoose } = {}) {
  if (!mongoUri) throw new Error('MONGO_URI is required');
  await mongooseClient.connect(mongoUri, {
    serverSelectionTimeoutMS: 10000,
    autoIndex: false,
    autoCreate: false,
  });
}

export function validateReminderRunnerConfiguration(env = process.env) {
  if (!env?.MONGO_URI) {
    const error = new Error('MONGO_URI is required');
    error.code = 'MONGO_URI_REQUIRED';
    throw error;
  }
  const reminderConfig = getAdvisorDeadlineReminderConfig(env);
  getAdvisorDeadlineSmtpSettings(env);
  return { mongoUri: env.MONGO_URI, reminderConfig };
}

export async function runOneShot({
  env = process.env,
  mongooseClient = mongoose,
  verifyIndexes = async () => {
    const indexes = await AdvisorDeadlineReminder.collection.indexes().catch((error) => {
      if (error.codeName === 'NamespaceNotFound' || error.code === 26) return [];
      throw error;
    });
    assertReminderIndex(indexes);
    const notificationIndexes = await Notification.collection.indexes().catch((error) => {
      if (error.codeName === 'NamespaceNotFound' || error.code === 26) return [];
      throw error;
    });
    assertNotificationSourceIndex(notificationIndexes);
  },
  dispatch,
} = {}) {
  const { mongoUri } = validateReminderRunnerConfiguration(env);
  await connectReminderRunner({ mongoUri, mongooseClient });
  try {
    await verifyIndexes();
    let stats;
    if (dispatch) stats = await dispatch();
    else {
      const { createAdvisorDeadlineReminderRunner } = await import('../services/advisorDeadlineReminderService.js');
      stats = await createAdvisorDeadlineReminderRunner()();
    }
    return { exitCode: stats.failed || stats.unknown || stats.expiredClaims ? 2 : 0, stats };
  } finally {
    await mongooseClient.disconnect();
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  runOneShot().then(({ exitCode, stats }) => {
    console.log(JSON.stringify({ event: 'FR121_RUN_COMPLETE', ...stats }));
    process.exitCode = exitCode;
  }).catch((error) => {
    const safeOperationalMessages = {
      FR121_INDEX_MISSING: 'FR-121 reminder indexes are missing. Run npm run reminders:fr121:indexes manually before scheduling this runner.',
      FR119A_NOTIFICATION_INDEX_MISSING: 'The FR-119A notification index is missing. Run its documented index setup manually before scheduling this runner.',
      MONGO_URI_REQUIRED: 'MONGO_URI is required to connect the reminder runner.',
    };
    const safeConfigurationMessage = ['AdvisorDeadlineReminderConfigurationError', 'AdvisorDeadlineEmailError'].includes(error?.name)
      ? String(error.message || '').slice(0, 180)
      : undefined;
    const code = error?.code === 'FR121_INDEX_MISSING'
      ? error.code
      : error?.code === 'FR119A_NOTIFICATION_INDEX_MISSING' ? error.code
      : error?.message === 'MONGO_URI is required' ? 'MONGO_URI_REQUIRED'
        : /^[A-Z0-9_.-]{1,100}$/i.test(error?.code || '') ? error.code : 'RUN_FAILED';
    console.error(JSON.stringify({
      event: 'FR121_RUN_FAILED',
      code,
      name: /^[A-Za-z0-9_.-]{1,80}$/.test(error?.name || '') ? error.name : 'Error',
      ...((safeConfigurationMessage || safeOperationalMessages[code])
        ? { message: safeConfigurationMessage || safeOperationalMessages[code] }
        : {}),
    }));
    process.exitCode = 1;
    if (mongoose.connection.readyState !== 0) mongoose.disconnect().catch(() => {});
  });
}
