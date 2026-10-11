import mongoose from 'mongoose';
import Course from '../models/Course.js';
import {
  COURSE_MAJORS,
  COURSE_TYPES,
  OFFERING_SEASONS,
  courseCodeLookupPattern,
  isCanonicalCourseCode,
  normalizeCourseCode,
  normalizeCourseCodes,
} from '../../shared/courseCode.js';

const courseFields = ['code', 'name', 'creditHours', 'type', 'major', 'recommendedSemester', 'offeringSeason', 'prerequisites'];
const sendError = (res, status, message, fields) => res.status(status).json({ error: { message, ...(fields ? { fields } : {}) } });
const pickCourseFields = (source) => Object.fromEntries(courseFields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]));
const logicalCode = (course) => normalizeCourseCode(course.code);

const normalizeCourse = (course) => ({
  ...course,
  code: normalizeCourseCode(course.code),
  name: typeof course.name === 'string' ? course.name.trim() : course.name,
  type: typeof course.type === 'string' ? course.type.trim().toLowerCase() : course.type,
  major: typeof course.major === 'string' ? course.major.trim() : course.major,
  offeringSeason: typeof course.offeringSeason === 'string' ? course.offeringSeason.trim().toLowerCase() : course.offeringSeason,
  prerequisites: Array.isArray(course.prerequisites) ? normalizeCourseCodes(course.prerequisites) : course.prerequisites === undefined ? [] : course.prerequisites,
});

// The unique MongoDB index only knows stored text. This lookup also recognizes
// legacy compact values (for example CSEN301) without bulk-migrating them.
const findCoursesByLogicalCodes = (codes, session) => {
  const patterns = [...new Map(codes
    .map(courseCodeLookupPattern)
    .filter(Boolean)
    .map((pattern) => [pattern.source, pattern]))
    .values()];
  const query = Course.find({ $or: patterns.map((pattern) => ({ code: pattern })) });
  return session ? query.session(session) : query;
};

const coursesByLogicalCode = (courses) => courses.reduce((byCode, course) => {
  const code = logicalCode(course);
  if (!byCode.has(code)) byCode.set(code, []);
  byCode.get(code).push(course);
  return byCode;
}, new Map());

const validateCourseFields = (course) => {
  const fields = {};
  ['code', 'name', 'creditHours', 'type', 'major', 'recommendedSemester', 'offeringSeason'].forEach((field) => {
    if (course[field] === undefined || course[field] === null || String(course[field]).trim() === '') fields[field] = 'This field is required.';
  });
  if (course.code && !isCanonicalCourseCode(course.code)) fields.code = 'Course code must use an alphabetic prefix, one space, and a numeric course number (for example, CSEN 301).';
  if (course.creditHours !== undefined && course.creditHours !== '' && (!Number.isFinite(Number(course.creditHours)) || Number(course.creditHours) <= 0)) fields.creditHours = 'Credit hours must be a positive numeric value.';
  if (course.type && !COURSE_TYPES.includes(course.type)) fields.type = 'Course type must be core, elective, or huma.';
  if (course.major && !COURSE_MAJORS.includes(course.major)) fields.major = 'Faculty / major must be CSEN/DMET, CSEN, or DMET.';
  if (course.offeringSeason && !OFFERING_SEASONS.includes(course.offeringSeason)) fields.offeringSeason = 'Offering season must be fall or spring.';
  if (course.recommendedSemester !== undefined && course.recommendedSemester !== '' && (!Number.isInteger(Number(course.recommendedSemester)) || Number(course.recommendedSemester) <= 0)) fields.recommendedSemester = 'Recommended semester must be a positive whole number.';
  if (!Array.isArray(course.prerequisites)) fields.prerequisites = 'Prerequisites must be a list of course codes.';
  if (Array.isArray(course.prerequisites) && course.prerequisites.some((code) => !isCanonicalCourseCode(code))) fields.prerequisites = 'Prerequisites must use canonical course codes.';
  if (course.code && course.prerequisites?.includes(course.code)) fields.prerequisites = 'A course cannot list itself as a prerequisite.';
  return fields;
};

const validateCourse = async (course, currentId) => {
  const fields = validateCourseFields(course);
  if (course.code && !fields.code) {
    const matches = await findCoursesByLogicalCodes([course.code]).select('code _id');
    if (matches.some((match) => String(match._id) !== String(currentId))) fields.code = 'Course code must be unique.';
  }
  if (Array.isArray(course.prerequisites) && !fields.prerequisites) {
    const matches = await findCoursesByLogicalCodes(course.prerequisites).select('code _id');
    const known = new Set(matches.map(logicalCode));
    const unknown = course.prerequisites.filter((code) => !known.has(code));
    if (unknown.length) fields.prerequisites = `Unknown prerequisite${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}.`;
  }
  return fields;
};

export const getCourses = async (_req, res) => {
  try { res.json(await Course.find().sort({ code: 1 })); }
  catch { sendError(res, 500, 'Unable to load courses. Please try again later.'); }
};

