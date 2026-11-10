// Inserts only the user-approved synthetic Spring 2026 / Winter 2026 terms and
// 12 alternative timetable options for each coded, schedulable workbook course.
// No courses, templates, students, or existing records are updated or deleted.
// Run from the server directory with --apply; without it, this is a read-only preview.
const { createRequire } = require('node:module');
const { createHash } = require('node:crypto');
const path = require('node:path');

const appRequire = createRequire(path.resolve(__dirname, '..', 'package.json'));
const dotenv = appRequire('dotenv');
dotenv.config({ path: process.env.PROJECT_X_ENV_PATH || path.resolve(__dirname, '..', '.env'), quiet: true });
const { MongoClient, ObjectId } = appRequire('mongodb');

const SEED_LABEL = 'SYNTHETIC test schedule options; generated from the supplied workbook workload. Not an official GUC timetable.';
const DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
const PERIODS = {
  1: ['08:15', '09:45'], 2: ['10:00', '11:30'], 3: ['11:45', '13:15'],
  4: ['13:45', '15:15'], 5: ['15:45', '17:15'],
};
const TERMS = [
  { key: 'spring', name: 'Spring 2026', season: 'Spring', termStart: '2026-02-01', termEnd: '2026-06-30', teachingStart: '2026-02-07', teachingEnd: '2026-06-15', advisingDeadline: '2026-04-30', swapDeadline: '2026-06-01' },
  { key: 'winter', name: 'Winter 2026', season: 'Winter', termStart: '2026-09-15', termEnd: '2027-01-31', teachingStart: '2026-09-20', teachingEnd: '2027-01-15', advisingDeadline: '2026-11-15', swapDeadline: '2026-11-30' },
];
const oid = (kind, key) => new ObjectId(createHash('md5').update(`project-x-seed:${kind}:${key}`).digest('hex').slice(0, 24));
const normalizeCode = (code) => String(code).replace(/\s+/g, '').toUpperCase();
const seasonOf = (semester) => semester % 2 ? 'Winter' : 'Spring';
const sessions = (hours) => Math.ceil(Number(hours || 0) / 2);
const hashInt = (seed) => Number.parseInt(createHash('sha256').update(seed).digest('hex').slice(0, 8), 16);

function buildTimetableOptions(course, term, termId) {
  const roles = [];
  for (const [type, key] of [['Lecture', 'lecture'], ['Tutorial', 'tutorial'], ['Lab', 'lab']]) {
    for (let meetingNumber = 1; meetingNumber <= sessions(course.hours[key]); meetingNumber += 1) roles.push({ type, meetingNumber });
  }
  if (!roles.length || roles.length > 6) throw new Error(`${course.record.code} has an unsupported weekly meeting count.`);

  const slots = [];
  const offeringKey = `${term.key}:${normalizeCode(course.record.code)}`;
  for (const group of ['1', '2']) {
    const roleOptions = new Map();
    for (let dayIndex = 0; dayIndex < DAYS.length; dayIndex += 1) {
      const day = DAYS[dayIndex];
      const first = 1 + (hashInt(`${offeringKey}:${day}:a`) % 5);
      let second = 1 + (hashInt(`${offeringKey}:${day}:b`) % 5);
      while (second === first) second = second % 5 + 1;
      const period = group === '1' ? first : second;
      const role = roles[dayIndex % roles.length];
      const roleKey = `${role.type}:${group}:${role.meetingNumber}`;
      const optionNumber = (roleOptions.get(roleKey) || 0) + 1;
      roleOptions.set(roleKey, optionNumber);
      const [startTime, endTime] = PERIODS[period];
      const roomCode = normalizeCode(course.record.code).replace(/[^A-Z0-9]/g, '').slice(0, 12);
      slots.push({
        _id: oid('slotOption', `${offeringKey}:${group}:${day}:${period}`),
        type: role.type, group, meetingNumber: role.meetingNumber, optionNumber,
        day, period, startTime, endTime, location: `SYN-${roomCode}-G${group}`,
        instructor: '', capacity: 30, enrolledCount: 0,
      });
    }
  }
  if (slots.length !== 12 || DAYS.some((day) => slots.filter((slot) => slot.day === day).length !== 2)) {
    throw new Error(`${course.record.code} did not produce exactly 12 options with two per day.`);
  }
  const cohorts = [...new Set(course.placements.flatMap((placement) =>
    (placement.scope === 'Common' ? ['CS', 'DMET'] : [placement.scope]).map((major) => `${major}:${placement.semester}`))) ]
    .map((key) => { const [major, semester] = key.split(':'); return { major, semester: Number(semester) }; });
  const eligibleMajors = [...new Set(cohorts.map(({ major }) => major))];
  const eligibleSemesters = [...new Set(cohorts.map(({ semester }) => semester))].sort((a, b) => a - b);
  const termPlacements = course.placements.filter((placement) => seasonOf(placement.semester) === term.season);
  const termCohorts = [...new Set(termPlacements.flatMap((placement) =>
    (placement.scope === 'Common' ? ['CS', 'DMET'] : [placement.scope]).map((major) => `${major}:${placement.semester}`))) ]
    .map((key) => { const [major, semester] = key.split(':'); return { major, semester: Number(semester) }; });

  return {
    _id: oid('offering', offeringKey), course: null, academicTerm: termId,
    status: 'Open', capacity: 60, enrolledCount: 0, coordinator: null, instructors: [], teachingAssistants: [],
    eligibleMajors: [...new Set(termCohorts.map(({ major }) => major))],
    eligibleSemesters: [...new Set(termCohorts.map(({ semester }) => semester))].sort((a, b) => a - b),
    eligibleCohorts: termCohorts, scheduleSlots: slots, notes: SEED_LABEL,
    createdAt: new Date(), updatedAt: new Date(),
  };
}

