import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { SchedulingError, assertCompleteCourses, canViewSchedule, requireRule, sameSubjects, scheduleView, selectCourseSlots } from '../services/schedulingRules.js';

const objectId = (value, name) => requireRule(typeof value === 'string' && /^[a-f\d]{24}$/i.test(value), `Choose a valid ${name}.`);
const swapHandler = fn => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    const duplicate = error.code === 11000;
    const status = error instanceof SchedulingError ? error.status : duplicate ? 409 : 500;
    if (status === 500) console.error('Schedule swap operation failed:', error.name);
    res.status(status).json({ success: false, error: {
      code: duplicate ? 'ACTIVE_SWAP_REQUEST_EXISTS' : error.code || 'SCHEDULE_SWAP_FAILED',
      message: duplicate ? 'You already have an open whole-schedule swap request.' : status === 500 ? 'Unable to complete the whole-schedule swap operation.' : error.message,
      hint: error.hint || 'Refresh the schedule and retry. If the problem continues, ask the Coordinator to review the term and schedule records.',
    } });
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
  requireRule(term, 'Academic term not found.', 404);
  return term;
}

async function currentStudentSchedule(studentId, termId, session = null) {
  objectId(String(studentId), 'student');
  const [student, term] = await Promise.all([
    Student.findById(studentId).session(session), termById(termId, session),
  ]);
  requireRule(student && student.type === 'Normal' && student.role === 'NORMAL_STUDENT', 'Whole-schedule swaps are available only to Normal Students.', 403);
  requireRule(student.active && student.accountStatus === 'ACTIVE', 'Your student account is not active for whole-schedule swaps.', 403);
  const record = await StudentSchedule.findOne({ student: student._id, academicTerm: term._id }).session(session);
  requireRule(record && canViewSchedule('NORMAL_STUDENT', 'Normal', record) && record.status === 'Processed',
    'A processed schedule is required before using whole-schedule swaps.', 409,
    'Ask the Coordinator to assign or process your standard schedule for this term.');
  requireRule(record.template && record.courses?.length, 'Your processed schedule is missing its standard group or selected courses.', 409,
    'Ask the Coordinator to reconcile the schedule assignment before starting a swap.');
  assertCompleteCourses(record.courses);
  return { student, term, record };
}

function templateCourses(template, entries, offeringsById) {
  requireRule(template.major && template.semester && template.groupNumber, 'This schedule group is missing its cohort details.', 409);
  requireRule(Array.isArray(entries) && entries.length > 0, 'This schedule group has no course selections.', 409);
  const courses = entries.map(entry => {
    const offering = offeringsById.get(String(entry.courseOffering));
    requireRule(offering && String(offering.academicTerm) === String(template.academicTerm), 'This schedule group points to an unavailable course offering.', 409);
    return selectCourseSlots(offering, (entry.slotIds || []).map(String), template.major, template.semester, template.groupNumber);
  });
  assertCompleteCourses(courses);
  return courses;
}

async function eligibleDestinationGroups(student, term, record, session = null) {
  const templates = await ScheduleTemplate.find({ academicTerm: term._id, published: true, _id: { $ne: record.template } })
    .sort({ groupNumber: 1, name: 1 }).session(session);
  if (!templates.length) return [];
  const entries = await ScheduleTemplateOffering.find({ template: { $in: templates.map(template => template._id) } }).session(session);
  const entriesByTemplate = new Map();
  for (const entry of entries) {
    const key = String(entry.template);
    if (!entriesByTemplate.has(key)) entriesByTemplate.set(key, []);
    entriesByTemplate.get(key).push(entry);
  }
  const offeringIds = [...new Set(entries.map(entry => String(entry.courseOffering)))];
  const offerings = offeringIds.length
    ? await CourseOffering.find({ _id: { $in: offeringIds } }).populate('course').session(session)
    : [];
  const offeringsById = new Map(offerings.map(offering => [String(offering._id), offering]));
  const currentSlots = record.courses.flatMap(course => (course.slots || []).map(slot => String(slot.slotId))).sort().join(',');
  const groups = [];
  for (const template of templates) {
    try {
      const courses = templateCourses(template, entriesByTemplate.get(String(template._id)) || [], offeringsById);
      if (!sameSubjects(record.courses, courses)) continue;
      groups.push({ templateId: template._id, name: template.name, groupNumber: template.groupNumber,
        sameTimetable: courses.flatMap(course => course.slots.map(slot => String(slot.slotId))).sort().join(',') === currentSlots,
        ...scheduleView(student, term, { courses, template: template._id, groupNumber: template.groupNumber, status: 'Published', complete: true }) });
    } catch (error) {
      if (error instanceof SchedulingError) continue;
      throw error;
    }
  }
  return groups;
}

