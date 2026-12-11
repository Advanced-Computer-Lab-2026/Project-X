import mongoose from 'mongoose';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import Course from '../models/Course.js';
import { MAJORS } from '../models/Student.js';
import { SchedulingError, requireRule, selectCourseSlots, assertCompleteCourses, canViewSchedule, sameSubjects, scheduleView } from '../services/schedulingRules.js';

const objectId = (value, name) => requireRule(typeof value === 'string' && /^[a-f\d]{24}$/i.test(value), `Choose a valid ${name}.`);
const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const assignmentIssue = (student, template) => {
  if (student.type !== 'Normal') return { message: 'This is an Advising student. Standard schedules can only be assigned to Normal students.', hint: 'Use the advising workflow to prepare and process this student’s schedule.' };
  if (!student.active || student.accountStatus !== 'ACTIVE') return { message: 'This student is not active for schedule assignment.', hint: 'Ask the administrator to check the student’s enrollment and account status.' };
  if (student.major !== template.major || student.semester !== template.semester) return { message: `This student is ${student.major} semester ${student.semester}; the schedule is ${template.major} semester ${template.semester}.`, hint: 'Choose a published schedule matching both the student’s major and semester.' };
  return null;
};
const handler = fn => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    const duplicate = error.code === 11000;
    const status = error instanceof SchedulingError ? error.status : duplicate ? 409 : 500;
    if (duplicate && error.keyPattern?.groupNumber) {
      return res.status(409).json({ success: false, error: { code: 'DUPLICATE',
        message: 'That group number is already used for this term, major, and semester.',
        hint: 'Choose a different group number or edit the existing schedule.' } });
    }
    if (status === 500) console.error('Scheduling operation failed:', error.name);
    res.status(status).json({ success: false, error: { code: duplicate ? 'DUPLICATE' : error.code || 'SCHEDULING_ERROR',
      message: duplicate ? 'This group name or student assignment already exists for the term.' : status === 500 ? 'Unable to complete the scheduling operation.' : error.message,
      hint: error.hint || 'Refresh and retry. If the problem continues, ask the administrator to check the MongoDB connection and transaction support.' } });
  }
};
async function transaction(work) {
  const session = await mongoose.startSession();
  try { let result; await session.withTransaction(async () => { result = await work(session); }); return result; }
  finally { await session.endSession(); }
}
async function termById(id, session = null) {
  objectId(id, 'academic term');
  const term = await AcademicTerm.findById(id).session(session);
  requireRule(term, 'Academic term not found.', 404); return term;
}
// The template rules are split into three steps so the one-group loader below and the batched
// swap-destination lookup apply exactly the same checks in the same order.
function assertTemplateReady(template, selections) {
  requireRule(template.major && template.semester && template.groupNumber, 'This legacy template needs a major, semester and group number before use.', 409);
  requireRule(Array.isArray(selections) && selections.length > 0, 'Add at least one course to the template.');
}
function assertSelection(entry) {
  requireRule(entry && typeof entry === 'object', 'Each course selection needs an offering and slot IDs.');
  objectId(String(entry.courseOffering), 'course offering');
}
function courseFromSelection(template, entry, offering) {
  requireRule(offering && String(offering.academicTerm) === String(template.academicTerm), 'Choose offerings from the template term.');
  return selectCourseSlots(offering, entry.slotIds, template.major, template.semester, template.groupNumber);
}
async function templateCourses(template, selections, session = null) {
  assertTemplateReady(template, selections);
  const courses = [];
  for (const entry of selections) {
    assertSelection(entry);
    const offering = await CourseOffering.findById(entry.courseOffering).populate('course').session(session);
    courses.push(courseFromSelection(template, entry, offering));
  }
  assertCompleteCourses(courses); return courses;
}
// Same result as templateCourses, but from offerings that were already loaded in one query.
function templateCoursesFromLoaded(template, selections, offeringsById) {
  assertTemplateReady(template, selections);
  const courses = selections.map(entry => {
    assertSelection(entry);
    return courseFromSelection(template, entry, offeringsById.get(String(entry.courseOffering)));
  });
  assertCompleteCourses(courses); return courses;
}
async function assertCoversCurriculumCourses(template, courses, session = null) {
  const official = await Course.find({ curriculumPlacements: { $elemMatch: { semester: template.semester, scope: { $in: ['Common', template.major] } } } })
    .select('code curriculumTiming').session(session).lean();
  const required = official.filter(course => course.curriculumTiming !== 'Flexible');
  if (!required.length) return;
  const selectedCodes = new Set(courses.map(course => course.courseCode.trim().toUpperCase()));
  const missing = required.map(course => course.code.trim().toUpperCase()).filter(code => !selectedCodes.has(code));
  requireRule(!missing.length, `This schedule is missing official semester ${template.semester} courses: ${missing.join(', ')}.`, 409,
    'Prepare and open the missing course offerings, add their lecture/tutorial/lab slots, then include them in the schedule.');
}
async function templateValidationFromLoaded(template, selections, offeringsById) {
  try {
    const courses = templateCoursesFromLoaded(template, selections, offeringsById);
    await assertCoversCurriculumCourses(template, courses);
    return { assignable: true, validationIssues: [] };
  } catch (error) {
    if (error instanceof SchedulingError) return { assignable: false, validationIssues: [error.message] };
    throw error;
  }
}
const sameCourseSet = (left, right) => left.size === right.size && [...left].every(code => right.has(code));
async function assertSameCohortCourseSet(template, courses, session, excludedTemplateId = null) {
  const filter = { academicTerm: template.academicTerm, major: template.major, semester: template.semester };
  if (excludedTemplateId) filter._id = { $ne: excludedTemplateId };
  const peers = await ScheduleTemplate.find(filter).session(session);
  if (!peers.length) return;
  const peerEntries = await ScheduleTemplateOffering.find({ template: { $in: peers.map(peer => peer._id) } }).session(session);
  const offeringIds = [...new Set(peerEntries.map(entry => String(entry.courseOffering)))];
  const peerOfferings = offeringIds.length
    ? await CourseOffering.find({ _id: { $in: offeringIds } }).populate('course', 'code').session(session)
    : [];
  const codeByOffering = new Map(peerOfferings.map(offering => [String(offering._id), offering.course?.code?.trim().toUpperCase()]));
  const codesByTemplate = new Map(peers.map(peer => [String(peer._id), new Set()]));
  for (const entry of peerEntries) {
    const code = codeByOffering.get(String(entry.courseOffering));
    if (code) codesByTemplate.get(String(entry.template))?.add(code);
  }
  const currentCodes = new Set(courses.map(course => course.courseCode.trim().toUpperCase()));
  requireRule([...codesByTemplate.values()].every(peerCodes => sameCourseSet(currentCodes, peerCodes)),
    'Every group for the same major and semester must include the same courses.', 409,
    'Keep the course list identical across this cohort’s groups; only the selected sections and timetable should differ.');
}
const templateFields = body => {
  requireRule(body && typeof body === 'object', 'Send the template details.');
  requireRule(typeof body.name === 'string' && body.name.trim().length > 0 && body.name.length <= 100, 'Enter a group name of 1–100 characters.');
  requireRule(MAJORS.includes(body.major), `Choose one of these majors: ${MAJORS.join(', ')}.`);
  requireRule(Number.isInteger(body.semester) && body.semester >= 1 && body.semester <= 12, 'Choose a semester from 1 to 12.');
  const groupNumber = typeof body.groupNumber === 'string' ? body.groupNumber.trim() : '';
  requireRule(/^[1-9]\d*$/.test(groupNumber), 'Enter a positive whole number for the student group.', 400,
    'Use a number such as 3 without letters or leading zeros.');
  requireRule(body.description === undefined || typeof body.description === 'string', 'Description must be text.');
  requireRule(body.published === undefined || typeof body.published === 'boolean', 'Publication must be true or false.');
  return { name: body.name.trim(), description: body.description || '', major: body.major, semester: body.semester, groupNumber, published: body.published === true };
};
export const getSchedulingOptions = handler(async (req, res) => {
  const term = await termById(req.query.termId);
  res.json({ success: true, data: await CourseOffering.find({ academicTerm: term._id, status: 'Open' }).populate('course').lean() });
});
export const getCurriculumCourses = handler(async (req, res) => {
  const major = String(req.query.major || '');
  const semester = Number(req.query.semester);
  requireRule(MAJORS.includes(major), `Choose one of these majors: ${MAJORS.join(', ')}.`);
  requireRule(Number.isInteger(semester) && semester >= 1 && semester <= 10, 'Choose a curriculum semester from 1 to 10.');
  const courses = await Course.find({ curriculumPlacements: { $elemMatch: { semester, scope: { $in: ['Common', major] } } } })
    .select('code name creditHours contactHours prerequisites curriculumPlacements curriculumFlags curriculumTiming')
    .sort({ code: 1 }).lean();
  const term = await termById(req.query.termId);
  const offerings = courses.length ? await CourseOffering.find({ academicTerm: term._id, course: { $in: courses.map(course => course._id) } })
    .select('course status scheduleSlots eligibleMajors eligibleSemesters eligibleCohorts').lean() : [];
  const byCourse = new Map(offerings.map(offering => [String(offering.course), offering]));
  res.json({ success: true, data: courses.map(course => ({ ...course,
    requiredForSemester: course.curriculumTiming !== 'Flexible', offering: byCourse.get(String(course._id)) || null })) });
});
export const prepareCurriculumOfferings = handler(async (req, res) => {
  const { termId, major } = req.body || {};
  const semester = Number(req.body?.semester);
  requireRule(MAJORS.includes(major), `Choose one of these majors: ${MAJORS.join(', ')}.`);
  requireRule(Number.isInteger(semester) && semester >= 1 && semester <= 10, 'Choose a curriculum semester from 1 to 10.');
  const term = await termById(termId);
  const courses = await Course.find({ curriculumPlacements: { $elemMatch: { semester, scope: { $in: ['Common', major] } } } })
    .select('_id code curriculumPlacements').lean();
  requireRule(courses.length > 0, semester === 8
    ? 'The workbook identifies semester 8 for bachelor projects but provides no coded course entries to schedule.'
    : `No official curriculum courses are loaded for ${major} semester ${semester}. Import the workbook curriculum into the course catalog first.`, 409,
  'Use the official curriculum import; it stores course codes and contact hours without creating invented days, times or rooms.');
  const existing = new Set((await CourseOffering.find({ academicTerm: term._id, course: { $in: courses.map(course => course._id) } }).select('course').lean())
    .map(offering => String(offering.course)));
  const results = await Promise.all(courses.map(async course => {
    const cohortMap = new Map();
    for (const placement of course.curriculumPlacements) {
      const placementMajors = placement.scope === 'Common' ? MAJORS : [placement.scope];
      for (const placementMajor of placementMajors) cohortMap.set(`${placementMajor}:${placement.semester}`, { major: placementMajor, semester: placement.semester });
    }
    const eligibleCohorts = [...cohortMap.values()];
    try {
      const offering = await CourseOffering.findOneAndUpdate(
        { course: course._id, academicTerm: term._id },
        { $setOnInsert: { status: 'Draft', notes: 'Draft offering prepared from the official curriculum. Add verified capacity and actual timetable slots before opening.' },
          $addToSet: { eligibleCohorts: { $each: eligibleCohorts } } },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
      );
      return { course: course.code, created: !existing.has(String(course._id)), status: offering.status };
    } catch (error) {
      if (error.code !== 11000) throw error;
      const offering = await CourseOffering.findOne({ course: course._id, academicTerm: term._id }).select('status').lean();
      return { course: course.code, created: false, status: offering?.status || 'Existing' };
    }
  }));
  res.status(201).json({ success: true, data: { term: term.name, major, semester, courses: results, createdCount: results.filter(result => result.created).length } });
});
export const getSchedulingMajors = handler(async (_req, res) => {
  res.json({ success: true, data: MAJORS });
});
export const listTemplates = handler(async (req, res) => {
  const term = await termById(req.query.termId);
  const templates = await ScheduleTemplate.find({ academicTerm: term._id }).sort({ major: 1, semester: 1, groupNumber: 1 }).lean();
  const entries = await ScheduleTemplateOffering.find({ template: { $in: templates.map(t => t._id) } }).lean();
  const offeringIds = [...new Set(entries.map(entry => String(entry.courseOffering)).filter(value => /^[a-f\d]{24}$/i.test(value)))];
  const offerings = offeringIds.length ? await CourseOffering.find({ _id: { $in: offeringIds } }).populate('course').lean() : [];
  const offeringsById = new Map(offerings.map(offering => [String(offering._id), offering]));
  const assignmentCounts = templates.length ? await StudentSchedule.aggregate([
    { $match: { template: { $in: templates.map(t => t._id) } } },
    { $group: { _id: '$template', count: { $sum: 1 } } },
  ]) : [];
  const assignedByTemplate = new Map(assignmentCounts.map(item => [String(item._id), item.count]));
  const data = await Promise.all(templates.map(async t => {
    const templateEntries = entries.filter(e => String(e.template) === String(t._id));
    const validation = await templateValidationFromLoaded(t, templateEntries, offeringsById);
    return { ...t, ...validation,
      assignedCount: assignedByTemplate.get(String(t._id)) || 0,
      offerings: templateEntries,
    };
  }));
  res.json({ success: true, data });
});
export const getTemplate = handler(async (req, res) => {
  objectId(req.params.id, 'schedule');
  const template = await ScheduleTemplate.findById(req.params.id).lean();
  requireRule(template, 'Schedule not found.', 404, 'Return to the schedule list and choose an available schedule.');
  const entries = await ScheduleTemplateOffering.find({ template: template._id }).lean();
  const [offerings, assignedCount] = await Promise.all([
    CourseOffering.find({ _id: { $in: entries.map(entry => entry.courseOffering) } }).populate('course').lean(),
    StudentSchedule.countDocuments({ template: template._id }),
  ]);
  const byId = new Map(offerings.map(offering => [String(offering._id), offering]));
  res.json({ success: true, data: { ...template, assignedCount,
    offerings: entries.map(entry => ({ ...entry, offering: byId.get(String(entry.courseOffering)) || null })),
  } });
});
export const searchSchedulingStudents = handler(async (req, res) => {
  if (req.query.termId) await termById(req.query.termId);
  const role = req.user.role;
  const requestedType = String(req.query.type || '').trim();
  requireRule(!requestedType || ['Normal', 'Advising'].includes(requestedType), 'Choose Normal or Advising students.');
  let type = requestedType;
  if (role === 'ADVISOR') type = 'Advising';

  const filter = {};
  if (type) filter.type = type;
  else if (['COORDINATOR', 'ADMINISTRATOR'].includes(role)) filter.type = { $in: ['Normal', 'Advising'] };
  else throw new SchedulingError(403, 'Only staff can search student schedules.');

  let assignmentTemplate = null;
  if (req.query.templateId) {
    requireRule(role === 'COORDINATOR', 'Only Coordinators can use template assignment filters.', 403);
    objectId(req.query.templateId, 'template');
    const template = await ScheduleTemplate.findById(req.query.templateId).lean();
    requireRule(template, 'Template not found.', 404);
    assignmentTemplate = template;
    filter.type = 'Normal';
    filter.major = template.major;
    filter.semester = template.semester;
    filter.active = true;
    filter.accountStatus = 'ACTIVE';
  }
  const q = String(req.query.q || '').trim();
  if (q) {
    const matcher = new RegExp(escapeRegex(q), 'i');
    if (req.query.templateId || req.query.searchBy === 'studentId') filter.studentId = matcher;
    else filter.$or = [{ studentId: matcher }, { fullName: matcher }, { email: matcher }];
  }
  const students = await Student.find(filter).sort({ fullName: 1, studentId: 1 }).limit(20).select('studentId fullName email major semester type active accountStatus').lean();
  let assignmentFeedback = null;
  if (assignmentTemplate && q && !students.length) {
    const excluded = await Student.findOne({ studentId: q }).select('type major semester active accountStatus').lean();
    assignmentFeedback = excluded ? assignmentIssue(excluded, assignmentTemplate) : { message: 'No student has this ID.', hint: 'Check the complete student ID and try again.' };
  }
  let assignments = new Map();
  if (req.query.termId && students.length) {
    const records = await StudentSchedule.find({ academicTerm: req.query.termId, student: { $in: students.map(student => student._id) } }).select('student template groupNumber status').lean();
    assignments = new Map(records.map(record => [String(record.student), { templateId: record.template, groupNumber: record.groupNumber, status: record.status }]));
  }
  res.json({ success: true, data: { assignmentFeedback, students: students.map(student => ({
    id: student._id, studentId: student.studentId, fullName: student.fullName, email: student.email,
    major: student.major, semester: student.semester, type: student.type,
    active: student.active, accountStatus: student.accountStatus,
    assignment: assignments.get(String(student._id)) || null,
  })) } });
});
export const createTemplate = handler(async (req, res) => {
  const fields = templateFields(req.body); const term = await termById(req.body.academicTerm);
  const template = await transaction(async session => {
    const draft = { ...fields, academicTerm: term._id };
    const courses = await templateCourses(draft, req.body.offerings, session);
    await assertCoversCurriculumCourses(draft, courses, session);
    await assertSameCohortCourseSet(draft, courses, session);
    const [created] = await ScheduleTemplate.create([draft], { session });
    await ScheduleTemplateOffering.insertMany(req.body.offerings.map(e => ({ template: created._id, courseOffering: e.courseOffering, slotIds: e.slotIds })), { session });
    return created;
  });
  res.status(201).json({ success: true, data: template });
});
export const updateTemplate = handler(async (req, res) => {
  objectId(req.params.id, 'template'); const fields = templateFields(req.body);
  const updated = await transaction(async session => {
    const template = await ScheduleTemplate.findById(req.params.id).session(session);
    requireRule(template, 'Template not found.', 404);
    requireRule(Number.isInteger(req.body.revision) && req.body.revision === template.revision, 'This template changed. Reload it before saving.', 409);
    Object.assign(template, fields); template.revision += 1;
    const courses = await templateCourses(template, req.body.offerings, session);
    await assertCoversCurriculumCourses(template, courses, session);
    await assertSameCohortCourseSet(template, courses, session, template._id);
    await template.save({ session });
    await ScheduleTemplateOffering.deleteMany({ template: template._id }, { session });
    await ScheduleTemplateOffering.insertMany(req.body.offerings.map(e => ({ template: template._id, courseOffering: e.courseOffering, slotIds: e.slotIds })), { session });
    return template;
  });
  res.json({ success: true, data: updated });
});
// Seat updates and assignment changes share a transaction. Competing final-seat
// requests write the same offering, causing a conflict and a fresh validation.
async function moveSeats(oldCourses, newCourses, session) {
  const ids = [...new Set([...oldCourses, ...newCourses].map(c => String(c.offeringId)))].sort();
  for (const id of ids) {
    const offering = await CourseOffering.findById(id).session(session);
    requireRule(offering, 'An assigned offering is missing. Contact the administrator.', 409);
    const oldCourse = oldCourses.find(c => String(c.offeringId) === id), newCourse = newCourses.find(c => String(c.offeringId) === id);
    const count = (offering.enrolledCount || 0) + Number(Boolean(newCourse)) - Number(Boolean(oldCourse));
    requireRule(count >= 0 && count <= offering.capacity, 'The course has no remaining capacity or its counts need reconciliation.', 409);
    offering.enrolledCount = count;
    for (const slot of offering.scheduleSlots) {
      const used = c => c?.slots.some(s => String(s.slotId) === String(slot._id)) ? 1 : 0;
      const next = (slot.enrolledCount || 0) + used(newCourse) - used(oldCourse);
      requireRule(next >= 0 && next <= slot.capacity, `No available seat in ${slot.type} group ${slot.group}, or its counts need reconciliation.`, 409);
      slot.enrolledCount = next;
    }
    offering.markModified('scheduleSlots'); await offering.save({ session });
  }
}
const assign = reassign => handler(async (req, res) => {
  const { studentId, templateId, academicTermId } = req.body || {};
  requireRule(typeof studentId === 'string' && studentId.trim(), 'Enter a student ID.');
  objectId(templateId, 'template'); const term = await termById(academicTermId);
  const result = await transaction(async session => {
    const student = await Student.findOne({ studentId: studentId.trim() }).session(session);
    requireRule(student, 'Student not found.', 404, 'Check the complete student ID and try again.');
    const template = await ScheduleTemplate.findById(templateId).session(session);
    requireRule(template && template.published && String(template.academicTerm) === String(term._id), 'Choose a published template in this term.');
    const issue = assignmentIssue(student, template);
    requireRule(!issue, issue?.message, 409, issue?.hint);
    let record = await StudentSchedule.findOne({ student: student._id, academicTerm: term._id }).session(session);
    requireRule(reassign ? Boolean(record) : !record, reassign ? 'No assignment exists. Use Assign first.' : 'An assignment already exists. Use Reassign.', 409);
    requireRule(!record || (record.complete && record.courses.length > 0), 'The legacy assignment is incomplete, so seats cannot be moved safely.', 409,
      'Ask the administrator to reconcile its selected slots and capacity counts first.');
    const entries = await ScheduleTemplateOffering.find({ template: template._id }).session(session);
    const courses = await templateCourses(template, entries, session);
    await assertCoversCurriculumCourses(template, courses, session);
    await moveSeats(record?.courses || [], courses, session);
    template.revision += 1; await template.save({ session });
    if (!record) record = new StudentSchedule({ student: student._id, academicTerm: term._id });
    Object.assign(record, { template: template._id, groupNumber: template.groupNumber, courses, status: 'Processed', complete: true, validationIssues: [], processedAt: new Date() });
    await record.save({ session }); return scheduleView(student, term, record);
  });
  res.status(reassign ? 200 : 201).json({ success: true, data: result });
});
export const assignStudent = assign(false);
export const reassignStudent = assign(true);
async function readableSchedule(req, processedOnly = false) {
  const role = req.user.role, self = role.endsWith('_STUDENT');
  const term = await termById(req.query.termId);
  const student = req.params.studentId
    ? await Student.findOne({ studentId: req.params.studentId, ...(self ? { _id: req.user.id } : {}) })
    : await Student.findById(req.user.id);
  requireRule(student && (!self || String(student._id) === req.user.id), self ? 'You may view only your own schedule.' : 'Student not found.', self ? 403 : 404);
  requireRule(role !== 'ADVISOR' || student.type === 'Advising', 'Advisors can view schedules of Advising students only.', 403,
    'Search for an Advising student, or ask the Coordinator to open this student’s schedule.');
  const record = await StudentSchedule.findOne({ student: student._id, academicTerm: term._id });
  requireRule(record, self ? 'No schedule is available for this term.' : `${student.fullName} has no schedule for ${term.name} yet.`, 404,
    self ? 'Choose another term or contact the scheduling office.' : 'Choose another term, or ask the Coordinator to prepare this student’s schedule.');
  requireRule(canViewSchedule(role, student.type, record),
    self ? 'This schedule is not available for your account yet.' : 'Advisors can view schedules of Advising students only.',
    403, self ? 'Students can view a completed review-ready or processed schedule. Ask your advisor about its progress.'
      : 'Search for an Advising student, or ask the Coordinator to open this student’s schedule.');
  requireRule(!processedOnly || record.status === 'Processed', 'Only a processed schedule can be printed.', 409);
  if (self) { requireRule(record.courses?.length > 0, 'This assignment needs slot review before it can be displayed.', 409); assertCompleteCourses(record.courses); }
  const plainRecord = record.toObject ? record.toObject() : record;
  const missingCreditCodes = (plainRecord.courses || [])
    .filter(course => !(Number(course.creditHours) > 0))
    .flatMap(course => [String(course.courseCode || ''), String(course.courseCode || '').replace(/\s+/g, '')])
    .filter(Boolean);
  const catalogCourses = missingCreditCodes.length
    ? await Course.find({ code: { $in: [...new Set(missingCreditCodes.map(code => code.toUpperCase()))] } })
      .select('code creditHours contactHours').lean()
    : [];
  const normalizeCode = code => String(code || '').replace(/\s+/g, '').toUpperCase();
  const catalogByCode = new Map(catalogCourses.map(course => [normalizeCode(course.code), course]));
  const coursesWithWorkbookCredits = (plainRecord.courses || []).map(course => {
    if (Number(course.creditHours) > 0) return course;
    const catalog = catalogByCode.get(normalizeCode(course.courseCode));
    const catalogCredits = Number(catalog?.creditHours), workbookTotalHours = Number(catalog?.contactHours?.total);
    return { ...course, creditHours: Number.isFinite(catalogCredits) && catalogCredits > 0 ? catalogCredits
      : Number.isFinite(workbookTotalHours) && workbookTotalHours > 0 ? workbookTotalHours : null };
  });
  const viewRecord = { ...plainRecord, courses: coursesWithWorkbookCredits };
  const view = scheduleView(student, term, viewRecord);
  if (student.type === 'Advising') {
    // FR60 stores the project on the draft where it was planned. The chosen project term can be later,
    // so look up that plan when this term's readable schedule is opened.
    const projectRecord = id => String(id?._id ?? id ?? '') === String(term._id);
    const plan = projectRecord(plainRecord.bachelorProject?.academicTerm)
      ? plainRecord.bachelorProject
      : (await StudentSchedule.findOne({ student: student._id, 'bachelorProject.academicTerm': term._id }).lean())?.bachelorProject;
    if (plan && projectRecord(plan.academicTerm)) view.bachelorProject = {
      season: plan.season,
      academicTermName: plan.academicTermName || term.name,
      additionalCourses: (plan.additionalCourses || []).map(course => ({ courseCode: course.courseCode, courseName: course.courseName })),
    };
  }
  return { student, term, record, view };
}
export const getStudentWeeklySchedule = handler(async (req, res) => res.json({ success: true, data: (await readableSchedule(req)).view }));
export const getMySchedule = getStudentWeeklySchedule;
export const getMyProcessedSchedule = handler(async (req, res) => res.json({ success: true, data: (await readableSchedule(req, true)).view }));
export const getRegisteredCourses = handler(async (req, res) => {
  const { view } = await readableSchedule(req); res.json({ success: true, data: { registeredCourses: view.registeredCourses, totalCreditHours: view.totalCreditHours } });
});
export const getCourseDetails = handler(async (req, res) => {
  const { record } = await readableSchedule(req);
  const course = record.courses.find(c => c.courseCode.toUpperCase() === String(req.params.courseCode).toUpperCase());
  requireRule(course, 'This course is not registered in your schedule.', 404); res.json({ success: true, data: course });
});
export async function findSwapDestinationGroups(termId, record, session = null) {
  // Same term, published, and never the student's current group. The major is deliberately not part of
  // the rule: FR34 asks only for the same term and exactly the same registered course codes.
  const published = await ScheduleTemplate.find({ academicTerm: termId, published: true, _id: { $ne: record.template } }).sort({ groupNumber: 1 }).session(session);
  const candidates = published.filter(template => template.published && String(template.academicTerm) === String(termId)
    && String(template._id) !== String(record.template));
  // Three queries in total, however many groups the term has: the groups, all their course
  // selections, and all the offerings those selections point at.
  const selections = candidates.length ? await ScheduleTemplateOffering.find({ template: { $in: candidates.map(template => template._id) } }).session(session) : [];
  const selectionsByTemplate = new Map();
  for (const entry of selections) {
    const key = String(entry.template);
    if (!selectionsByTemplate.has(key)) selectionsByTemplate.set(key, []);
    selectionsByTemplate.get(key).push(entry);
  }
  const offeringIds = [...new Set(selections.map(entry => String(entry.courseOffering)).filter(value => /^[a-f\d]{24}$/i.test(value)))];
  const offerings = offeringIds.length ? await CourseOffering.find({ _id: { $in: offeringIds } }).populate('course').session(session) : [];
  const offeringsById = new Map(offerings.map(offering => [String(offering._id), offering]));
  const slotKey = list => list.flatMap(course => course.slots.map(slot => String(slot.slotId))).sort().join(',');
  const currentSlots = slotKey(record.courses);
  const groups = [];
  for (const template of candidates) {
    let courses;
    try { courses = templateCoursesFromLoaded(template, selectionsByTemplate.get(String(template._id)) || [], offeringsById); }
    catch (error) { if (error instanceof SchedulingError) continue; throw error; }
    // A different group can select exactly the student's current slots (for example a group of the
    // other major built from common courses). It stays eligible; the flag only lets the screen say so.
    if (sameSubjects(record.courses, courses)) groups.push({ templateId: template._id, name: template.name, groupNumber: template.groupNumber,
      sameTimetable: slotKey(courses) === currentSlots, courses });
  }
  return groups;
}

export const getSwapDestinationGroups = handler(async (req, res) => {
  const { student, term, record } = await readableSchedule(req, true);
  requireRule(student.type === 'Normal', 'Whole-schedule groups are available only to normal students.', 403);
  const currentTemplate = record.template ? await ScheduleTemplate.findById(record.template).select('name').lean() : null;
  const groups = (await findSwapDestinationGroups(term._id, record)).map(({ courses, ...group }) => ({ ...group,
    ...scheduleView(student, term, { courses, template: group.templateId, groupNumber: group.groupNumber, status: 'Published', complete: true }),
  }));
  res.json({ success: true, data: { eligibleDestinationGroups: groups, count: groups.length,
    academicTerm: { termId: term._id, name: term.name }, currentGroupNumber: record.groupNumber || '',
    currentGroup: record.groupNumber ? { templateId: record.template, name: currentTemplate?.name, groupNumber: record.groupNumber } : null,
    currentSchedule: scheduleView(student, term, record),
    registeredCourseCodes: [...new Set(record.courses.map(course => course.courseCode.trim().toUpperCase()))].sort(),
  } });
});
