// Reqs 90-95: the ONE place where approved extra hours become usable.
//
// activateExtraHours runs inside the SAME transaction as the money step (wallet debit, confirmed gateway payment) or
// the confirmed deferral. It
//   1. marks the request Settled (paid) or Deferred (next installment),
//   2. adds every course of the request to the student's schedule for the term and LOCKS it
//      (courses[].extraHoursRequest = request id, so it can only leave through a refund or cancellation), and
//   3. re-derives Student.workflowStatus / blockingStep from the persisted schedule (never hardcodes the next status).
//
// REQ 102 (refund/cancel) must be able to undo this cleanly, so the effects are kept symmetrical and identifiable:
//   - settlementStatus/settledAt on the request  -> set back to Refunded/Cancelled,
//   - every schedule course with extraHoursRequest == request id -> pull it, release its slots and one offering seat
//     (addedCourses below are the ones this call took a seat for), then clear the lock,
//   - Student.workflowStatus -> re-derive with deriveScheduleWorkflow exactly as done here.
import StudentSchedule from '../models/StudentSchedule.js';
import CourseOffering from '../models/CourseOffering.js';
import Course from '../models/Course.js';
import Student from '../models/Student.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { normalizeCode } from './advisingAllowance.js';
import { deriveScheduleWorkflow, WORKFLOW_SCHEDULE_FIELDS } from './advisingStatus.js';
import { historyEntry, HISTORY_EVENTS } from './extraHoursStatus.js';
import { SettlementError, ACTIVATION_NOT_POSSIBLE, ACTIVATION_ADVISOR_HINT } from './extraHoursErrors.js';
import { advanceAdvisingWorkflowRevision } from './advisingWorkflowRevision.js';
import { reopenedScheduleVersion } from './scheduleVersion.js';
import { notifyStudentWorkflowTransition } from './studentWorkflowNotifications.js';

// Settlement statuses that still need a pay/defer decision.
export const OPEN_SETTLEMENT_STATUSES = ['Unsettled', 'Pending', 'Failed', 'Cancelled'];
// Stored workflow statuses this module may replace; anything else (Pending Approval, Processed, ...) is owned elsewhere.
const PAYMENT_OWNED_STATUSES = ['Awaiting Payment Choice', 'Deferred to Next Installment'];
const OVERWRITABLE_STATUSES = [...PAYMENT_OWNED_STATUSES, 'Not Started', 'Draft'];

// A Ready for Student Review schedule is accepted too: the new courses have no slots yet, so activation sends it back to
// Draft (history action "Reopened"). Without this a student whose schedule was marked ready could never pay or defer,
// and the Advisor could not reopen it either (only a Processed schedule can be reopened, and processing waits for the payment choice).
const ACTIVATABLE_SCHEDULE_STATUSES = ['Draft', 'Ready for Student Review'];
const REOPEN_REASON = 'Extra-hours courses were added after the student paid or deferred the charge. Assign their slots, then mark the schedule ready again.';

const withSession = (query, session) => (session ? query.session(session) : query);

const notPossible = (message, hint = ACTIVATION_ADVISOR_HINT) => new SettlementError(409, ACTIVATION_NOT_POSSIBLE, message, hint);

async function resolveCatalogueCourses(codes) {
  const exact = await Course.find({ code: { $in: codes } }).select('code name creditHours').lean();
  const byCode = new Map(exact.map((course) => [normalizeCode(course.code), course]));
  if (codes.every((code) => byCode.has(normalizeCode(code)))) return byCode;
  // The request may have been typed without the space ("CSEN401"); match on the normalized code.
  const all = await Course.find({}).select('code name creditHours').lean();
  for (const course of all) byCode.set(normalizeCode(course.code), course);
  return byCode;
}

