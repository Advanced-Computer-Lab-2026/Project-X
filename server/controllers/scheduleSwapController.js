import CourseOffering from '../models/CourseOffering.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { SchedulingError, assertCompleteCourses, canViewSchedule, requireRule, sameSubjects, scheduleCourseView } from '../services/schedulingRules.js';
import { findSwapDestinationGroups } from './schedulingController.js';
import { notifyStudentWorkflowTransition } from '../services/studentWorkflowNotifications.js';
import { expireOpenRequests } from '../services/scheduleSwapExpiry.js';
import ScheduleSwapCircle from '../models/ScheduleSwapCircle.js';
import { closeCircle, refreshReservedCircle } from '../services/scheduleSwapCircles.js';

import { objectId, swapHandler, transaction, termById, currentStudentSchedule, groupSnapshot, plainCourses, sameCourseOfferings, swapDeadline } from '../services/scheduleSwapRules.js';

function serializeRequest(request, viewerId, termName = '') {
  return {
    requestId: String(request._id), status: request.status, createdAt: request.createdAt, updatedAt: request.updatedAt,
    academicTerm: { termId: String(request.academicTerm?._id || request.academicTerm), name: request.academicTerm?.name || termName },
    submittedByViewer: String(request.requester) === String(viewerId),
    currentGroup: request.currentGroup, currentSchedule: scheduleCourseView(request.currentSchedule),
    desiredGroups: request.desiredGroups, completedByGroup: request.completedByGroup,
    completedAt: request.completedAt, withdrawnAt: request.withdrawnAt, expiredAt: request.expiredAt,
    circleOptIn: Boolean(request.circleOptIn), reservedCircle: request.reservedCircle ? String(request.reservedCircle) : null,
    completedCircle: request.completedCircle ? String(request.completedCircle) : null,
  };
}

export const getMySwapRequests = swapHandler(async (req, res) => {
  const termId = req.query.termId ? String(req.query.termId) : null;
  if (termId) await termById(termId);
  await expireOpenRequests({ requesterId: req.user.id, termId });
  const filter = { $or: [{ requester: req.user.id }, { completedBy: req.user.id, status: 'Completed' }] };
  if (termId) filter.academicTerm = termId;
  let requests = await ScheduleSwapRequest.find(filter).populate('academicTerm', 'name').sort({ updatedAt: -1 }).lean();
  for (const request of requests) if (request.reservedCircle) await refreshReservedCircle(request.reservedCircle);
  if (requests.some(request => request.reservedCircle)) requests = await ScheduleSwapRequest.find(filter).populate('academicTerm', 'name').sort({ updatedAt: -1 }).lean();
  res.json({ success: true, data: requests.map(request => serializeRequest(request, req.user.id)) });
});

