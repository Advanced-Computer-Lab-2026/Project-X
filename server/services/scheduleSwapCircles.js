import { createHash } from 'node:crypto';
import ScheduleSwapCircle from '../models/ScheduleSwapCircle.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import StudentSchedule from '../models/StudentSchedule.js';
import Student from '../models/Student.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import CourseOffering from '../models/CourseOffering.js';
import { SchedulingError, assertCompleteCourses, canViewSchedule, requireRule, sameSubjects, scheduleCourseView } from './schedulingRules.js';
import { plainCourses, sameCourseOfferings, swapDeadline, termById, transaction } from './scheduleSwapRules.js';
import { notifyStudentWorkflowTransition } from './studentWorkflowNotifications.js';

export const PENDING_CIRCLE = 'Awaiting confirmations';
const CONFIRMATION_WINDOW_MS = 10 * 60 * 1000;
const sameId = (a, b) => String(a) === String(b);
const wants = (request, other) => request.desiredGroups.some(group => sameId(group.templateId, other.currentGroup.templateId));

// Stable across Mongoose documents and lean queries, and independent of array order.
export function scheduleFingerprint(record) {
  const courses = (record.courses || []).map(course => ({
    offering: String(course.offeringId), code: course.courseCode.trim().toUpperCase(),
    name: course.courseName, credits: course.creditHours ?? null,
    slots: (course.slots || []).map(slot => [String(slot.slotId), slot.type, slot.meetingNumber ?? 1,
      slot.group || '', slot.day, slot.period, slot.startTime, slot.endTime, slot.location])
      .sort((a, b) => a[0].localeCompare(b[0])),
  })).sort((a, b) => a.code.localeCompare(b.code));
  return createHash('sha256').update(JSON.stringify([String(record.template), String(record.groupNumber), courses])).digest('hex');
}

export function findThreeWayMatch(requests, requesterId) {
  const first = requests.find(request => sameId(request.requester, requesterId));
  if (!first) return null;
  const byGroup = new Map();
  for (const request of requests) {
    const id = String(request.currentGroup.templateId);
    if (!byGroup.has(id)) byGroup.set(id, []);
    byGroup.get(id).push(request);
  }
  for (const desired of first.desiredGroups) {
    for (const second of byGroup.get(String(desired.templateId)) || []) {
      if (sameId(first.requester, second.requester)) continue;
      for (const next of second.desiredGroups) {
        for (const third of byGroup.get(String(next.templateId)) || []) {
          if (new Set([first, second, third].map(item => String(item.requester))).size !== 3) continue;
          if (new Set([first, second, third].map(item => String(item.currentGroup.templateId))).size !== 3) continue;
          if (wants(third, first)) return [first, second, third];
        }
      }
    }
  }
  return null;
}

export function serializeCircle(circle, viewerId) {
  const me = circle.participants.find(participant => sameId(participant.student, viewerId));
  requireRule(me, 'This swap circle is not available to your account.', 404);
  return {
    circleId: String(circle._id), academicTermId: String(circle.academicTerm), status: circle.status,
    createdAt: circle.createdAt, expiresAt: circle.expiresAt, completedAt: circle.completedAt,
    closedReason: circle.closedReason || '', acceptedCount: circle.participants.filter(item => item.acceptedAt).length,
    acceptedByYou: Boolean(me.acceptedAt), sourceGroup: me.sourceGroup, destinationGroup: me.destinationGroup,
    destinationSchedule: scheduleCourseView(me.destinationCourses),
    // The response deliberately contains only anonymous group movements.
    movements: circle.participants.map(participant => ({
      isYou: sameId(participant.student, viewerId), fromGroup: participant.sourceGroup.groupNumber,
      toGroup: participant.destinationGroup.groupNumber, accepted: Boolean(participant.acceptedAt),
    })),
  };
}