// Throws SettlementError 409 ACTIVATION_NOT_POSSIBLE unless the hours could be activated right now:
// the schedule is absent, a Draft or Ready for Student Review, and every course has a published (Open) offering with a free seat.
// Run BEFORE taking any money, and again inside the transaction. Returns the plan activateExtraHours executes.
export async function assertCanActivate(request, { session = null } = {}) {
  const schedule = await withSession(StudentSchedule.findOne({ student: request.student, academicTerm: request.academicTerm }), session).lean();
  if (schedule && !ACTIVATABLE_SCHEDULE_STATUSES.includes(schedule.status)) {
    throw notPossible(
      `Your schedule for this term is "${schedule.status}", so the extra-hours courses cannot be added to it.`,
      ACTIVATION_ADVISOR_HINT,
    );
  }

  const items = request.courses || [];
  const catalogue = await resolveCatalogueCourses(items.map((item) => item.courseCode));
  const resolved = items.map((item) => ({ item, course: catalogue.get(normalizeCode(item.courseCode)) || null }));
  const missing = resolved.filter((entry) => !entry.course).map((entry) => entry.item.courseCode);
  if (missing.length) {
    throw notPossible(
      `${missing.join(', ')} could not be found in the course catalogue.`,
      'Ask your Advisor to check the extra-hours request, then pay again.',
    );
  }

  const offerings = await withSession(
    CourseOffering.find({ academicTerm: request.academicTerm, course: { $in: resolved.map((entry) => entry.course._id) } }),
    session,
  ).lean();
  const offeringByCourse = new Map(offerings.map((offering) => [String(offering.course), offering]));
  const inSchedule = new Map((schedule?.courses || []).map((entry) => [normalizeCode(entry.courseCode), entry]));

  const plan = resolved.map(({ item, course }) => {
    const offering = offeringByCourse.get(String(course._id)) || null;
    const existing = inSchedule.get(normalizeCode(course.code)) || null;
    if (!offering || offering.status !== 'Open') {
      throw notPossible(
        `${course.code} has no published offering in this term${offering ? ` (it is ${offering.status})` : ''}.`,
        `Ask the Administrator to publish an offering for ${course.code} in this term, then pay again.`,
      );
    }
    if (!existing && (offering.enrolledCount || 0) >= offering.capacity) {
      throw notPossible(
        `${course.code} has no remaining capacity in this term.`,
        `Ask the Administrator to raise the capacity of ${course.code}, then pay again.`,
      );
    }
    return { item, course, offering, existing };
  });
  return { schedule, plan };
}

async function takeSeat(offeringId, courseCode, session) {
  const offering = await CourseOffering.findOneAndUpdate(
    { _id: offeringId, status: 'Open', $expr: { $lt: ['$enrolledCount', '$capacity'] } },
    { $inc: { enrolledCount: 1 } },
    { new: true, session },
  ).lean();
  if (!offering) {
    throw notPossible(`${courseCode} has no remaining capacity, or its offering is no longer published.`, `Ask the Administrator to raise the capacity of ${courseCode} or publish it, then pay again.`);
  }
}

// Student.workflowStatus after the settlement. Derived from the schedule, never hardcoded, except the status the
// contract names for a confirmed deferral.
async function syncStudentWorkflow(request, schedule, { settlementStatus, deferredNote, session }) {
  const student = await withSession(Student.findById(request.student).select('workflowStatus blockingStep'), session).lean();
  if (!student || !OVERWRITABLE_STATUSES.includes(student.workflowStatus)) {
    // Activation still changes the schedule/readiness inputs even when this
    // module must leave a status owned by another workflow untouched.
    await advanceAdvisingWorkflowRevision(request.student, session);
    return null;
  }

  const otherOpen = await withSession(ExtraHoursRequest.countDocuments({
    student: request.student,
    academicTerm: request.academicTerm,
    coordinatorDecision: 'Approved',
    settlementStatus: { $in: OPEN_SETTLEMENT_STATUSES },
    _id: { $ne: request._id },
  }), session);

  let next;
  if (otherOpen > 0) {
    next = { workflowStatus: 'Awaiting Payment Choice', blockingStep: 'Choose how to settle the remaining approved extra-hours request' };
  } else if (settlementStatus === 'Deferred') {
    next = { workflowStatus: 'Deferred to Next Installment', blockingStep: deferredNote || 'Extra-hours payment is deferred to the next installment' };
  } else {
    // Paid: the request-owned value is cleared and the status comes from the schedule itself.
    const derived = await deriveScheduleWorkflow({ workflowStatus: 'Draft', blockingStep: '' }, schedule, session);
    next = { workflowStatus: derived.workflowStatus, blockingStep: derived.blockingStep };
  }
  await advanceAdvisingWorkflowRevision(request.student, session, next);
  return next;
}