export const createSwapRequest = swapHandler(async (req, res) => {
  const { termId, desiredTemplateIds, circleOptIn = false } = req.body || {};
  requireRule(typeof circleOptIn === 'boolean', 'Choose whether to participate in swap circles.');
  objectId(termId, 'academic term');
  requireRule(Array.isArray(desiredTemplateIds) && desiredTemplateIds.length > 0, 'Select one or more eligible destination groups.');
  requireRule(desiredTemplateIds.every(id => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id)), 'Choose valid destination groups.');
  const desiredIds = desiredTemplateIds.map(id => id.toLowerCase());
  requireRule(new Set(desiredIds).size === desiredIds.length, 'Choose distinct destination groups.');

  await ScheduleSwapRequest.init();
  // Persist expiry before opening the creation transaction so expired requests
  // release the unique open-request index entry even if submission fails.
  await expireOpenRequests({ requesterId: req.user.id });
  const created = await transaction(async session => {
    const { student, term, record } = await currentStudentSchedule(req.user.id, termId, session);
    const deadline = swapDeadline(term);
    requireRule(deadline > Date.now(), 'The whole-schedule swap deadline has passed.', 409, 'Choose a term whose swap deadline is still open.');
    requireRule(!await ScheduleSwapRequest.exists({ requester: student._id, status: 'Open' }).session(session),
      'You already have an open whole-schedule swap request.', 409,
      'Withdraw your current open request or wait for it to be completed or expire before submitting another.');
    const currentTemplate = await ScheduleTemplate.findById(record.template).session(session);
    requireRule(currentTemplate && String(currentTemplate.academicTerm) === String(term._id), 'Your assigned schedule group is no longer available.', 409);
    const groups = await findSwapDestinationGroups(term._id, record, session);
    const byId = new Map(groups.map(group => [String(group.templateId), group]));
    requireRule(desiredIds.every(id => byId.has(id)), 'One or more selected groups are no longer eligible.', 409,
      'Refresh the eligible destination groups and select from the updated list.');
    const desiredGroups = desiredIds.map(id => {
      const group = byId.get(id);
      return { templateId: group.templateId, name: group.name, groupNumber: group.groupNumber };
    });
    requireRule(deadline > Date.now(), 'The whole-schedule swap deadline has passed.', 409, 'Choose a term whose swap deadline is still open.');
    const [request] = await ScheduleSwapRequest.create([{
      requester: student._id, academicTerm: term._id, requesterSchedule: record._id,
      currentGroup: groupSnapshot(currentTemplate, record), currentSchedule: plainCourses(record.courses), desiredGroups, circleOptIn,
    }], { session });
    const destinationSchedules = await StudentSchedule.find({
      academicTerm: term._id, template: { $in: desiredGroups.map(group => group.templateId) },
      student: { $ne: student._id }, status: 'Processed', complete: true, validationIssues: { $size: 0 },
    }).session(session).lean();
    const eligibleIds = [...new Set(destinationSchedules.filter(candidate => {
      if (!candidate.courses?.length || !sameSubjects(record.courses, candidate.courses)
        || !sameCourseOfferings(record.courses, candidate.courses)) return false;
      try { assertCompleteCourses(candidate.courses); return true; }
      catch (error) { if (error instanceof SchedulingError) return false; throw error; }
    }).map(candidate => String(candidate.student)))];
    const eligibleStudents = eligibleIds.length
      ? await Student.find({ _id: { $in: eligibleIds }, type: 'Normal', role: 'NORMAL_STUDENT', active: true, accountStatus: 'ACTIVE' })
        .select('_id').session(session).lean()
      : [];
    for (const recipient of eligibleStudents) {
      await notifyStudentWorkflowTransition({
        studentId: recipient._id, studentType: 'Normal', actorId: student._id, actorRole: student.role,
        eventAction: 'WHOLE_SCHEDULE_SWAP_OPENED', eventKey: `swap:${request._id}:opened`,
        notificationType: 'WHOLE_SCHEDULE_SWAP_OPENED', title: 'A group swap is available',
        message: 'A whole-schedule group swap request is open for your current group.', relatedEntityId: request._id,
        details: { swapRequestId: String(request._id), academicTermId: String(term._id) }, session,
      });
    }
    return request;
  });
  res.status(201).json({ success: true, data: { request: serializeRequest(created, req.user.id) } });
});