async function main() {
  const { buildCourses } = await import('../seed/curriculum/plan.js');
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not configured in server/.env.');
  const client = new MongoClient(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    const db = client.db('test');
    const { courses } = buildCourses({ devAssumptions: true });
    const schedulable = courses.filter((course) => course.official && course.placements.length);
    const existingCourses = await db.collection('courses').find({}, { projection: { code: 1, contactHours: 1, curriculumPlacements: 1 } }).toArray();
    const courseByCode = new Map(existingCourses.map((course) => [normalizeCode(course.code), course]));
    const missing = schedulable.filter((course) => !courseByCode.has(normalizeCode(course.record.code)));
    if (missing.length) throw new Error(`Missing workbook course records: ${missing.map((course) => course.record.code).join(', ')}`);
    for (const course of schedulable) {
      const existing = courseByCode.get(normalizeCode(course.record.code));
      for (const component of ['lecture', 'tutorial', 'lab', 'total']) {
        const expected = course.hours[component];
        if (expected != null && Number(existing.contactHours?.[component]) !== Number(expected)) {
          throw new Error(`${course.record.code} has an Atlas ${component} contact-hour value that differs from the workbook.`);
        }
      }
    }

    const targetTerms = [];
    for (const definition of TERMS) {
      const existing = await db.collection('academicterms').findOne({ name: definition.name });
      if (existing) {
        for (const field of ['termStart', 'termEnd', 'teachingStart', 'teachingEnd', 'advisingDeadline', 'swapDeadline']) {
          if (new Date(existing[field]).toISOString().slice(0, 10) !== definition[field]) throw new Error(`Existing ${definition.name} has different ${field}; no records were written.`);
        }
        targetTerms.push({ ...definition, _id: existing._id, existing: true });
      } else targetTerms.push({ ...definition, _id: oid('term', definition.key), existing: false });
    }

    const offerings = [];
    let existingSeedOfferings = 0;
    for (const term of targetTerms) {
      for (const course of schedulable) {
        const placements = course.placements.filter((placement) => seasonOf(placement.semester) === term.season);
        if (!placements.length) continue;
        const offering = buildTimetableOptions({ ...course, placements }, term, term._id);
        offering.course = courseByCode.get(normalizeCode(course.record.code))._id;
        const existing = await db.collection('courseofferings').findOne({ course: offering.course, academicTerm: term._id });
        if (existing) {
          if (String(existing._id) === String(offering._id) && existing.notes === SEED_LABEL && existing.scheduleSlots?.length === 12) {
            existingSeedOfferings += 1;
            continue;
          }
          throw new Error(`A different offering already exists for ${course.record.code} / ${term.name}; no records were written.`);
        }
        offerings.push(offering);
      }
    }
    const termsToInsert = targetTerms.filter((term) => !term.existing).map(({ key, season, existing, ...term }) => ({
      ...term,
      termStart: new Date(term.termStart), termEnd: new Date(term.termEnd), teachingStart: new Date(term.teachingStart), teachingEnd: new Date(term.teachingEnd),
      advisingDeadline: new Date(term.advisingDeadline), swapDeadline: new Date(term.swapDeadline), createdAt: new Date(), updatedAt: new Date(),
    }));
    const totalOptions = (offerings.length + existingSeedOfferings) * 12;
    const byTerm = Object.fromEntries(targetTerms.map((term) => [term.name, schedulable.filter((course) => course.placements.some((placement) => seasonOf(placement.semester) === term.season)).length]));
    if (targetTerms.length !== 2 || totalOptions !== 684 || Object.values(byTerm).reduce((a, b) => a + b, 0) !== 57) {
      throw new Error(`Plan did not match the approved payload (terms=${targetTerms.length}, offerings=${offerings.length + existingSeedOfferings}, options=${totalOptions}).`);
    }
    console.log(JSON.stringify({ database: 'test', termsToInsert: termsToInsert.map((term) => term.name), offeringsToInsert: offerings.length, existingSeedOfferings, offeringsByTerm: byTerm, timetableOptions: totalOptions, optionDistributionPerOffering: '12 total; 2 per each of Saturday–Thursday; split evenly between student groups 1 and 2', mode: process.argv.includes('--apply') ? 'APPLY' : 'READ-ONLY PREVIEW' }));
    if (!process.argv.includes('--apply')) return;

    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        if (termsToInsert.length) await db.collection('academicterms').insertMany(termsToInsert, { session });
        if (offerings.length) await db.collection('courseofferings').insertMany(offerings, { session });
      });
    } finally { await session.endSession(); }
    console.log('Atlas insert committed. No courses, templates, students, or existing documents were changed.');
  } finally { await client.close(); }
}

main().catch((error) => { console.error(`Seed stopped: ${error.message}`); process.exitCode = 1; });