// request: lean or document with student, academicTerm, courses, _id.
// opts: { session, settlementStatus: 'Settled'|'Deferred', settlementOption, now, actor: { id, role }, note, deferredNote }
export async function activateExtraHours(request, {
  session = null, settlementStatus = 'Settled', settlementOption, now = new Date(), actor = {}, note = '', deferredNote,
  notify = notifyStudentWorkflowTransition,
} = {}) {
  if (!['Settled', 'Deferred'].includes(settlementStatus)) {
    throw new SettlementError(500, 'INVALID_ACTIVATION_STATUS', 'Unsupported settlement status.', 'Contact support.');
  }
  const { schedule, plan } = await assertCanActivate(request, { session });

  const reopened = schedule?.status === 'Ready for Student Review';
  const locked = plan.filter((entry) => entry.existing);
  const added = plan.filter((entry) => !entry.existing);
  const newEntries = [];
  // Offerings are locked in id order so two payments at the same moment cannot deadlock.
  for (const entry of [...added].sort((a, b) => String(a.offering._id).localeCompare(String(b.offering._id)))) {
    await takeSeat(entry.offering._id, entry.course.code, session);
  }
  for (const entry of added) {
    newEntries.push({
      offeringId: entry.offering._id,
      courseCode: entry.course.code,
      courseName: entry.course.name || entry.item.courseName || entry.course.code,
      creditHours: entry.item.creditHours,
      slots: [],
      mandatory: false,
      extraHoursRequest: request._id,
    });
  }

  let scheduleId = schedule?._id;
  if (!schedule) {
    const [created] = await StudentSchedule.create([{
      student: request.student, academicTerm: request.academicTerm, status: 'Draft', template: null, groupNumber: '',
      complete: false, validationIssues: [], courses: newEntries,
    }], { session });
    scheduleId = created._id;
  } else {
    if (locked.length) {
      await StudentSchedule.updateOne(
        { _id: schedule._id, status: schedule.status },
        { $set: { 'courses.$[locked].extraHoursRequest': request._id } },
        { arrayFilters: [{ 'locked.courseCode': { $in: locked.map((entry) => entry.existing.courseCode) } }], session },
      );
    }
    if (newEntries.length) {
      const saved = await StudentSchedule.findOneAndUpdate(
        { _id: schedule._id, status: schedule.status, 'courses.courseCode': { $nin: newEntries.map((entry) => entry.courseCode) } },
        { $push: { courses: { $each: newEntries } } },
        { new: true, session },
      ).lean();
      if (!saved) throw notPossible('Your schedule changed while the extra-hours courses were being added.', 'Try again in a moment.');
    }
    if (reopened) {
      const scheduleVersion = reopenedScheduleVersion(schedule);
      const back = await StudentSchedule.updateOne(
        { _id: schedule._id, status: 'Ready for Student Review' },
        {
          $set: { status: 'Draft', complete: false, validationIssues: [] },
          $push: { workflowHistory: { action: 'Reopened', reason: REOPEN_REASON, byName: 'System', byRole: 'SYSTEM', ...(scheduleVersion ? { scheduleVersion } : {}), at: now } },
        },
        { session },
      );
      if (!back?.matchedCount) throw notPossible('Your schedule changed while the extra-hours courses were being added.', 'Try again in a moment.');
      await notify({
        studentId: request.student, studentType: 'Advising', actorId: actor.id || request.student, actorRole: actor.role || 'SYSTEM',
        eventAction: 'ADVISING_SCHEDULE_REOPENED',
        eventKey: `schedule:${schedule._id}:extra-hours-reopened:${request._id}`,
        notificationType: 'ADVISING_SCHEDULE_REOPENED', title: 'Your advising schedule was reopened',
        message: 'Your advising schedule returned to Draft because extra-hours courses were activated. Assign their slots and submit the schedule for review again.',
        relatedEntityId: schedule._id,
        details: { scheduleId: String(schedule._id), requestId: String(request._id), trigger: 'EXTRA_HOURS_ACTIVATION', scheduleVersion: scheduleVersion ?? null },
        session,
      });
    }
  }

  const event = settlementStatus === 'Settled' ? HISTORY_EVENTS.PAID : HISTORY_EVENTS.DEFERRED;
  const update = await ExtraHoursRequest.updateOne(
    { _id: request._id, coordinatorDecision: 'Approved', settlementStatus: { $nin: ['Settled', 'Deferred', 'Refunded'] } },
    {
      $set: { settlementStatus, settledAt: now, ...(settlementOption ? { settlementOption } : {}) },
      $push: { statusHistory: historyEntry(event, { actorId: actor.id, actorRole: actor.role, note, at: now }) },
    },
    { session },
  );
  if (!update?.matchedCount) {
    throw new SettlementError(409, 'ALREADY_SETTLED', 'This extra-hours request has already been paid or deferred.', 'Open your receipt or confirmation instead of paying again.');
  }

  const scheduleAfter = await withSession(StudentSchedule.findOne({ _id: scheduleId }).select(WORKFLOW_SCHEDULE_FIELDS), session).lean();
  const workflow = await syncStudentWorkflow(request, scheduleAfter, { settlementStatus, deferredNote, session });

  return {
    scheduleId,
    lockedCourses: locked.map((entry) => entry.course.code),
    addedCourses: added.map((entry) => entry.course.code),
    scheduleReopened: reopened,
    workflow,
  };
}