function groupSnapshot(template) {
  return { templateId: template._id, name: template.name, groupNumber: template.groupNumber };
}

function plainCourses(courses = []) {
  return courses.map(course => {
    const value = { ...(course?.toObject ? course.toObject() : course) };
    delete value._id;
    return { ...value, slots: (value.slots || []).map(slot => {
      const slotValue = { ...(slot?.toObject ? slot.toObject() : slot) };
      delete slotValue._id;
      return slotValue;
    }) };
  });
}

function sameCourseOfferings(left = [], right = []) {
  const offeringsByCode = courses => new Map(courses.map(course => [String(course.courseCode || '').trim().toUpperCase(), String(course.offeringId)]));
  const a = offeringsByCode(left), b = offeringsByCode(right);
  return a.size === b.size && [...a].every(([code, offeringId]) => b.get(code) === offeringId);
}

function scheduleSnapshotView(courses = []) {
  const schedule = courses.flatMap(course => (course.slots || []).map(slot => ({
    ...(slot?.toObject ? slot.toObject() : slot), offeringId: course.offeringId,
    courseCode: course.courseCode, courseName: course.courseName,
  })));
  schedule.sort((a, b) => ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].indexOf(a.day)
    - ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].indexOf(b.day)
    || String(a.startTime).localeCompare(String(b.startTime)));
  const creditHoursKnown = courses.every(course => Number.isFinite(Number(course.creditHours)) && Number(course.creditHours) > 0);
  return {
    registeredCourses: courses.map(course => ({ courseCode: course.courseCode, courseName: course.courseName,
      creditHours: Number.isFinite(Number(course.creditHours)) && Number(course.creditHours) > 0 ? Number(course.creditHours) : null })),
    totalCreditHours: creditHoursKnown ? courses.reduce((total, course) => total + Number(course.creditHours), 0) : null,
    schedule,
    daysOff: ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].filter(day => !schedule.some(slot => slot.day === day)),
  };
}

async function expireOpenRequests({ requesterId = null, termId = null } = {}, session = null) {
  const filter = { status: 'Open' };
  if (requesterId) filter.requester = requesterId;
  if (termId) filter.academicTerm = termId;
  const requests = await ScheduleSwapRequest.find(filter).select('_id academicTerm').session(session);
  if (!requests.length) return;
  const terms = await AcademicTerm.find({ _id: { $in: [...new Set(requests.map(request => String(request.academicTerm)))] } })
    .select('_id swapDeadline').session(session);
  const deadlineByTerm = new Map(terms.map(term => [String(term._id), term.swapDeadline && new Date(term.swapDeadline).getTime()]));
  const now = Date.now();
  const expiredIds = requests.filter(request => {
    const deadline = deadlineByTerm.get(String(request.academicTerm));
    return Number.isFinite(deadline) && deadline <= now;
  }).map(request => request._id);
  if (expiredIds.length) {
    const options = session ? { session } : {};
    await ScheduleSwapRequest.updateMany({ _id: { $in: expiredIds }, status: 'Open' },
      { $set: { status: 'Expired', expiredAt: new Date(now) } }, options);
  }
}

