import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { Notification } from '../models/Notification.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });

async function migrateAdvisorAssignmentIndexes() {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is required.');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });

  try {
    const notificationCollection = Notification.collection;
    const activityCollection = ActivityEvent.collection;
    const notificationIndexes = await notificationCollection.indexes().catch((error) => {
      if (error.codeName === 'NamespaceNotFound' || error.code === 26) return [];
      throw error;
    });
    const oldGlobalIndex = notificationIndexes.find((index) =>
      index.unique && Object.keys(index.key || {}).length === 1 && index.key.sourceEventId === 1);

    // Create recipient-scoped deduplication before removing a possible old index.
    await notificationCollection.createIndex(
      { sourceEventId: 1, recipientModel: 1, recipientId: 1 },
      { unique: true, partialFilterExpression: { sourceEventId: { $type: 'objectId' } } },
    );
    await activityCollection.createIndex(
      { targetType: 1, targetId: 1, idempotencyKey: 1 },
      { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
    );

    if (oldGlobalIndex) await notificationCollection.dropIndex(oldGlobalIndex.name);
    console.log('Advisor assignment idempotency indexes are ready.');
  } finally {
    await mongoose.disconnect();
  }
}

migrateAdvisorAssignmentIndexes().catch((error) => {
  console.error('Advisor assignment index migration failed:', error.message || error.name);
  process.exitCode = 1;
});
