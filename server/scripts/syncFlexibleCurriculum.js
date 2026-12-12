// Preview by default. --apply updates only timing/progression for existing imported courses.
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import Course from '../models/Course.js';
import { LANGUAGE_COURSES } from '../seed/curriculum/officialCurriculum.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const apply = process.argv.includes('--apply');
try {
  if (!process.env.MONGO_URI) throw Error('Set MONGO_URI in server/.env before running this command.');
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
  const session = await mongoose.startSession();
  try {
    const changes = await session.withTransaction(async () => {
      const records = await Course.find({ code: { $in: LANGUAGE_COURSES.map(course => course.code) } }).session(session).lean();
      const byCode = new Map(records.map(course => [course.code, course]));
      const changes = [];
      for (const source of LANGUAGE_COURSES) {
        const record = byCode.get(source.code);
        if (!record) throw Error(`Catalogue course ${source.code} is missing. Import it before synchronizing progression.`);
        const prerequisites = source.prerequisites;
        if (record.curriculumTiming === 'Flexible' && JSON.stringify(record.prerequisites || []) === JSON.stringify(prerequisites)) continue;
        changes.push({ course: record.code, before: { curriculumTiming: record.curriculumTiming || 'Fixed', prerequisites: record.prerequisites || [] },
          after: { curriculumTiming: 'Flexible', prerequisites } });
        if (apply) {
          const result = await Course.updateOne({ _id: record._id, updatedAt: record.updatedAt },
            { $set: { curriculumTiming: 'Flexible', prerequisites } }, { session, runValidators: true });
          if (result.matchedCount !== 1) throw Error(`Catalogue course ${source.code} changed during synchronization. Review it and retry.`);
        }
      }
      return changes;
    });
    console.log(JSON.stringify({ mode: apply ? 'applied' : 'preview', changes }, null, 2));
  } finally { await session.endSession(); }
} catch (error) {
  console.error(error.name === 'Error' ? error.message : 'Could not synchronize curriculum metadata. Check the database connection and retry.');
  process.exitCode = 1;
} finally { await mongoose.disconnect(); }
