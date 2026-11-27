import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import CourseOffering from '../models/CourseOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import User from '../models/User.js';
import { ACCOUNT_STATUS, ROLES } from '../constants/identity.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { createNotification } from '../services/notificationService.js';
import { notifyStudentWorkflowTransition } from '../services/studentWorkflowNotifications.js';
import { advanceAdvisingWorkflowRevision } from '../services/advisingWorkflowRevision.js';
import { SchedulingError, requireRule, assertNoClashes, isDeadlinePassed } from '../services/schedulingRules.js';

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

const activeAdvisorFilter = {
  role: ROLES.ADVISOR,
  accountStatus: ACCOUNT_STATUS.ACTIVE,
  $or: [{ advisingStatus: 'ACTIVE' }, { advisingStatus: { $exists: false } }],
};

function transactionUnavailable(error) {
  return error?.code === 20 || error?.codeName === 'IllegalOperation' ||
    /transaction numbers are only allowed|transactions are not supported|replica set|sessions are not supported/i.test(error?.message || '');
}

async function withSlotChangeNotificationTransaction(work) {
  let session;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    if (transactionUnavailable(error)) {
      throw new SchedulingError(503,
        'The slot-change action was not saved because MongoDB transactions are unavailable.',
        'Use a replica-set MongoDB deployment, then retry the action.');
    }
    if (error?.hasErrorLabel?.('UnknownTransactionCommitResult')) {
      throw new SchedulingError(503,
        'The database could not confirm whether the slot-change action was saved.',
        'Refresh the request list before trying again.');
    }
    throw error;
  } finally {
    if (session) {
      try { await session.endSession(); } catch { /* A completed action is not changed by session cleanup. */ }
    }
  }
}

async function recordSlotChangeEvent({ session, studentId, request, action }) {
  await advanceAdvisingWorkflowRevision(studentId, session);
  const [event] = await ActivityEvent.create([{
    targetType: 'Student',
    targetId: studentId,
    action,
    actorId: studentId,
    actorRole: ROLES.ADVISING_STUDENT,
    details: {
      requestId: request._id,
      courseCode: request.courseCode,
      componentType: request.componentType,
      currentSlotId: request.currentSlotId,
    },
  }], { session });

  // Resolve ownership at the moment this action commits. A missing or inactive
  // advisor does not prevent the valid student action from succeeding.
  const student = await Student.findOne({ _id: studentId, type: 'Advising' })
    .select('_id advisor').session(session).lean();
  const advisor = student?.advisor
    ? await User.findOne({ _id: student.advisor, ...activeAdvisorFilter })
      .select('_id').session(session).lean()
    : null;
  if (!advisor) return event;

  const submitted = action === 'SLOT_CHANGE_REQUEST_SUBMITTED';
  await createNotification({
    recipientId: advisor._id,
    recipientModel: 'User',
    type: submitted ? 'ADVISING_SLOT_CHANGE_SUBMITTED' : 'ADVISING_SLOT_CHANGE_WITHDRAWN',
    title: submitted ? 'Slot-change request submitted' : 'Slot-change request withdrawn',
    message: submitted
      ? `An assigned student submitted a slot-change request for ${request.courseCode} (${request.componentType}). Review it in Slot Change Requests.`
      : `An assigned student withdrew a slot-change request for ${request.courseCode} (${request.componentType}). Review it in Slot Change Requests.`,
    relatedEntityId: studentId,
    sourceEventId: event._id,
  }, { session });
  const receipt = await ActivityEvent.updateOne({ _id: event._id }, { $set: { notificationStatus: 'SENT' } }, { session });
  if (receipt.matchedCount !== 1) throw new Error('Slot-change notification event was not updated.');
  return event;
}