export const getEligibleOpenSwapRequests = swapHandler(async (req, res) => {
  const { student, term, record } = await currentStudentSchedule(req.user.id, req.query.termId);
  await expireOpenRequests({ termId: term._id });
  const academicTerm = { termId: String(term._id), name: term.name };
  if (swapDeadline(term) <= Date.now()) return res.json({ success: true, data: { requests: [], academicTerm } });
  let requests = await ScheduleSwapRequest.find({ academicTerm: term._id, status: 'Open', 'desiredGroups.templateId': record.template })
    .sort({ createdAt: 1 }).lean();
  for (const request of requests) if (request.reservedCircle) await refreshReservedCircle(request.reservedCircle);
  if (requests.some(request => request.reservedCircle)) requests = await ScheduleSwapRequest.find({ academicTerm: term._id, status: 'Open', reservedCircle: null,
    'desiredGroups.templateId': record.template }).sort({ createdAt: 1 }).lean();
  requests = requests.filter(request => !request.reservedCircle);
  if (!requests.length) return res.json({ success: true, data: { requests: [], academicTerm } });

  const requesterIds = [...new Set(requests.map(request => String(request.requester)).filter(id => id !== String(student._id)))];
  const [requesters, schedules] = await Promise.all([
    Student.find({ _id: { $in: requesterIds }, type: 'Normal', role: 'NORMAL_STUDENT', active: true, accountStatus: 'ACTIVE' }).select('_id').lean(),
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
    try { assertCompleteCourses(source.courses); } catch (error) { if (error instanceof SchedulingError) continue; throw error; }
    if (!sameSubjects(record.courses, source.courses) || !sameSubjects(request.currentSchedule, source.courses)
      || !sameCourseOfferings(record.courses, source.courses)) continue;
    eligible.push({ requestId: String(request._id), status: request.status, createdAt: request.createdAt,
      academicTerm, currentGroup: request.currentGroup,
      currentSchedule: scheduleCourseView(plainCourses(source.courses)), desiredGroups: request.desiredGroups });
  }
  res.json({ success: true, data: { requests: eligible, academicTerm } });
});

async function validateSwapSections(firstCourses, secondCourses, termId, session) {
  // A whole-schedule exchange preserves aggregate enrollment in every course
  // and section: each student takes the other's place. Counter values therefore
  // stay unchanged, but every saved slot reference must still exist.
  const courses = [...firstCourses, ...secondCourses];
  const offeringIds = [...new Set(courses.map(course => String(course.offeringId)))];
  const offerings = await CourseOffering.find({ _id: { $in: offeringIds }, academicTerm: termId }).session(session);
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

async function expireRequest(request, session) {
  await ScheduleSwapRequest.updateOne({ _id: request._id, status: 'Open' },
    { $set: { status: 'Expired', expiredAt: new Date() } }, { session });
  return { expired: true };
}

export const completeSwapRequest = swapHandler(async (req, res) => {
  objectId(req.params.id, 'swap request');
  const { termId } = req.body || {};
  objectId(termId, 'academic term');
  // Release an expired proposal before direct completion begins.
  const before = await ScheduleSwapRequest.findById(req.params.id).select('reservedCircle');
  if (before?.reservedCircle) await refreshReservedCircle(before.reservedCircle);
  const ownBefore = await ScheduleSwapRequest.findOne({ requester: req.user.id, academicTerm: termId, status: 'Open' }).select('reservedCircle');
  if (ownBefore?.reservedCircle) await refreshReservedCircle(ownBefore.reservedCircle);
  const result = await transaction(async session => {
    const { student: completer, term, record: completerSchedule } = await currentStudentSchedule(req.user.id, termId, session);
    const request = await ScheduleSwapRequest.findById(req.params.id).session(session);
    requireRule(request && String(request.academicTerm) === String(term._id), 'Swap request not found for this term.', 404);
    requireRule(String(request.requester) !== String(completer._id), 'You cannot complete your own swap request.', 409);
    requireRule(request.status === 'Open', `This swap request is ${String(request.status || 'closed').toLowerCase()} and can no longer be completed.`, 409);
    requireRule(!request.reservedCircle, 'This request is reserved for a swap circle.', 409, 'Wait for the circle to close or ask its participant to leave it.');
    // Touch the completer's own request so a concurrent circle reservation conflicts
    // with this transaction and is revalidated on retry.
    const ownRequest = await ScheduleSwapRequest.findOne({ requester: req.user.id, academicTerm: term._id, status: 'Open' }).session(session);
    if (ownRequest && String(ownRequest.requester) === String(completer._id)) {
      const available = await ScheduleSwapRequest.findOneAndUpdate({ _id: ownRequest._id, status: 'Open', reservedCircle: null },
        { $inc: { circleRevision: 1 } }, { new: true, session });
      requireRule(available, 'You are participating in a swap circle.', 409, 'Open Swap circles and leave the circle before completing a direct swap.');
    }
    const deadline = swapDeadline(term);
    if (deadline <= Date.now()) return expireRequest(request, session);
    requireRule(request.desiredGroups.some(group => String(group.templateId) === String(completerSchedule.template)),
      'Your current group is not one of this request’s selected destinations.', 409);
    const requester = await Student.findOne({ _id: request.requester, type: 'Normal', role: 'NORMAL_STUDENT', active: true, accountStatus: 'ACTIVE' }).session(session);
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
    const requesterTemplate = await ScheduleTemplate.findById(requesterSchedule.template).session(session);
    const completerTemplate = await ScheduleTemplate.findById(completerSchedule.template).session(session);
    requireRule(requesterTemplate && completerTemplate
      && String(requesterTemplate.academicTerm) === String(term._id)
      && String(completerTemplate.academicTerm) === String(term._id), 'A student’s assigned schedule group is unavailable.', 409);

    const requesterCourses = plainCourses(requesterSchedule.courses), completerCourses = plainCourses(completerSchedule.courses);
    await validateSwapSections(requesterCourses, completerCourses, term._id, session);
    if (deadline <= Date.now()) return expireRequest(request, session);
    const requesterGroup = groupSnapshot(requesterTemplate, requesterSchedule);
    const completerGroup = groupSnapshot(completerTemplate, completerSchedule);
    requesterSchedule.template = completerTemplate._id;
    requesterSchedule.groupNumber = completerGroup.groupNumber;
    requesterSchedule.courses = completerCourses;
    requesterSchedule.processedAt = new Date();
    completerSchedule.template = requesterTemplate._id;
    completerSchedule.groupNumber = requesterGroup.groupNumber;
    completerSchedule.courses = requesterCourses;
    completerSchedule.processedAt = new Date();
    await requesterSchedule.save({ session }); await completerSchedule.save({ session });

    const completed = await ScheduleSwapRequest.findOneAndUpdate({ _id: request._id, status: 'Open', reservedCircle: null,
      'desiredGroups.templateId': completerTemplate._id },
    { $set: { status: 'Completed', completedBy: completer._id, completedByGroup: completerGroup, completedAt: new Date() } },
    { new: true, session });
    requireRule(completed, 'Another student already completed or changed this request.', 409);
    const recipients = [...new Set([String(requester._id), String(completer._id)])];
    for (const studentId of recipients) {
      await notifyStudentWorkflowTransition({
        studentId, studentType: 'Normal', actorId: completer._id, actorRole: completer.role,
        eventAction: 'WHOLE_SCHEDULE_SWAP_COMPLETED', eventKey: `swap:${request._id}:completed`,
        notificationType: 'WHOLE_SCHEDULE_SWAP_COMPLETED', title: 'Group swap completed',
        message: 'Your whole-schedule group swap has been completed.', relatedEntityId: request._id,
        details: { swapRequestId: String(request._id), academicTermId: String(term._id) }, session,
      });
    }
    return { completed: true, requesterGroup, completerGroup };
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
      if (request.reservedCircle) {
        const circle = await ScheduleSwapCircle.findById(request.reservedCircle).session(session);
        if (circle) await closeCircle(circle, 'Declined', 'A participant withdrew their request. The other requests are available again.', req.user.id, session);
      }
      const term = await termById(String(request.academicTerm), session);
      if (swapDeadline(term) <= Date.now()) return expireRequest(request, session);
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

export const updateCirclePreference = swapHandler(async (req, res) => {
  objectId(req.params.id, 'swap request');
  requireRule(typeof req.body?.circleOptIn === 'boolean', 'Choose whether to participate in swap circles.');
  const current = await ScheduleSwapRequest.findOne({ _id: req.params.id, requester: req.user.id }).select('reservedCircle academicTerm');
  requireRule(current, 'Your swap request was not found.', 404);
  if (current.reservedCircle) await refreshReservedCircle(current.reservedCircle);
  await expireOpenRequests({ requesterId: req.user.id, termId: current.academicTerm });
  const result = await transaction(async session => {
    const request = await ScheduleSwapRequest.findOne({ _id: req.params.id, requester: req.user.id }).session(session);
    requireRule(request?.status === 'Open', 'Only an open request can join swap circles.', 409);
    if (Boolean(request.circleOptIn) === req.body.circleOptIn) return request;
    if (request.reservedCircle) {
      const circle = await ScheduleSwapCircle.findById(request.reservedCircle).session(session);
      if (circle) await closeCircle(circle, 'Declined', 'A participant left swap circles. The original requests are available again.', req.user.id, session);
    }
    request.circleOptIn = req.body.circleOptIn;
    request.reservedCircle = null;
    await request.save({ session });
    return request;
  });
  res.json({ success: true, data: { request: serializeRequest(result, req.user.id) } });
});
