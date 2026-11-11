import 'dotenv/config';
import mongoose from 'mongoose';

async function compareDatabases() {
  if (!process.env.MONGO_URI) {
    console.error('❌ MONGO_URI not found in server/.env');
    process.exit(1);
  }

  console.log('Connecting to MongoDB cluster...');
  await mongoose.connect(process.env.MONGO_URI);
  const client = mongoose.connection.getClient();

  const sourceDbName = 'test';
  const targetDbName = 'projectx_m2test_koks';

  const sourceDb = client.db(sourceDbName);
  const targetDb = client.db(targetDbName);

  const sourceCollections = (await sourceDb.listCollections().toArray()).map((c) => c.name);
  const targetCollections = new Set(
    (await targetDb.listCollections().toArray()).map((c) => c.name)
  );

  console.log(`\n==================================================`);
  console.log(`Comparing: "${sourceDbName}" (subset) -> "${targetDbName}" (superset)`);
  console.log(`==================================================\n`);

  let allGood = true;

  // 1. Check if all collections exist in target
  for (const collName of sourceCollections) {
    if (collName.startsWith('system.')) continue;

    console.log(`\n--- Collection: [${collName}] ---`);

    if (!targetCollections.has(collName)) {
      console.error(`❌ Missing collection: "${collName}" is in "${sourceDbName}" but NOT in "${targetDbName}"`);
      allGood = false;
      continue;
    }

    const sourceColl = sourceDb.collection(collName);
    const targetColl = targetDb.collection(collName);

    const sourceCount = await sourceColl.countDocuments();
    const targetCount = await targetColl.countDocuments();

    console.log(`   Count: ${sourceDbName} = ${sourceCount} | ${targetDbName} = ${targetCount}`);

    if (targetCount < sourceCount) {
      console.warn(`   ⚠️ Target has fewer documents (${targetCount} < ${sourceCount})!`);
      allGood = false;
    }

    // 2. Check that every document ID from source exists in target
    const sourceDocs = await sourceColl.find({}).toArray();
    const missingIds = [];
    const mismatchedDocs = [];

    for (const doc of sourceDocs) {
      const targetDoc = await targetColl.findOne({ _id: doc._id });
      if (!targetDoc) {
        missingIds.push(doc._id);
      } else {
        // Optional: Check if JSON serialized content matches
        if (JSON.stringify(doc) !== JSON.stringify(targetDoc)) {
          mismatchedDocs.push(doc._id);
        }
      }
    }

    if (missingIds.length > 0) {
      console.error(`   ❌ Missing ${missingIds.length} document(s) in "${targetDbName}":`, missingIds.slice(0, 5));
      allGood = false;
    } else {
      console.log(`   ✅ All ${sourceDocs.length} IDs from "${sourceDbName}" exist in "${targetDbName}".`);
    }

    if (mismatchedDocs.length > 0) {
      console.warn(`   ℹ️ Note: ${mismatchedDocs.length} shared document(s) have differing field values.`);
    }
  }

  console.log(`\n==================================================`);
  if (allGood) {
    console.log(`🎉 SUCCESS: "${targetDbName}" contains all collections and documents from "${sourceDbName}".`);
  } else {
    console.log(`⚠️ MISMATCH: "${targetDbName}" is missing collections or documents from "${sourceDbName}".`);
  }
  console.log(`==================================================\n`);

  await mongoose.disconnect();
}

compareDatabases().catch((err) => {
  console.error('Error running comparison:', err);
  process.exit(1);
});