// Req 102: symmetrical reversal of activateExtraHours.
// Pulls every schedule course locked to `request._id`, releases its slots and offering seat,
// marks ExtraHoursRequest as Refunded or Cancelled with reversal history, and re-derives Student.workflowStatus.
export async function revokeExtraHours(request, {
  session = null,
  settlementStatus = 'Refunded',
  now = new Date(),
  actor = {},
  note = '',
} = {}) {
  if (!['Refunded', 'Cancelled'].includes(settlementStatus)) {
    throw new SettlementError(500, 'INVALID_REVERSAL_STATUS', 'Unsupported reversal status.', 'Contact support.');
  }

  const schedule = await withSession(
    StudentSchedule.findOne({ student: request.student, academicTerm: request.academicTerm }),
    session,
  );

  if (schedule && schedule.status !== 'Draft') {
    throw new SettlementError(
      409,
      'SCHEDULE_NOT_DRAFT',
      `The student's schedule for this term is "${schedule.status}", so its extra-hours courses cannot be removed automatically.`,
      'Reopen the student schedule to Draft first, then retry the refund or cancellation.',
    );
  }

  const removedCourses = [];
  if (schedule) {
    const lockedEntries = (schedule.courses || []).filter(
      (entry) => entry.extraHoursRequest && String(entry.extraHoursRequest) === String(request._id),
    );

    for (const entry of lockedEntries) {
      removedCourses.push(entry.courseCode);
      if (entry.offeringId) {
        const offering = await withSession(CourseOffering.findById(entry.offeringId), session);
        if (offering) {
          offering.enrolledCount = Math.max(0, (offering.enrolledCount || 0) - 1);
          for (const assigned of entry.slots || []) {
            const slot = offering.scheduleSlots?.id?.(assigned.slotId);
            if (slot) slot.enrolledCount = Math.max(0, (slot.enrolledCount || 0) - 1);
          }
          await offering.save({ session });
        }
      }
    }

    if (lockedEntries.length > 0) {
      await StudentSchedule.updateOne(
        { _id: schedule._id, status: 'Draft' },
        { $pull: { courses: { extraHoursRequest: request._id } } },
        { session },
      );
    }
  }

  const event = settlementStatus === 'Refunded' ? HISTORY_EVENTS.REFUNDED : HISTORY_EVENTS.CANCELLED;
  await ExtraHoursRequest.updateOne(
    { _id: request._id },
    {
      $set: { settlementStatus },
      $push: { statusHistory: historyEntry(event, { actorId: actor.id, actorRole: actor.role, note, at: now }) },
    },
    { session },
  );

  let workflow = null;
  const student = await withSession(Student.findById(request.student).select('workflowStatus blockingStep'), session).lean();
  if (student && OVERWRITABLE_STATUSES.includes(student.workflowStatus)) {
    const otherOpen = await withSession(ExtraHoursRequest.countDocuments({
      student: request.student,
      academicTerm: request.academicTerm,
      coordinatorDecision: 'Approved',
      settlementStatus: { $in: OPEN_SETTLEMENT_STATUSES },
      _id: { $ne: request._id },
    }), session);

    if (otherOpen > 0) {
      workflow = { workflowStatus: 'Awaiting Payment Choice', blockingStep: 'Choose how to settle the remaining approved extra-hours request' };
    } else {
      const scheduleAfter = schedule
        ? await withSession(StudentSchedule.findOne({ _id: schedule._id }).select(WORKFLOW_SCHEDULE_FIELDS), session).lean()
        : null;
      const derived = await deriveScheduleWorkflow({ workflowStatus: 'Draft', blockingStep: '' }, scheduleAfter);
      workflow = { workflowStatus: derived.workflowStatus, blockingStep: derived.blockingStep };
    }
  }

  // Any successful reversal changes the authoritative inputs used by schedule
  // readiness, even when the displayed status is unchanged or is owned by
  // another workflow. Write the shared fence exactly once in this transaction.
  await advanceAdvisingWorkflowRevision(request.student, session, workflow);

  return { removedCourses, workflow };
}