const serializeRequest = (request) => ({
  id: String(request._id),
  term: request.academicTerm ? {
    id: String(request.academicTerm._id),
    name: request.academicTerm.name,
    advisingDeadline: request.academicTerm.advisingDeadline ?? null,
  } : null,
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
  respondedBy: request.respondedBy ? {
    id: String(request.respondedBy._id),
    fullName: request.respondedBy.fullName,
    email: request.respondedBy.email,
    role: request.respondedBy.role,
  } : null,
  respondedAt: request.respondedAt ?? null,
  withdrawnAt: request.withdrawnAt ?? null,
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
  if (!term.advisingDeadline || isDeadlinePassed(term.advisingDeadline, now)) {
    return { canRequest: false, reason: 'The advising deadline has passed; new slot-change requests are closed.' };
  }
  return { canRequest: true, reason: '' };
}

function populateRequest(query) {
  return query
    .populate('academicTerm', 'name advisingDeadline')
    .populate({ path: 'student', select: 'studentId fullName email advisor', populate: { path: 'advisor', select: 'fullName email' } })
    .populate('respondedBy', 'fullName email role')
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

  const request = await withSlotChangeNotificationTransaction(async (session) => {
    const currentSchedule = await StudentSchedule.findById(schedule._id).session(session);
    const currentEligibility = requestEligibility(currentSchedule, term);
    requireRule(currentEligibility.canRequest, currentEligibility.reason, 409,
      'Requests require a complete schedule in Ready for Student Review status and an open advising deadline.');
    const currentCourse = currentSchedule.courses.find((item) => normalizeCode(item.courseCode) === normalizeCode(courseCode));
    const currentAssignedSlot = currentCourse?.slots.find((slot) => String(slot.slotId) === currentSlotId);
    requireRule(currentCourse && currentAssignedSlot && currentAssignedSlot.type === componentType,
      'The assigned slot changed while the request was being submitted.', 409,
      'Refresh your schedule and choose the current assigned slot again.');
    const currentSlotSnapshot = currentAssignedSlot.toObject ? currentAssignedSlot.toObject() : currentAssignedSlot;
    const [created] = await AdvisingSlotChangeRequest.create([{
      student: student._id,
      academicTerm: term._id,
      schedule: currentSchedule._id,
      offering: currentCourse.offeringId,
      courseCode: currentCourse.courseCode,
      courseName: currentCourse.courseName,
      componentType,
      currentSlotId: currentSlot.slotId,
      currentSlot: slotView(currentSlotSnapshot),
      preferenceNote: preferenceNote.trim(),
    }], { session });
    await recordSlotChangeEvent({ session, studentId: student._id, request: created, action: 'SLOT_CHANGE_REQUEST_SUBMITTED' });
    return created;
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
  const updated = await withSlotChangeNotificationTransaction(async (session) => {
    const withdrawn = await AdvisingSlotChangeRequest.findOneAndUpdate(
      { _id: id, student: req.auth.id, status: 'Pending' },
      { $set: { status: 'Withdrawn', withdrawnAt: new Date() } },
      { new: true, session },
    );
    requireRule(withdrawn, 'The request changed while you were withdrawing it.', 409,
      'Refresh the list to see its latest status. Only Pending requests can be withdrawn.');
    await recordSlotChangeEvent({ session, studentId: req.auth.id, request: withdrawn, action: 'SLOT_CHANGE_REQUEST_WITHDRAWN' });
    return withdrawn;
  });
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

// FR46: Advisor or Coordinator selects an advising-student slot-change request to view its details.
export const getAdvisingSlotChangeRequestById = handle('load slot-change request details', async (req, res) => {
  const { requestId } = req.params;
  requireRule(objectId(requestId), 'Choose a valid slot-change request.', 400,
    'Select a slot-change request from the search or filter results to view its details.');

  const request = await populateRequest(AdvisingSlotChangeRequest.findById(requestId));
  requireRule(request, 'Slot-change request not found.', 404,
    'Refresh the list; the requested record may no longer exist or belongs to another account.');

  if (req.auth.role === 'ADVISOR') {
    const assignedAdvisorId = request.student?.advisor?._id
      ? String(request.student.advisor._id)
      : String(request.student?.advisor || '');
    requireRule(assignedAdvisorId === String(req.auth.id),
      'You are not authorized to view this request.', 403,
      'Advisors can only view slot-change requests submitted by their assigned students.');
  }

  return res.json({ success: true, data: { request: serializeRequest(request) } });
});

const clashMessage = (candidate, others) => {
  for (const other of others) {
    try {
      assertNoClashes([other, candidate]);
    } catch (error) {
      return error.message;
    }
  }
  return '';
};

// FR47: compare the student's current slot with available alternatives, remaining seats and timetable clashes.
export const getSlotChangeAlternatives = handle('load slot alternatives', async (req, res) => {
  const { requestId } = req.params;
  requireRule(objectId(requestId), 'Choose a valid slot-change request.', 400,
    'Select a slot-change request to view its available alternatives.');

  const request = await populateRequest(AdvisingSlotChangeRequest.findById(requestId));
  requireRule(request, 'Slot-change request not found.', 404,
    'Refresh the request list; the request may have been removed.');

  if (req.auth.role === 'ADVISOR') {
    const assignedAdvisorId = request.student?.advisor?._id
      ? String(request.student.advisor._id)
      : String(request.student?.advisor || '');
    requireRule(assignedAdvisorId === String(req.auth.id),
      'You are not authorized to view alternatives for this request.', 403,
      'Advisors can only view requests of their assigned students.');
  }

  const schedule = await StudentSchedule.findById(request.schedule);
  requireRule(schedule, 'Student schedule not found.', 404,
    'The schedule for this request could not be found.');

  const offering = await CourseOffering.findById(request.offering).lean();
  requireRule(offering, 'Course offering not found.', 404,
    'The offering for this course could not be found.');

  // Other assigned slots in the student's schedule, excluding the slot being changed
  const otherSlots = (schedule.courses || []).flatMap((c) =>
    (c.slots || [])
      .filter((s) => String(s.slotId) !== String(request.currentSlotId))
      .map((s) => ({
        slotId: s.slotId,
        courseCode: c.courseCode,
        type: s.type,
        meetingNumber: s.meetingNumber ?? 1,
        day: s.day,
        period: s.period,
        startTime: s.startTime,
        endTime: s.endTime,
        location: s.location,
      }))
  );

  const targetMeetingNumber = request.currentSlot?.meetingNumber ?? 1;
  const allOfferingSlots = offering.scheduleSlots || [];

  // Find current slot in offering for accurate live seat count
  const currentOfferingSlot = allOfferingSlots.find((s) => String(s._id) === String(request.currentSlotId));
  const currentSlotDetails = {
    ...slotView(request.currentSlot),
    capacity: currentOfferingSlot?.capacity ?? 0,
    enrolledCount: currentOfferingSlot?.enrolledCount ?? 0,
    remainingSeats: Math.max(0, (currentOfferingSlot?.capacity ?? 0) - (currentOfferingSlot?.enrolledCount ?? 0)),
    instructor: currentOfferingSlot?.instructor || '',
  };

  // Filter alternatives for the same component type & meeting number, excluding the current slot
  const alternatives = allOfferingSlots
    .filter((s) =>
      s.type === request.componentType &&
      (s.meetingNumber ?? 1) === targetMeetingNumber &&
      String(s._id) !== String(request.currentSlotId)
    )
    .map((slot) => {
      const capacity = slot.capacity || 0;
      const enrolledCount = slot.enrolledCount || 0;
      const remainingSeats = Math.max(0, capacity - enrolledCount);
      const hasSeats = remainingSeats > 0;
      const candidate = {
        slotId: slot._id,
        courseCode: request.courseCode,
        type: slot.type,
        meetingNumber: slot.meetingNumber ?? 1,
        day: slot.day,
        period: slot.period,
        startTime: slot.startTime,
        endTime: slot.endTime,
        location: slot.location,
      };
      const clashReason = clashMessage(candidate, otherSlots);
      const hasClash = Boolean(clashReason);
      return {
        slotId: String(slot._id),
        type: slot.type,
        meetingNumber: slot.meetingNumber ?? 1,
        group: slot.group ?? 'All',
        day: slot.day,
        period: slot.period ?? null,
        startTime: slot.startTime,
        endTime: slot.endTime,
        location: slot.location || '',
        instructor: slot.instructor || '',
        capacity,
        enrolledCount,
        remainingSeats,
        hasSeats,
        hasClash,
        clashReason,
        canSelect: hasSeats && !hasClash,
      };
    });

  return res.json({
    success: true,
    data: {
      requestId: String(request._id),
      courseCode: request.courseCode,
      courseName: request.courseName,
      componentType: request.componentType,
      currentSlot: currentSlotDetails,
      alternatives,
    },
  });
});

// FR48: approve or reject an advising-student slot-change request and provide an optional response note.
export const decideSlotChangeRequest = handle('decide slot-change request', async (req, res) => {
  const { requestId } = req.params;
  requireRule(objectId(requestId), 'Choose a valid slot-change request.', 400,
    'Select a slot-change request to record a decision.');

  const { action, replacementSlotId, responseNote } = req.body || {};
  requireRule(['approve', 'reject'].includes(action), 'Choose an action: approve or reject.', 400,
    'Specify whether you want to approve or reject this request.');

  if (responseNote !== undefined && responseNote !== null) {
    requireRule(typeof responseNote === 'string' && responseNote.trim().length <= 1000,
      'The response note must be 1000 characters or fewer.', 400,
      'Shorten the response note.');
  }

  const request = await populateRequest(AdvisingSlotChangeRequest.findById(requestId));
  requireRule(request, 'Slot-change request not found.', 404,
    'Refresh the request list; the request may have been removed.');
  requireRule(request.status === 'Pending', `This request is already ${request.status.toLowerCase()} and cannot be decided.`, 409,
    'Only a Pending request can be approved or rejected.');

  if (req.auth.role === 'ADVISOR') {
    const assignedAdvisorId = request.student?.advisor?._id
      ? String(request.student.advisor._id)
      : String(request.student?.advisor || '');
    requireRule(assignedAdvisorId === String(req.auth.id),
      'You are not authorized to decide this request.', 403,
      'Advisors can only decide slot-change requests for their assigned students.');
  }

  if (action === 'reject') {
    await withSlotChangeNotificationTransaction(async (session) => {
      const pending = await AdvisingSlotChangeRequest.findOneAndUpdate(
        { _id: requestId, status: 'Pending' },
        { $set: { status: 'Rejected', responseNote: (responseNote || '').trim(), respondedBy: req.auth.id, respondedAt: new Date() } },
        { new: true, session, runValidators: true },
      );
      requireRule(pending, 'This request has already been resolved or withdrawn.', 409,
        'Refresh the list to see its latest status.');
      await advanceAdvisingWorkflowRevision(pending.student, session);
      await notifyStudentWorkflowTransition({
        studentId: pending.student, studentType: 'Advising', actorId: req.auth.id, actorRole: req.auth.role,
        eventAction: 'ADVISING_SLOT_CHANGE_REJECTED', eventKey: `slot-change:${pending._id}:rejected`,
        notificationType: 'ADVISING_SLOT_CHANGE_REJECTED', title: 'Slot-change request declined',
        message: `Your slot-change request for ${pending.courseCode} was declined.`, relatedEntityId: pending._id,
        details: { requestId: String(pending._id), courseCode: pending.courseCode, componentType: pending.componentType }, session,
      });
    });
    const updated = await populateRequest(AdvisingSlotChangeRequest.findById(requestId));
    return res.json({ success: true, data: { request: serializeRequest(updated) } });
  }

  // Approve action
  requireRule(objectId(replacementSlotId), 'Choose a replacement slot.', 400,
    'Select an alternative slot to replace the currently assigned meeting.');

  const updatedRequest = await withSlotChangeNotificationTransaction(async (session) => {
    const reqDoc = await AdvisingSlotChangeRequest.findById(requestId).session(session);
    requireRule(reqDoc && reqDoc.status === 'Pending', 'This request has already been resolved or withdrawn.', 409,
      'Refresh the list to see its latest status.');

    const schedule = await StudentSchedule.findById(reqDoc.schedule).session(session);
    requireRule(schedule, 'The student schedule no longer exists.', 404,
      'The student schedule associated with this request could not be found.');

    const course = schedule.courses.find((item) => normalizeCode(item.courseCode) === normalizeCode(reqDoc.courseCode));
    requireRule(course, `${reqDoc.courseCode} is no longer in this schedule.`, 409,
      'The course was removed from the student schedule.');

    const assignedSlot = course.slots.find((slot) => String(slot.slotId) === String(reqDoc.currentSlotId));
    requireRule(assignedSlot, 'The currently assigned slot is no longer in the schedule.', 409,
      'Refresh the schedule; the slot may have already been changed.');

    const offering = await CourseOffering.findById(course.offeringId).session(session);
    requireRule(offering && offering.status === 'Open', 'The course offering is not published.', 409,
      'Only open, published offerings permit slot changes.');

    const newSlot = offering.scheduleSlots.id(replacementSlotId);
    requireRule(newSlot, 'The selected replacement slot does not exist in this course offering.', 409,
      'Refresh the alternatives list and choose an offered slot.');
    requireRule(newSlot.type === reqDoc.componentType, 'The selected replacement slot is not the same component type.', 400,
      'Choose a slot that matches the requested component type.');
    requireRule((newSlot.meetingNumber ?? 1) === (reqDoc.currentSlot?.meetingNumber ?? 1), 'The selected slot meeting number does not match.', 400,
      'Choose a slot that matches the same meeting number.');
    requireRule((newSlot.enrolledCount || 0) < newSlot.capacity,
      `${newSlot.type} Group ${newSlot.group} has no remaining seats.`, 409,
      'Choose an alternative slot that has remaining capacity.');

    // Clash detection against student's other assigned slots
    const otherSlots = (schedule.courses || []).flatMap((c) =>
      (c.slots || [])
        .filter((s) => String(s.slotId) !== String(reqDoc.currentSlotId))
        .map((s) => ({
          slotId: s.slotId,
          courseCode: c.courseCode,
          type: s.type,
          meetingNumber: s.meetingNumber ?? 1,
          day: s.day,
          period: s.period,
          startTime: s.startTime,
          endTime: s.endTime,
          location: s.location,
        }))
    );

    const candidate = {
      slotId: newSlot._id,
      courseCode: course.courseCode,
      type: newSlot.type,
      meetingNumber: newSlot.meetingNumber ?? 1,
      day: newSlot.day,
      period: newSlot.period,
      startTime: newSlot.startTime,
      endTime: newSlot.endTime,
      location: newSlot.location,
    };
    const clash = clashMessage(candidate, otherSlots);
    requireRule(!clash, clash, 409, 'Choose an alternative slot that does not clash with the student schedule.');

    // Move seat counts in offering
    const oldSlot = offering.scheduleSlots.id(reqDoc.currentSlotId);
    if (oldSlot) oldSlot.enrolledCount = Math.max(0, (oldSlot.enrolledCount || 0) - 1);
    newSlot.enrolledCount = (newSlot.enrolledCount || 0) + 1;
    await offering.save({ session });

    // Replace slot in student schedule
    const replacementSnapshot = {
      slotId: newSlot._id,
      type: newSlot.type,
      meetingNumber: newSlot.meetingNumber ?? 1,
      group: newSlot.group,
      day: newSlot.day,
      period: newSlot.period,
      startTime: newSlot.startTime,
      endTime: newSlot.endTime,
      location: newSlot.location,
    };
    assignedSlot.set(replacementSnapshot);
    await schedule.save({ session });

    // Update request record
    const approved = await AdvisingSlotChangeRequest.findOneAndUpdate(
      { _id: requestId, status: 'Pending' },
      { $set: {
        status: 'Approved', replacementSlot: slotView(replacementSnapshot),
        responseNote: (responseNote || '').trim(), respondedBy: req.auth.id, respondedAt: new Date(),
      } },
      { new: true, session, runValidators: true },
    );
    requireRule(approved, 'This request has already been resolved or withdrawn.', 409,
      'Refresh the list to see its latest status.');
    await advanceAdvisingWorkflowRevision(approved.student, session);
    await notifyStudentWorkflowTransition({
      studentId: approved.student, studentType: 'Advising', actorId: req.auth.id, actorRole: req.auth.role,
      eventAction: 'ADVISING_SLOT_CHANGE_APPROVED', eventKey: `slot-change:${approved._id}:approved`,
      notificationType: 'ADVISING_SLOT_CHANGE_APPROVED', title: 'Slot-change request approved',
      message: `Your slot-change request for ${approved.courseCode} was approved.`, relatedEntityId: approved._id,
      details: { requestId: String(approved._id), courseCode: approved.courseCode, componentType: approved.componentType }, session,
    });
    return approved;
  });

  const populated = await populateRequest(AdvisingSlotChangeRequest.findById(updatedRequest._id));
  return res.json({ success: true, data: { request: serializeRequest(populated) } });
});