function serializeRequest(request, termName = '') {
  return {
    requestId: String(request._id), status: request.status, createdAt: request.createdAt, updatedAt: request.updatedAt,
    academicTerm: { termId: String(request.academicTerm?._id || request.academicTerm), name: request.academicTerm?.name || termName },
    currentGroup: request.currentGroup, currentSchedule: scheduleSnapshotView(request.currentSchedule),
    desiredGroups: request.desiredGroups, completedByGroup: request.completedByGroup,
    completedAt: request.completedAt, withdrawnAt: request.withdrawnAt, expiredAt: request.expiredAt,
  };
}

export const getMySwapRequests = swapHandler(async (req, res) => {
  const termId = req.query.termId ? String(req.query.termId) : null;
  if (termId) await termById(termId);
  await expireOpenRequests({ requesterId: req.user.id, termId });
  const filter = { requester: req.user.id };
  if (termId) filter.academicTerm = termId;
  const requests = await ScheduleSwapRequest.find(filter).populate('academicTerm', 'name').sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: requests.map(request => serializeRequest(request)) });
});

export const createSwapRequest = swapHandler(async (req, res) => {
  const { termId, desiredTemplateIds } = req.body || {};
  objectId(termId, 'academic term');
  requireRule(Array.isArray(desiredTemplateIds) && desiredTemplateIds.length > 0, 'Select one or more eligible destination groups.');
  requireRule(desiredTemplateIds.every(id => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id))
    && new Set(desiredTemplateIds).size === desiredTemplateIds.length, 'Choose distinct, valid destination groups.');

  const created = await transaction(async session => {
    const { student, term, record } = await currentStudentSchedule(req.user.id, termId, session);
    requireRule(term.swapDeadline && new Date(term.swapDeadline).getTime() > Date.now(), 'The whole-schedule swap deadline has passed.', 409);
    await expireOpenRequests({ requesterId: student._id }, session);
    requireRule(!await ScheduleSwapRequest.exists({ requester: student._id, status: 'Open' }).session(session),
      'You already have an open whole-schedule swap request.', 409,
      'Withdraw your current open request or wait for it to be completed or expire before submitting another.');
    const currentTemplate = await ScheduleTemplate.findById(record.template).session(session);
    requireRule(currentTemplate && String(currentTemplate.academicTerm) === String(term._id), 'Your assigned schedule group is no longer available.', 409);
    const groups = await eligibleDestinationGroups(student, term, record, session);
    const byId = new Map(groups.map(group => [String(group.templateId), group]));
    requireRule(desiredTemplateIds.every(id => byId.has(id)), 'One or more selected groups are no longer eligible.', 409,
      'Refresh the eligible destination groups and select from the updated list.');
    const desiredGroups = desiredTemplateIds.map(id => {
      const group = byId.get(id);
      return { templateId: group.templateId, name: group.name, groupNumber: group.groupNumber };
    });
    const [request] = await ScheduleSwapRequest.create([{
      requester: student._id, academicTerm: term._id, requesterSchedule: record._id,
      currentGroup: groupSnapshot(currentTemplate), currentSchedule: plainCourses(record.courses), desiredGroups,
    }], { session });
    return request;
  });
  res.status(201).json({ success: true, data: { request: serializeRequest(created) } });
});

