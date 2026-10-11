import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import StudentSchedule from '../models/StudentSchedule.js';

const normalize = value => String(value).replace(/\s+/g, '').toUpperCase();
export function parseCurriculum(text) {
  const courses = new Map(), corrections = [], skipped = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const cells = line.split('\t').map(cell => cell.trim());
    if (!cells[0] || !cells[1] || cells[0] === 'Course Code') continue;
    if (cells[1].toLowerCase() === 'xxxx') { skipped.push({ line: index + 1, title: cells[2] }); continue; }
    if (!/^\d+$/.test(cells[1])) continue;
    const code = `${cells[0].toUpperCase()} ${cells[1]}`, name = cells[2];
    const language = /^\d+ Hours$/i.test(cells[3]);
    const contactHours = language ? { total: Number.parseInt(cells[3], 10) } : { lecture: Number(cells[3]), tutorial: Number(cells[4]), lab: Number(cells[5]), total: Number(cells[6]) };
    if (Object.values(contactHours).some(value => !Number.isFinite(value) || value < 0)) throw Error(`Invalid hours on line ${index + 1}`);
    if (!language) {
      const sum = contactHours.lecture + contactHours.tutorial + contactHours.lab;
      if (contactHours.total !== sum) {
        if (normalize(code) !== 'DMET502' || contactHours.total !== 0 || sum !== 6) throw Error(`Conflicting hours for ${code}`);
        corrections.push({ code, sourceTotal: 0, correctedTotal: sum }); contactHours.total = sum;
      }
    }
    if (contactHours.total <= 0) throw Error(`Missing positive total for ${code}`);
    const item = { code, name, creditHours: contactHours.total, contactHours };
    if (!language) item.prerequisites = cells.slice(7, 10).filter(value => value && value !== 'X').map(value => value.toUpperCase());
    const key = normalize(code), previous = courses.get(key);
    if (previous && JSON.stringify(previous) !== JSON.stringify(item)) throw Error(`Conflicting duplicate rows for ${code}`);
    courses.set(key, item);
  }
  if (!courses.size) throw Error('No curriculum courses found');
  return { courses, corrections, skipped };
}

async function run() {
  const source = process.argv[2];
  if (!source) throw Error('Provide a tab-separated curriculum file path');
  const parsed = parseCurriculum(await fs.readFile(source, 'utf8'));
  dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    const documents = await Course.find().lean();
    const matched = documents.filter(doc => parsed.courses.has(normalize(doc.code)));
    const missing = [...parsed.courses.values()].filter(item => !matched.some(doc => normalize(doc.code) === normalize(item.code)));
    const report = { sourceCourses: parsed.courses.size, matchedDocuments: matched.length, missing: missing.map(item => item.code), corrections: parsed.corrections, skipped: parsed.skipped, creditChanges: matched.filter(doc => doc.creditHours !== parsed.courses.get(normalize(doc.code)).creditHours).map(doc => ({ code: doc.code, before: doc.creditHours, after: parsed.courses.get(normalize(doc.code)).creditHours })), applied: false };
    if (process.argv.includes('--apply')) {
      const session = await mongoose.startSession();
      try { await session.withTransaction(async () => {
        for (const doc of matched) {
          const item = parsed.courses.get(normalize(doc.code));
          const fields = { name: item.name, creditHours: item.creditHours };
          for (const [field, value] of Object.entries(item.contactHours)) fields[`contactHours.${field}`] = value;
          if (item.prerequisites) fields.prerequisites = item.prerequisites;
          await Course.updateOne({ _id: doc._id }, { $set: fields }, { session, runValidators: true });
        }
        for (const item of missing) await Course.create([item], { session });
        let updatedSchedules = 0, updatedRecords = 0;
        const schedules = await StudentSchedule.find().session(session).lean();
        for (const doc of schedules) {
          const fields = {};
          for (const [index, course] of (doc.courses || []).entries()) {
            const item = parsed.courses.get(normalize(course.courseCode));
            if (item && course.creditHours !== item.creditHours) fields[`courses.${index}.creditHours`] = item.creditHours;
          }
          if (Object.keys(fields).length) { await StudentSchedule.updateOne({ _id: doc._id }, { $set: fields }, { session, runValidators: true }); updatedSchedules++; }
        }
        const records = await CourseRecord.find().session(session).lean();
        for (const doc of records) {
          const item = parsed.courses.get(normalize(doc.courseCode));
          if (item && doc.creditHours !== item.creditHours) { await CourseRecord.updateOne({ _id: doc._id }, { $set: { creditHours: item.creditHours } }, { session, runValidators: true }); updatedRecords++; }
        }
        report.updatedSchedules = updatedSchedules; report.updatedRecords = updatedRecords;
      }); } finally { await session.endSession(); }
      report.applied = true;
    }
    const after = await Course.find().lean();
    report.remainingCreditMismatches = after.filter(doc => parsed.courses.has(normalize(doc.code)) && doc.creditHours !== parsed.courses.get(normalize(doc.code)).creditHours).length;
    report.remainingCatalogMismatches = after.filter(doc => {
      const item = parsed.courses.get(normalize(doc.code));
      return item && (doc.name !== item.name || Object.entries(item.contactHours).some(([key, value]) => doc.contactHours?.[key] !== value) || (item.prerequisites && JSON.stringify(doc.prerequisites) !== JSON.stringify(item.prerequisites)));
    }).length;
    const snapshots = await StudentSchedule.find().lean();
    report.remainingScheduleCreditMismatches = snapshots.flatMap(doc => doc.courses || []).filter(course => parsed.courses.has(normalize(course.courseCode)) && course.creditHours !== parsed.courses.get(normalize(course.courseCode)).creditHours).length;
    const history = await CourseRecord.find().lean();
    report.remainingTranscriptCreditMismatches = history.filter(course => parsed.courses.has(normalize(course.courseCode)) && course.creditHours !== parsed.courses.get(normalize(course.courseCode)).creditHours).length;
    if (process.argv.includes('--summary')) { report.creditChanges = report.creditChanges.length; report.skipped = report.skipped.length; }
    console.log(JSON.stringify(report, null, 2));
  } finally { await mongoose.disconnect(); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) run().catch(error => { console.error('Curriculum synchronization failed:', error.name); process.exitCode = 1; });