async function notifyCircle(circle, actorId, kind, session) {
  const completed = kind === 'COMPLETED';
  const proposed = kind === 'PROPOSED';
  for (const participant of circle.participants) {
    await notifyStudentWorkflowTransition({
      studentId: participant.student, studentType: 'Normal', actorId, actorRole: 'NORMAL_STUDENT',
      eventAction: `SWAP_CIRCLE_${kind}`, eventKey: `circle:${circle._id}:${kind.toLowerCase()}`,
      notificationType: `SWAP_CIRCLE_${kind}`,
      title: proposed ? 'A three-student swap circle is ready' : completed ? 'Your swap circle is complete' : 'Your swap circle has closed',
      message: proposed ? `Review your move from Group ${participant.sourceGroup.groupNumber} to Group ${participant.destinationGroup.groupNumber}. All three students must accept.`
        : completed ? `You moved to Group ${participant.destinationGroup.groupNumber}. View your updated timetable.` : circle.closedReason,
      relatedEntityId: circle._id, details: { circleId: String(circle._id), academicTermId: String(circle.academicTerm) }, session,
    });
  }
}

async function loadMemberRecords(requests, term, session) {
  // Use bulk reads in the same transaction, rather than a database round trip per student.
  const students = await Student.find({ _id: { $in: requests.map(item => item.requester) }, type: 'Normal', role: 'NORMAL_STUDENT', active: true, accountStatus: 'ACTIVE' }).session(session);
  const schedules = await StudentSchedule.find({ _id: { $in: requests.map(item => item.requesterSchedule) }, academicTerm: term._id }).session(session);
  const templates = await ScheduleTemplate.find({ _id: { $in: schedules.map(item => item.template).filter(Boolean) }, academicTerm: term._id }).session(session);
  const offerings = await CourseOffering.find({ _id: { $in: [...new Set(schedules.flatMap(item => item.courses.map(course => String(course.offeringId))))] }, academicTerm: term._id }).session(session);
  return { students: new Map(students.map(item => [String(item._id), item])),
    schedules: new Map(schedules.map(item => [String(item._id), item])),
    templates: new Set(templates.map(item => String(item._id))),
    offerings: new Map(offerings.map(item => [String(item._id), item])) };
}

function validateMember(request, term, records, circle = null) {
    requireRule(request.status === 'Open' && request.circleOptIn && sameId(request.academicTerm, term._id),
      'A participant’s request is no longer open for swap circles.', 409);
    requireRule(circle ? sameId(request.reservedCircle, circle._id) : !request.reservedCircle,
      'A participant has joined another swap circle.', 409);
    const student = records.students.get(String(request.requester));
    const schedule = records.schedules.get(String(request.requesterSchedule));
    requireRule(student && schedule && sameId(schedule.student, request.requester) && canViewSchedule('NORMAL_STUDENT', 'Normal', schedule),
      'All three students must have active accounts and complete processed schedules.', 409);
    assertCompleteCourses(schedule.courses);
    requireRule(sameId(schedule.template, request.currentGroup.templateId) && schedule.groupNumber === request.currentGroup.groupNumber,
      'A participant’s group changed after their request was submitted.', 409);
    const original = { template: request.currentGroup.templateId, groupNumber: request.currentGroup.groupNumber, courses: request.currentSchedule };
    requireRule(scheduleFingerprint(schedule) === scheduleFingerprint(original),
      'A participant’s timetable changed. A new request is needed.', 409);
    if (circle) {
      const participant = circle.participants.find(item => sameId(item.request, request._id));
      requireRule(participant && sameId(participant.student, student._id) && participant.fingerprint === scheduleFingerprint(schedule),
        'A timetable changed after this circle was proposed.', 409);
    }
    requireRule(records.templates.has(String(schedule.template)), 'A participant’s schedule group is unavailable.', 409);
    for (const course of schedule.courses) {
      const offering = records.offerings.get(String(course.offeringId));
      requireRule(offering && course.slots.every(slot => offering.scheduleSlots.id(slot.slotId)),
        'A timetable section is no longer available. Ask the Coordinator to review the schedule.', 409);
    }
    return { request, schedule };
}