export const getEligibleOpenSwapRequests = swapHandler(async (req, res) => {
  const { student, term, record } = await currentStudentSchedule(req.user.id, req.query.termId);
  await expireOpenRequests({ termId: term._id });
  const requests = await ScheduleSwapRequest.find({ academicTerm: term._id, status: 'Open', 'desiredGroups.templateId': record.template })
    .sort({ createdAt: 1 }).lean();
  if (!requests.length) return res.json({ success: true, data: { requests: [], academicTerm: { termId: term._id, name: term.name } } });

  const requesterIds = [...new Set(requests.map(request => String(request.requester)).filter(id => id !== String(student._id)))];
  const [requesters, schedules] = await Promise.all([
    Student.find({ _id: { $in: requesterIds }, type: 'Normal', active: true, accountStatus: 'ACTIVE' }).select('_id').lean(),
    StudentSchedule.find({ student: { $in: requesterIds }, academicTerm: term._id, status: 'Processed', complete: true, validationIssues: { $size: 0 } }).lean(),
  ]);
  const requesterSet = new Set(requesters.map(requester => String(requester._id)));
  const scheduleByStudent = new Map(schedules.map(schedule => [String(schedule.student), schedule]));
  const eligible = [];
  for (const request of requests) {
    const requesterId = String(request.requester), source = scheduleByStudent.get(requesterId);
    if (!requesterSet.has(requesterId) || !source || !source.courses?.length) continue;
    if (String(source._id) !== String(request.requesterSchedule) || String(source.template) !== String(request.currentGroup.templateId)
      || String(source.groupNumber) !== String(request.currentGroup.groupNumber)) continue;
    try { assertCompleteCourses(source.courses); } catch { continue; }
    if (!sameSubjects(record.courses, source.courses) || !sameSubjects(request.currentSchedule, source.courses)) continue;
    eligible.push({ requestId: String(request._id), status: request.status, createdAt: request.createdAt,
      academicTerm: { termId: String(term._id), name: term.name }, currentGroup: request.currentGroup,
      currentSchedule: scheduleSnapshotView(plainCourses(source.courses)), desiredGroups: request.desiredGroups });
  }
  res.json({ success: true, data: { requests: eligible, academicTerm: { termId: term._id, name: term.name } } });
});

async function validateSwapSections(firstCourses, secondCourses, session) {
  // A whole-schedule exchange preserves aggregate enrollment in every course
  // and section: each student takes the other's place. Counter values therefore
  // stay unchanged, but every saved slot reference must still exist.
  const courses = [...firstCourses, ...secondCourses];
  const offeringIds = [...new Set(courses.map(course => String(course.offeringId)))];
  const offerings = await CourseOffering.find({ _id: { $in: offeringIds } }).session(session);
  const byId = new Map(offerings.map(offering => [String(offering._id), offering]));
  for (const course of courses) {
    const offering = byId.get(String(course.offeringId));
    requireRule(offering, `Course offering for ${course.courseCode} no longer exists.`, 409);
    for (const selected of course.slots || []) {
      requireRule(offering.scheduleSlots.id(String(selected.slotId)),
        `A selected section for ${course.courseCode} no longer exists.`, 409,
        'Ask the Coordinator to reconcile the course offering before completing this swap.');
    }
  }
}

