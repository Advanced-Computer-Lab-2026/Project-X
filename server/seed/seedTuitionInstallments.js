// Seeds the tuition installment calendar (Req 92): Winter 1/2 and Spring 1/2 for each academic year.
//
//   node seed/seedTuitionInstallments.js                        current and next academic year
//   node seed/seedTuitionInstallments.js 2026/2027 2027/2028    the given academic years
//
// Idempotent: each installment is upserted on (academicYear, semester, number), so rerunning never duplicates rows.
// The academic year starts in September (Sep-Dec belongs to Y/Y+1, Jan-Aug to Y-1/Y). Deadlines are the end of the
// day in Africa/Cairo. When an AcademicTerm named "Winter <Y>" / "Spring <Y+1>" exists, the installment links to it.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import TuitionInstallment from '../models/TuitionInstallment.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { buildInstallmentsForYear, defaultAcademicYears, parseAcademicYear } from '../services/installmentDates.js';

export { buildInstallmentsForYear, defaultAcademicYears };

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`);
const findTerm = (name) => AcademicTerm.findOne({ name: new RegExp(`^${escapeRegex(name)}$`, 'i') }).select('_id termStart').lean();

export async function seedInstallments(academicYears, { log = console.log } = {}) {
  let upserted = 0;
  for (const academicYear of academicYears) {
    const first = parseAcademicYear(academicYear);
    const [winterTerm, springTerm] = await Promise.all([findTerm(`Winter ${first}`), findTerm(`Spring ${first + 1}`)]);
    const items = buildInstallmentsForYear(academicYear, { winterTermStart: winterTerm?.termStart ?? null });
    for (const item of items) {
      const term = item.semester === 'Winter' ? winterTerm : springTerm;
      await TuitionInstallment.updateOne(
        { academicYear: item.academicYear, semester: item.semester, number: item.number },
        { $set: { ...item, academicTerm: term?._id ?? null } },
        { upsert: true },
      );
      upserted += 1;
      log(`${item.academicYear} ${item.label}: deadline ${item.deadline.toISOString()}${term ? ' (linked to term)' : ''}`);
    }
  }
  return upserted;
}

async function main() {
  dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is required (set it in server/.env).');
  const years = process.argv.slice(2).length ? process.argv.slice(2) : defaultAcademicYears(new Date());
  years.forEach(parseAcademicYear); // fail early on a bad argument
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  try {
    const count = await seedInstallments(years);
    console.log(`Done: ${count} installment(s) upserted for ${years.join(', ')}.`);
  } finally {
    await mongoose.disconnect();
  }
}

const entryFile = process.argv[1];
if (entryFile && import.meta.url === pathToFileURL(path.resolve(entryFile)).href) {
  main().catch((error) => {
    console.error('Seeding tuition installments failed:', error.message);
    process.exitCode = 1;
  });
}
