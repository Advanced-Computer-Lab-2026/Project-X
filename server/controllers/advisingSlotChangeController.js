import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import CourseOffering from '../models/CourseOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { SchedulingError, requireRule } from '../services/schedulingRules.js';

const MAX_PREFERENCE_LENGTH = 500;
const objectId = (value) => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);
const normalizeCode = (value = '') => String(value).replace(/\s+/g, '').toUpperCase();
const slotView = (slot) => slot ? ({
  slotId: String(slot.slotId ?? slot._id),
  type: slot.type,
  meetingNumber: slot.meetingNumber ?? 1,
  group: slot.group ?? 'All',
  day: slot.day ?? '',
  period: slot.period ?? null,
  startTime: slot.startTime ?? '',
  endTime: slot.endTime ?? '',
  location: slot.location ?? '',
}) : null;

const serializeRequest = (request) => ({
  id: String(request._id),
  term: request.academicTerm ? { id: String(request.academicTerm._id), name: request.academicTerm.name } : null,
  student: request.student ? {
    id: String(request.student._id),
    studentId: request.student.studentId,
    fullName: request.student.fullName,
    email: request.student.email,
    advisor: request.student.advisor ? {
      id: String(request.student.advisor._id),
      fullName: request.student.advisor.fullName,
      email: request.student.advisor.email,
    } : null,
  } : null,
  courseCode: request.courseCode,
  courseName: request.courseName,
  componentType: request.componentType,
  currentSlot: slotView(request.currentSlot),
  preferenceNote: request.preferenceNote || '',
  status: request.status,
  responseNote: request.responseNote || '',
  replacementSlot: slotView(request.replacementSlot),
  respondedAt: request.respondedAt ?? null,
  createdAt: request.createdAt,
  updatedAt: request.updatedAt,
});

const handle = (action, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    const duplicate = error?.code === 11000;
    const known = error instanceof SchedulingError;
    const status = duplicate ? 409 : known ? error.status : 500;
    if (status === 500) console.error(`Unable to ${action}: ${error.name}`);
    return res.status(status).json({ success: false, error: {
      code: duplicate ? 'SLOT_CHANGE_ALREADY_PENDING' : known ? 'SLOT_CHANGE_REQUEST_ERROR' : 'SERVER_ERROR',
      message: duplicate ? 'A pending request already exists for this assigned slot.'
        : known ? error.message : `We could not ${action}.`,
      hint: duplicate ? 'Open your slot-change request list to review or withdraw the existing request.'
        : known ? error.hint : 'Retry in a moment. If this continues, check the server connection to MongoDB.',
    } });
  }
};

function termIdFrom(req, body = false) {
  const id = body ? req.body?.termId : req.query?.termId;
  requireRule(objectId(id), 'Choose an academic term.', 400, 'Select the term that contains the schedule you want to change.');
  return id;
}

async function loadStudentTerm(studentId, termId) {
  const [student, term, schedule] = await Promise.all([
    Student.findById(studentId).select('_id studentId fullName email advisor type').lean(),
    AcademicTerm.findById(termId).select('_id name advisingDeadline').lean(),
    StudentSchedule.findOne({ student: studentId, academicTerm: termId }),
  ]);
  requireRule(student?.type === 'Advising', 'This account is not an advising student.', 403,
    'Sign in with the advising-student account that owns the schedule.');
  requireRule(term, 'Academic term not found.', 404, 'Refresh the terms list and choose an available term.');
  return { student, term, schedule };
}

function requestEligibility(schedule, term, now = new Date()) {
  if (!schedule) return { canRequest: false, reason: 'There is no schedule for this term yet.' };
  if (schedule.status !== 'Ready for Student Review' || !schedule.complete || schedule.validationIssues?.length) {
    return { canRequest: false, reason: 'Slot changes are available only while a complete schedule is Ready for Student Review.' };
  }
  if (!term.advisingDeadline || new Date(term.advisingDeadline).getTime() <= now.getTime()) {
    return { canRequest: false, reason: 'The advising deadline has passed; new slot-change requests are closed.' };
  }
  return { canRequest: true, reason: '' };
}

function populateRequest(query) {
  return query
    .populate('academicTerm', 'name')
    .populate({ path: 'student', select: 'studentId fullName email advisor', populate: { path: 'advisor', select: 'fullName email' } })
    .sort({ createdAt: -1 });
}

