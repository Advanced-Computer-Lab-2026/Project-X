import 'dotenv/config';
import mongoose from 'mongoose';
import { mkdir, writeFile } from 'node:fs/promises';

// Narrow cleanup: only the ten explicitly labelled development elective records.
const apply = process.argv.includes('--apply');
try {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;
  const filter = { code: /^SYN-ELEC (0[1-9]|10)$/, name: /^SYNTHETIC Elective \d{2} \(development data\)$/ };
  const courses = await db.collection('courses').find(filter).toArray();
  const ids = courses.map(course => course._id), codes = courses.map(course => course.code);
  const references = {
    offerings: await db.collection('courseofferings').countDocuments({ course: { $in: ids } }),
    academicRecords: await db.collection('courserecords').countDocuments({ courseCode: { $in: codes } }),
    schedules: await db.collection('studentschedules').countDocuments({ 'courses.courseCode': { $in: codes } }),
    prerequisites: await db.collection('courses').countDocuments({ prerequisites: { $in: codes } }),
    submittedPlans: await db.collection('graduationplans').countDocuments({ status: { $ne: 'Draft' }, 'assignments.courseCode': { $in: codes } }),
  };
  const draftFilter = { status: 'Draft', 'assignments.courseCode': { $in: codes } };
  const drafts = await db.collection('graduationplans').find(draftFilter).toArray();
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'audit', syntheticCourses: courses.length, affectedPrivateDrafts: drafts.length, references }));
  if (apply && courses.length) {
    if (Object.values(references).some(Boolean)) throw new Error('Referenced operational records require a separate cleanup; no data was removed.');
    const backupDir = new URL('../../tmp/data-backups/', import.meta.url);
    await mkdir(backupDir, { recursive: true });
    await writeFile(new URL(`synthetic-electives-${Date.now()}.json`, backupDir), JSON.stringify({ courses, drafts }, null, 2), { flag: 'wx' });
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await db.collection('graduationplans').updateMany(draftFilter, { $pull: { assignments: { courseCode: { $in: codes } } }, $set: { updatedAt: new Date() } }, { session });
        await db.collection('courses').deleteMany({ ...filter, _id: { $in: ids } }, { session });
      });
    } finally { await session.endSession(); }
    console.log(JSON.stringify({ remainingSyntheticElectives: await db.collection('courses').countDocuments(filter), remainingDraftReferences: await db.collection('graduationplans').countDocuments(draftFilter) }));
  }
} catch (error) {
  console.error(error.message.startsWith('Referenced operational') ? error.message : `${error.name}: cleanup did not complete; check database access.`);
  process.exitCode = 1;
} finally { await mongoose.disconnect(); }