export const completeSwapRequest = swapHandler(async (req, res) => {
  objectId(req.params.id, 'swap request');
  const { termId } = req.body || {};
  objectId(termId, 'academic term');
  const result = await transaction(async session => {
    const { student: completer, term, record: completerSchedule } = await currentStudentSchedule(req.user.id, termId, session);
    const request = await ScheduleSwapRequest.findById(req.params.id).session(session);
    requireRule(request && String(request.academicTerm) === String(term._id), 'Swap request not found for this term.', 404);
    requireRule(String(request.requester) !== String(completer._id), 'You cannot complete your own swap request.', 409);
    requireRule(request.status === 'Open', `This swap request is ${String(request.status || 'closed').toLowerCase()} and can no longer be completed.`, 409);
    if (term.swapDeadline && new Date(term.swapDeadline).getTime() <= Date.now()) {
      await ScheduleSwapRequest.updateOne({ _id: request._id, status: 'Open' }, { $set: { status: 'Expired', expiredAt: new Date() } }, { session });
      return { expired: true };
    }
    requireRule(request.desiredGroups.some(group => String(group.templateId) === String(completerSchedule.template)),
      'Your current group is not one of this request’s selected destinations.', 409);
    const requester = await Student.findOne({ _id: request.requester, type: 'Normal', active: true, accountStatus: 'ACTIVE' }).session(session);
    requireRule(requester, 'The requesting student is no longer active for schedule swaps.', 409);
    const requesterSchedule = await StudentSchedule.findOne({ _id: request.requesterSchedule, student: requester._id,
      academicTerm: term._id, status: 'Processed', complete: true, validationIssues: { $size: 0 } }).session(session);
    requireRule(requesterSchedule && String(requesterSchedule.template) === String(request.currentGroup.templateId)
      && String(requesterSchedule.groupNumber) === String(request.currentGroup.groupNumber),
    'The requester’s processed schedule changed after the request was submitted.', 409,
    'Ask the requester to withdraw this request and submit a new one from the current schedule.');
    requireRule(canViewSchedule('NORMAL_STUDENT', requester.type, requesterSchedule)
      && canViewSchedule('NORMAL_STUDENT', completer.type, completerSchedule), 'Both students must still have processed schedules.', 409);
    assertCompleteCourses(requesterSchedule.courses); assertCompleteCourses(completerSchedule.courses);
    requireRule(sameSubjects(requesterSchedule.courses, completerSchedule.courses)
      && sameSubjects(request.currentSchedule, requesterSchedule.courses),
    'The two processed schedules no longer have the same registered courses.', 409);
    requireRule(sameCourseOfferings(requesterSchedule.courses, completerSchedule.courses),
      'The students are not using the same course offerings for every registered course.', 409);
    const [requesterTemplate, completerTemplate] = await Promise.all([
      ScheduleTemplate.findById(requesterSchedule.template).session(session),
      ScheduleTemplate.findById(completerSchedule.template).session(session),
    ]);
    requireRule(requesterTemplate && completerTemplate
      && String(requesterTemplate.academicTerm) === String(term._id)
      && String(completerTemplate.academicTerm) === String(term._id), 'A student’s assigned schedule group is unavailable.', 409);

    const requesterCourses = plainCourses(requesterSchedule.courses), completerCourses = plainCourses(completerSchedule.courses);
    await validateSwapSections(requesterCourses, completerCourses, session);
    requesterSchedule.template = completerTemplate._id;
    requesterSchedule.groupNumber = completerTemplate.groupNumber;
    requesterSchedule.courses = completerCourses;
    requesterSchedule.processedAt = new Date();
    completerSchedule.template = requesterTemplate._id;
    completerSchedule.groupNumber = requesterTemplate.groupNumber;
    completerSchedule.courses = requesterCourses;
    completerSchedule.processedAt = new Date();
    await requesterSchedule.save({ session }); await completerSchedule.save({ session });

    const completed = await ScheduleSwapRequest.findOneAndUpdate({ _id: request._id, status: 'Open',
      'desiredGroups.templateId': completerTemplate._id },
    { $set: { status: 'Completed', completedBy: completer._id, completedByGroup: groupSnapshot(completerTemplate), completedAt: new Date() } },
    { new: true, session });
    requireRule(completed, 'Another student already completed or changed this request.', 409);
    return { completed: true, requesterGroup: groupSnapshot(requesterTemplate), completerGroup: groupSnapshot(completerTemplate) };
  });
  requireRule(!result.expired, 'The swap deadline has passed; this request is now expired.', 409);
  res.json({ success: true, data: { status: 'Completed', ...result } });
});

export const withdrawSwapRequest = swapHandler(async (req, res) => {
  objectId(req.params.id, 'swap request');
  const result = await transaction(async session => {
    const request = await ScheduleSwapRequest.findOne({ _id: req.params.id, requester: req.user.id }).session(session);
    requireRule(request, 'Your swap request was not found.', 404);
    if (request.status === 'Open') {
      const term = await termById(String(request.academicTerm), session);
      if (term.swapDeadline && new Date(term.swapDeadline).getTime() <= Date.now()) {
        await ScheduleSwapRequest.updateOne({ _id: request._id, requester: req.user.id, status: 'Open' },
          { $set: { status: 'Expired', expiredAt: new Date() } }, { session });
        return { expired: true };
      }
      const updated = await ScheduleSwapRequest.findOneAndUpdate({ _id: request._id, requester: req.user.id, status: 'Open' },
        { $set: { status: 'Withdrawn', withdrawnAt: new Date() } }, { new: true, session });
      requireRule(updated, 'Only your open swap request can be withdrawn.', 409);
      return { withdrawn: true };
    }
    requireRule(false, `A ${String(request.status).toLowerCase()} swap request cannot be withdrawn.`, 409);
  });
  requireRule(!result.expired, 'The swap deadline has passed; this request is now expired.', 409);
  res.json({ success: true, data: { status: 'Withdrawn' } });
});