async function validateMembers(requests, term, session, circle = null, records = null) {
  requireRule(requests.length === 3, 'One of the swap requests is no longer available.', 409);
  records ||= await loadMemberRecords(requests, term, session);
  const members = requests.map(request => validateMember(request, term, records, circle));
  requireRule(new Set(members.map(item => String(item.request.requester))).size === 3 &&
    new Set(members.map(item => String(item.schedule.template))).size === 3, 'A circle needs three students in different groups.', 409);
  for (const member of members) {
    requireRule(sameSubjects(members[0].schedule.courses, member.schedule.courses) &&
      sameCourseOfferings(members[0].schedule.courses, member.schedule.courses),
    'All students must have the same registered subjects and course offerings.', 409);
  }
  for (let index = 0; index < 3; index++) {
    const current = members[index], destination = members[(index + 1) % 3];
    requireRule(wants(current.request, destination.request), 'A destination is no longer requested by its recipient.', 409);
    if (circle) {
      const proposal = circle.participants[index];
      requireRule(sameId(proposal.destinationGroup.templateId, destination.schedule.template) &&
        scheduleFingerprint({ template: proposal.destinationGroup.templateId, groupNumber: proposal.destinationGroup.groupNumber, courses: proposal.destinationCourses }) ===
        scheduleFingerprint(destination.schedule), 'The proposed destination timetable changed.', 409);
    }
  }
  return members;
}

export async function closeCircle(circle, status, reason, actorId, session) {
  if (circle.status !== PENDING_CIRCLE) return;
  circle.status = status;
  circle.closedReason = reason;
  circle.revision += 1;
  await circle.save({ session });
  await ScheduleSwapRequest.updateMany({ reservedCircle: circle._id }, { $set: { reservedCircle: null } }, { session });
  await notifyCircle(circle, actorId, 'CLOSED', session);
}

export async function refreshCircle(circle, session) {
  if (circle.status !== PENDING_CIRCLE) return null;
  const term = await termById(String(circle.academicTerm), session);
  const actor = circle.participants[0].student;
  if (Date.now() >= new Date(circle.expiresAt).getTime() || Date.now() >= swapDeadline(term)) {
    await closeCircle(circle, 'Expired', 'The confirmation window or term swap deadline ended. Submit or find another circle while swaps are open.', actor, session);
    if (Date.now() >= swapDeadline(term)) {
      await ScheduleSwapRequest.updateMany({ _id: { $in: circle.participants.map(item => item.request) }, status: 'Open' },
        { $set: { status: 'Expired', expiredAt: new Date() } }, { session });
    }
    return null;
  }
  const requestRecords = await ScheduleSwapRequest.find({ _id: { $in: circle.participants.map(item => item.request) } }).session(session);
  const byId = new Map(requestRecords.map(item => [String(item._id), item]));
  const requests = circle.participants.map(item => byId.get(String(item.request))).filter(Boolean);
  try { return await validateMembers(requests, term, session, circle); }
  catch (error) {
    if (!(error instanceof SchedulingError)) throw error;
    await closeCircle(circle, 'Invalidated', error.message, actor, session);
    return null;
  }
}

export async function refreshReservedCircle(circleId) {
  if (!circleId) return;
  await transaction(async session => {
    const circle = await ScheduleSwapCircle.findById(circleId).session(session);
    if (circle) await refreshCircle(circle, session);
  });
}