export const getCourse = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 400, 'The course id is invalid.');
  try {
    const course = await Course.findById(req.params.id);
    if (!course) return sendError(res, 404, 'Course not found.');
    res.json(course);
  } catch { sendError(res, 500, 'Unable to load the course. Please try again later.'); }
};

export const createCourse = async (req, res) => {
  const course = normalizeCourse(pickCourseFields(req.body));
  const fields = await validateCourse(course);
  if (Object.keys(fields).length) return sendError(res, 400, 'Please correct the course details.', fields);
  try { res.status(201).json(await Course.create(course)); }
  catch (error) {
    if (error?.code === 11000) return sendError(res, 409, 'A course with this code already exists.', { code: 'Course code must be unique.' });
    if (error?.name === 'ValidationError') return sendError(res, 400, 'Please correct the course details.', Object.fromEntries(Object.entries(error.errors).map(([field, item]) => [field, item.message])));
    sendError(res, 500, 'Unable to create the course. Please try again later.');
  }
};

export const updateCourse = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 400, 'The course id is invalid.');
  try {
    const existing = await Course.findById(req.params.id);
    if (!existing) return sendError(res, 404, 'Course not found.');
    const course = normalizeCourse({ ...existing.toObject(), ...pickCourseFields(req.body) });
    const fields = await validateCourse(course, existing._id);
    if (Object.keys(fields).length) return sendError(res, 400, 'Please correct the course details.', fields);
    Object.assign(existing, pickCourseFields(course));
    res.json(await existing.save());
  } catch (error) {
    if (error?.code === 11000) return sendError(res, 409, 'A course with this code already exists.', { code: 'Course code must be unique.' });
    sendError(res, 500, 'Unable to update the course. Please try again later.');
  }
};

export const deleteCourse = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 400, 'The course id is invalid.');
  try {
    const course = await Course.findByIdAndDelete(req.params.id);
    if (!course) return sendError(res, 404, 'Course not found.');
    res.status(204).end();
  } catch { sendError(res, 500, 'Unable to delete the course. Please try again later.'); }
};

export const importCourses = async (req, res) => {
  if (!Array.isArray(req.body.courses) || !req.body.courses.length) return sendError(res, 400, 'Provide a non-empty courses array for import.');
  const records = req.body.courses.map((raw, index) => ({ row: Number.isInteger(raw?.row) ? raw.row : index + 1, course: normalizeCourse(pickCourseFields(raw || {})) }));
  const codesInBatch = new Map();
  records.forEach(({ course }) => { if (course.code) codesInBatch.set(course.code, (codesInBatch.get(course.code) || 0) + 1); });

  let existingByCode;
  try {
    existingByCode = coursesByLogicalCode(await findCoursesByLogicalCodes([...codesInBatch.keys()]).select('code _id'));
  } catch { return sendError(res, 500, 'Unable to validate the course import. No course changes were saved.'); }

  const existingCodes = new Set(existingByCode.keys());
  const knownCodes = new Set([...existingCodes, ...codesInBatch.keys()]);
  const rows = records.flatMap(({ row, course }) => {
    const fields = validateCourseFields(course);
    const messages = Object.values(fields);
    if (course.code && codesInBatch.get(course.code) > 1) messages.push(`Duplicate course code ${course.code} appears in this import.`);
    if (course.code && existingByCode.get(course.code)?.length > 1) messages.push(`Multiple existing catalogue records normalize to ${course.code}. Resolve the legacy duplicates before importing.`);
    const unknown = Array.isArray(course.prerequisites) ? course.prerequisites.filter((code) => !knownCodes.has(code)) : [];
    if (unknown.length) messages.push(`Unknown prerequisite${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}.`);
    return messages.length ? [{ row, messages }] : [];
  });
  if (rows.length) return res.status(400).json({ error: { message: 'Correct every invalid import row before importing.', rows } });

  let session;
  try {
    session = await mongoose.startSession();
    let created = 0; let updated = 0;
    await session.withTransaction(async () => {
      const current = await findCoursesByLogicalCodes(records.map(({ course }) => course.code), session).select('code _id');
      const currentByCode = coursesByLogicalCode(current);
      const operations = records.map(({ course }) => {
        const [existing] = currentByCode.get(course.code) || [];
        if (existing) { updated += 1; return { updateOne: { filter: { _id: existing._id }, update: { $set: course } } }; }
        created += 1;
        return { insertOne: { document: course } };
      });
      await Course.bulkWrite(operations, { session, ordered: true, runValidators: true });
    });
    const courses = await findCoursesByLogicalCodes(records.map(({ course }) => course.code)).sort({ code: 1 });
    res.status(200).json({ created, updated, courses });
  } catch (error) {
    if (error?.code === 11000) return sendError(res, 409, 'A course code changed during import. Please review the catalogue and try again.');
    if (error?.message?.includes('Transaction numbers are only allowed')) return sendError(res, 503, 'Course import requires MongoDB transaction support, which is unavailable on this database deployment.');
    sendError(res, 500, 'Unable to import the course catalogue. No course changes were saved.');
  } finally { if (session) await session.endSession(); }
};
