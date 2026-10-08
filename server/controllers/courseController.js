import mongoose from 'mongoose';
import Course from '../models/Course.js';

const courseFields = ['code','name','creditHours','type','major','recommendedSemester','offeringSeason','prerequisites'];
const sendError = (res,status,message,fields) => res.status(status).json({ error:{ message,...(fields ? {fields} : {}) } });
const pickCourseFields = (source) => Object.fromEntries(courseFields.filter((field) => source[field] !== undefined).map((field) => [field,source[field]]));
const normalizeCourse = (course) => ({
  ...course,
  code: typeof course.code === 'string' ? course.code.trim().toUpperCase() : course.code,
  name: typeof course.name === 'string' ? course.name.trim() : course.name,
  type: typeof course.type === 'string' ? course.type.trim().toLowerCase() : course.type,
  major: typeof course.major === 'string' ? course.major.trim() : course.major,
  offeringSeason: typeof course.offeringSeason === 'string' ? course.offeringSeason.trim() : course.offeringSeason,
  prerequisites: Array.isArray(course.prerequisites) ? [...new Set(course.prerequisites.map((code) => String(code).trim().toUpperCase()).filter(Boolean))] : course.prerequisites === undefined ? [] : course.prerequisites,
});

const validateCourse = async (course, currentId) => {
  const fields = {};
  ['code','name','creditHours','type','major','recommendedSemester','offeringSeason'].forEach((field) => { if (course[field] === undefined || course[field] === null || String(course[field]).trim() === '') fields[field] = 'This field is required.'; });
  if (course.creditHours !== undefined && course.creditHours !== '' && (!Number.isFinite(Number(course.creditHours)) || Number(course.creditHours) <= 0)) fields.creditHours = 'Credit hours must be a positive numeric value.';
  if (course.type && !['core','elective','huma'].includes(course.type)) fields.type = 'Course type must be core, elective, or huma.';
  if (course.recommendedSemester !== undefined && course.recommendedSemester !== '' && (!Number.isInteger(Number(course.recommendedSemester)) || Number(course.recommendedSemester) <= 0)) fields.recommendedSemester = 'Recommended semester must be a positive whole number.';
  if (!Array.isArray(course.prerequisites)) fields.prerequisites = 'Prerequisites must be a list of course codes.';
  if (course.code && course.prerequisites?.includes(course.code)) fields.prerequisites = 'A course cannot list itself as a prerequisite.';
  if (course.code) {
    const duplicate = await Course.exists({code:course.code,...(currentId ? {_id:{$ne:currentId}} : {})});
    if (duplicate) fields.code = 'Course code must be unique.';
  }
  if (Array.isArray(course.prerequisites) && !fields.prerequisites) {
    const matches = await Course.find({code:{$in:course.prerequisites}}).select('code _id');
    const known = new Set(matches.filter((match) => String(match._id) !== String(currentId) || match.code === course.code).map((match) => match.code));
    const unknown = course.prerequisites.filter((code) => !known.has(code));
    if (unknown.length) fields.prerequisites = `Unknown prerequisite${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}.`;
  }
  return fields;
};

export const getCourses = async (req,res) => {
  try { res.json(await Course.find().sort({code:1})); }
  catch { sendError(res,500,'Unable to load courses. Please try again later.'); }
};

export const getCourse = async (req,res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return sendError(res,400,'The course id is invalid.');
  try {
    const course = await Course.findById(req.params.id);
    if (!course) return sendError(res,404,'Course not found.');
    res.json(course);
  } catch { sendError(res,500,'Unable to load the course. Please try again later.'); }
};

export const createCourse = async (req,res) => {
  const course = normalizeCourse(pickCourseFields(req.body));
  const fields = await validateCourse(course);
  if (Object.keys(fields).length) return sendError(res,400,'Please correct the course details.',fields);
  try { res.status(201).json(await Course.create(course)); }
  catch (error) {
    if (error?.code === 11000) return sendError(res,409,'A course with this code already exists.',{code:'Course code must be unique.'});
    if (error?.name === 'ValidationError') return sendError(res,400,'Please correct the course details.',Object.fromEntries(Object.entries(error.errors).map(([field,item]) => [field,item.message])));
    sendError(res,500,'Unable to create the course. Please try again later.');
  }
};

export const updateCourse = async (req,res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return sendError(res,400,'The course id is invalid.');
  try {
    const existing = await Course.findById(req.params.id);
    if (!existing) return sendError(res,404,'Course not found.');
    const course = normalizeCourse({...existing.toObject(),...pickCourseFields(req.body)});
    const fields = await validateCourse(course,existing._id);
    if (Object.keys(fields).length) return sendError(res,400,'Please correct the course details.',fields);
    Object.assign(existing,pickCourseFields(course));
    res.json(await existing.save());
  } catch (error) {
    if (error?.code === 11000) return sendError(res,409,'A course with this code already exists.',{code:'Course code must be unique.'});
    sendError(res,500,'Unable to update the course. Please try again later.');
  }
};

export const deleteCourse = async (req,res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return sendError(res,400,'The course id is invalid.');
  try {
    const course = await Course.findByIdAndDelete(req.params.id);
    if (!course) return sendError(res,404,'Course not found.');
    res.status(204).end();
  } catch { sendError(res,500,'Unable to delete the course. Please try again later.'); }
};