// FR41: student's own request history and current eligibility for this term.
export const getMySlotChangeRequests = handle('load your slot-change requests', async (req, res) => {
  const termId = termIdFrom(req);
  const { term, schedule } = await loadStudentTerm(req.auth.id, termId);
  const requests = await populateRequest(AdvisingSlotChangeRequest.find({ student: req.auth.id, academicTerm: termId }));
  const eligibility = requestEligibility(schedule, term);
  return res.json({ success: true, data: {
    requests: requests.map(serializeRequest),
    eligibility: { ...eligibility, advisingDeadline: term.advisingDeadline ?? null },
  } });
});

// FR40: submit a request against a slot in the student's review-ready schedule.
export const createMySlotChangeRequest = handle('submit the slot-change request', async (req, res) => {
  const termId = termIdFrom(req, true);
  const { student, term, schedule } = await loadStudentTerm(req.auth.id, termId);
  const eligibility = requestEligibility(schedule, term);
  requireRule(eligibility.canRequest, eligibility.reason, 409,
    'Requests require a complete schedule in Ready for Student Review status and an open advising deadline.');

  const { courseCode, componentType, currentSlotId } = req.body || {};
  const preferenceNote = req.body?.preferenceNote ?? '';
  requireRule(typeof courseCode === 'string' && courseCode.trim().length > 0 && courseCode.trim().length <= 30,
    'Choose a course from your schedule.', 400, 'Select one of the courses in your review-ready schedule.');
  requireRule(['Lecture', 'Tutorial', 'Lab'].includes(componentType), 'Choose a lecture, tutorial, or lab.', 400,
    'Select the component type of the slot you want changed.');
  requireRule(objectId(currentSlotId), 'Choose the currently assigned slot.', 400,
    'Select the exact meeting in your schedule that you want the Advisor to review.');
  requireRule(typeof preferenceNote === 'string' && preferenceNote.trim().length <= MAX_PREFERENCE_LENGTH,
    `The preference note must be ${MAX_PREFERENCE_LENGTH} characters or fewer.`, 400,
    'Shorten the note or leave it blank; it is optional.');

  const course = schedule.courses.find((item) => normalizeCode(item.courseCode) === normalizeCode(courseCode));
  requireRule(course, 'That course is not part of this schedule.', 400, 'Choose a course from the displayed schedule.');
  const currentSlot = course.slots.find((slot) => String(slot.slotId) === currentSlotId);
  requireRule(currentSlot, 'That slot is not assigned to the selected course.', 409,
    'Refresh your schedule; its assigned slots may have changed.');
  requireRule(currentSlot.type === componentType, 'The selected component does not match the assigned slot.', 400,
    'Choose the component type shown beside the selected slot.');

  const offering = await CourseOffering.findOne({ _id: course.offeringId, academicTerm: term._id }).select('scheduleSlots').lean();
  const offeredSlot = offering?.scheduleSlots?.find((slot) => String(slot._id) === currentSlotId);
  requireRule(offeredSlot, 'The selected slot is no longer in the course offering.', 409,
    'Refresh your schedule and contact your Advisor if the slot still appears there.');

  const currentSlotSnapshot = currentSlot.toObject ? currentSlot.toObject() : currentSlot;
  const request = await AdvisingSlotChangeRequest.create({
    student: student._id,
    academicTerm: term._id,
    schedule: schedule._id,
    offering: course.offeringId,
    courseCode: course.courseCode,
    courseName: course.courseName,
    componentType,
    currentSlotId: currentSlot.slotId,
    currentSlot: slotView(currentSlotSnapshot),
    preferenceNote: preferenceNote.trim(),
  });
  return res.status(201).json({ success: true, data: { request: serializeRequest(request) } });
});

// FR42: only the owner may withdraw a request while it is Pending.
export const withdrawMySlotChangeRequest = handle('withdraw the slot-change request', async (req, res) => {
  const id = req.params.requestId;
  requireRule(objectId(id), 'Choose a valid slot-change request.', 400, 'Refresh your request list and use its Withdraw button.');
  const existing = await AdvisingSlotChangeRequest.findOne({ _id: id, student: req.auth.id });
  requireRule(existing, 'Slot-change request not found.', 404, 'Refresh your request list; the request may belong to another account.');
  requireRule(existing.status === 'Pending', `This request is already ${String(existing.status).toLowerCase()} and cannot be withdrawn.`, 409,
    'Only a Pending request can be withdrawn.');
  const updated = await AdvisingSlotChangeRequest.findOneAndUpdate(
    { _id: id, student: req.auth.id, status: 'Pending' },
    { $set: { status: 'Withdrawn', withdrawnAt: new Date() } },
    { new: true },
  );
  requireRule(updated, 'The request changed while you were withdrawing it.', 409,
    'Refresh the list to see its latest status. Only Pending requests can be withdrawn.');
  return res.json({ success: true, data: { request: serializeRequest(updated) } });
});