export async function findCircleForStudent(studentId, termId) {
  await ScheduleSwapCircle.init();
  return transaction(async session => {
    const term = await termById(termId, session);
    requireRule(swapDeadline(term) > Date.now(), 'The term swap deadline has passed.', 409, 'Choose a term whose swap deadline is still open.');
    const mine = await ScheduleSwapRequest.findOne({ requester: studentId, academicTerm: term._id, status: 'Open' }).session(session);
    requireRule(mine?.circleOptIn, 'Enable swap circles on your open request first.', 409, 'Create a swap request or enable circles in My requests.');
    if (mine.reservedCircle) {
      const existing = await ScheduleSwapCircle.findById(mine.reservedCircle).session(session);
      if (existing) {
        await refreshCircle(existing, session);
        if (existing.status === PENDING_CIRCLE) return existing;
      }
    }
    // Clear expired/stale reservations before searching; each cleanup commits with this proposal.
    const pending = await ScheduleSwapCircle.find({ academicTerm: term._id, status: PENDING_CIRCLE }).session(session);
    for (const circle of pending) await refreshCircle(circle, session);
    const candidates = await ScheduleSwapRequest.find({ academicTerm: term._id, status: 'Open', circleOptIn: true, reservedCircle: null })
      .sort({ createdAt: 1, _id: 1 }).session(session);
    const records = await loadMemberRecords(candidates, term, session);
    const usable = [];
    for (const request of candidates) {
      if (!sameSubjects(mine.currentSchedule, request.currentSchedule) || !sameCourseOfferings(mine.currentSchedule, request.currentSchedule)) continue;
      try { validateMember(request, term, records); usable.push(request); }
      catch (error) {
        if (!(error instanceof SchedulingError) || sameId(request.requester, studentId)) throw error;
      }
    }
    const match = findThreeWayMatch(usable, studentId);
    if (!match) return null;
    const members = await validateMembers(match, term, session, null, records);
    requireRule(Date.now() < swapDeadline(term), 'The term swap deadline has passed.', 409);
    const expiresAt = new Date(Math.min(Date.now() + CONFIRMATION_WINDOW_MS, swapDeadline(term)));
    const [circle] = await ScheduleSwapCircle.create([{
      academicTerm: term._id, expiresAt,
      participants: members.map((member, index) => {
        const destination = members[(index + 1) % 3];
        return { student: member.request.requester, request: member.request._id, schedule: member.schedule._id,
          fingerprint: scheduleFingerprint(member.schedule), sourceGroup: member.request.currentGroup,
          destinationGroup: destination.request.currentGroup, destinationCourses: plainCourses(destination.schedule.courses) };
      }),
    }], { session });
    for (const member of members) {
      const claimed = await ScheduleSwapRequest.updateOne({ _id: member.request._id, status: 'Open', circleOptIn: true, reservedCircle: null },
        { $set: { reservedCircle: circle._id }, $inc: { circleRevision: 1 } }, { session });
      requireRule(claimed.matchedCount === 1, 'A request changed while finding your circle.', 409, 'Refresh and find a circle again.');
    }
    await notifyCircle(circle, studentId, 'PROPOSED', session);
    return circle;
  });
}

export async function decideCircle(studentId, circleId, action) {
  return transaction(async session => {
    const circle = await ScheduleSwapCircle.findOne({ _id: circleId, 'participants.student': studentId }).session(session);
    requireRule(circle, 'Swap circle not found for your account.', 404);
    const members = await refreshCircle(circle, session);
    if (circle.status !== PENDING_CIRCLE) return circle;
    const participant = circle.participants.find(item => sameId(item.student, studentId));
    if (action === 'decline') {
      await closeCircle(circle, 'Declined', 'A participant declined or left the circle. Your original request is available again.', studentId, session);
      return circle;
    }
    if (participant.acceptedAt) return circle;
    participant.acceptedAt = new Date();
    circle.revision += 1;
    if (circle.participants.every(item => item.acceptedAt)) {
      const term = await termById(String(circle.academicTerm), session);
      if (Date.now() >= new Date(circle.expiresAt).getTime() || Date.now() >= swapDeadline(term)) {
        await closeCircle(circle, 'Expired', 'The confirmation window ended before the exchange could complete.', studentId, session);
        return circle;
      }
      // Each destination is the next member's immutable, approved original timetable.
      for (const [index, member] of members.entries()) {
        const proposal = circle.participants[index];
        member.schedule.template = proposal.destinationGroup.templateId;
        member.schedule.groupNumber = proposal.destinationGroup.groupNumber;
        member.schedule.courses = proposal.destinationCourses;
        member.schedule.processedAt = new Date();
        await member.schedule.save({ session });
        const updated = await ScheduleSwapRequest.updateOne({ _id: member.request._id, status: 'Open', reservedCircle: circle._id },
          { $set: { status: 'Completed', reservedCircle: null, completedCircle: circle._id,
            completedByGroup: proposal.destinationGroup, completedAt: new Date() } }, { session });
        requireRule(updated.matchedCount === 1, 'A request changed before completion.', 409, 'Refresh your timetable and circle status.');
      }
      circle.status = 'Completed';
      circle.completedAt = new Date();
      await circle.save({ session });
      await notifyCircle(circle, studentId, 'COMPLETED', session);
    } else await circle.save({ session });
    return circle;
  });
}