// FR43: Advisors see only assigned students' requests; Coordinators see all.
const REQUEST_STATUSES = ['Pending', 'Approved', 'Rejected', 'Withdrawn'];
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const parseDate = (value, label, endOfDay = false) => {
  if (!value) return null;
  requireRule(/^\d{4}-\d{2}-\d{2}$/.test(value), `Choose a valid ${label} date.`, 400,
    'Use the date picker or enter a date in YYYY-MM-DD format.');
  const date = new Date(`${value}T00:00:00.000Z`);
  requireRule(!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value, `Choose a valid ${label} date.`, 400,
    'Use the date picker or enter a date in YYYY-MM-DD format.');
  if (endOfDay) date.setUTCDate(date.getUTCDate() + 1);
  return date;
};

// FR44–45: search and filter the requests visible to this staff member.
export const getAdvisingSlotChangeRequests = handle('load advising slot-change requests', async (req, res) => {
  const filter = {};
  let scopedStudentIds = null;
  if (req.auth.role === 'ADVISOR') {
    const assignedStudents = await Student.find({ type: 'Advising', advisor: req.auth.id }).select('_id').lean();
    const ids = assignedStudents.map((student) => student._id);
    if (!ids.length) return res.json({ success: true, data: { requests: [], count: 0 } });
    scopedStudentIds = ids;
  } else if (req.query?.advisorId) {
    requireRule(objectId(req.query.advisorId), 'Choose a valid Advisor.', 400,
      'Select an Advisor from the filter list.');
    const assignedStudents = await Student.find({ type: 'Advising', advisor: req.query.advisorId }).select('_id').lean();
    scopedStudentIds = assignedStudents.map((student) => student._id);
    if (!scopedStudentIds.length) return res.json({ success: true, data: { requests: [], count: 0 } });
  }

  if (req.query?.status) {
    requireRule(REQUEST_STATUSES.includes(req.query.status), 'Choose a valid request status.', 400,
      `Use one of: ${REQUEST_STATUSES.join(', ')}.`);
    filter.status = req.query.status;
  }
  if (req.query?.courseCode?.trim()) filter.courseCode = new RegExp(escapeRegex(req.query.courseCode.trim()), 'i');
  const from = parseDate(req.query?.submittedFrom, 'start', false);
  const to = parseDate(req.query?.submittedTo, 'end', true);
  requireRule(!from || !to || from < to, 'The submission date range is invalid.', 400,
    'Choose an end date on or after the start date.');
  if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) };

  const search = String(req.query?.q || '').trim().slice(0, 100);
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    const matches = await Student.find({ type: 'Advising', $or: [{ studentId: pattern }, { fullName: pattern }] }).select('_id').lean();
    let matchingIds = matches.map((student) => student._id);
    if (scopedStudentIds) {
      const scope = new Set(scopedStudentIds.map(String));
      matchingIds = matchingIds.filter((id) => scope.has(String(id)));
    }
    const searchOr = [{ courseCode: pattern }];
    if (matchingIds.length) searchOr.push({ student: { $in: matchingIds } });
    filter.$and = [...(filter.$and || []), { $or: searchOr }];
  }

  if (scopedStudentIds) {
    const existingStudentFilter = filter.student;
    if (existingStudentFilter?.$in) {
      const scope = new Set(scopedStudentIds.map(String));
      filter.student = { $in: existingStudentFilter.$in.filter((id) => scope.has(String(id))) };
    } else {
      filter.student = { $in: scopedStudentIds };
    }
  }
  if (req.query?.termId) {
    requireRule(objectId(req.query.termId), 'Choose a valid academic term.', 400,
      'Select an academic term from the term list.');
    filter.academicTerm = req.query.termId;
  }
  const requests = await populateRequest(AdvisingSlotChangeRequest.find(filter).limit(500));
  return res.json({ success: true, data: { requests: requests.map(serializeRequest), count: requests.length } });
});

