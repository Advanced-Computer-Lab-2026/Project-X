import mongoose from 'mongoose';
import { Student } from '../models/Student.js';
import { User } from '../models/User.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { ACCOUNT_STATUS, ROLES } from '../constants/identity.js';
import { createNotification } from './notificationService.js';

const activeAdvisor = {
  role: ROLES.ADVISOR,
  accountStatus: ACCOUNT_STATUS.ACTIVE,
  $or: [{ advisingStatus: 'ACTIVE' }, { advisingStatus: { $exists: false } }],
};

export class AdvisorAssignmentError extends Error {
  constructor(status, code, message, hint) {
    super(message);
    this.name = 'AdvisorAssignmentError';
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

const idOf = (value) => value ? String(value).toLowerCase() : '';
const asObjectId = (value) => value ? new mongoose.Types.ObjectId(value) : null;
const failure = (status, code, message, hint) => new AdvisorAssignmentError(status, code, message, hint);

const notificationFor = (student, advisor, eventId) => ({
  recipientId: advisor._id,
  recipientModel: 'User',
  type: 'ADVISOR_STUDENT_ASSIGNED',
  title: 'Student assigned to you',
  message: `${student.fullName || 'A student'} has been assigned to your advising caseload.`,
  relatedEntityId: student._id,
  sourceEventId: eventId,
});

async function pendingAssignmentEvent(StudentEvent, studentId, advisorId, session) {
  return StudentEvent.findOne({
    targetType: 'Student',
    targetId: studentId,
    action: { $in: ['ADVISOR_ASSIGNED', 'ADVISOR_REASSIGNED'] },
    'details.advisorId': advisorId,
    notificationStatus: 'PENDING',
  }).sort({ createdAt: -1 }).session(session).lean();
}

async function deliverPendingEvent({ student, advisor, event, EventModel, createNotice, session }) {
  if (!event) return;
  await createNotice(notificationFor(student, advisor, event._id), { session });
  const updated = await EventModel.updateOne({ _id: event._id, notificationStatus: 'PENDING' }, {
    $set: { notificationStatus: 'SENT' },
  }, { session });
  if (updated.matchedCount !== 1) {
    throw failure(503, 'ADVISOR_NOTIFICATION_UNCONFIRMED',
      'The assignment is unchanged, but its notification status could not be confirmed.',
      'Retry the same assignment. No advisor change was made.');
  }
}

function isTransactionUnavailable(error) {
  return error.code === 20 || error.codeName === 'IllegalOperation' ||
    /transaction numbers are only allowed|transactions are not supported|replica set/i.test(error.message || '');
}

export async function assignAdvisingStudent({
  studentId,
  advisorId,
  expectedAdvisorId,
  idempotencyKey,
  actorId,
  actorRole,
}, {
  mongooseClient = mongoose,
  StudentModel = Student,
  UserModel = User,
  EventModel = ActivityEvent,
  createNotice = createNotification,
} = {}) {
  let session;
  let outcome;

  try {
    session = await mongooseClient.startSession();
    await session.withTransaction(async () => {
      outcome = undefined;
      const student = await StudentModel.findById(studentId).session(session);
      if (!student) throw failure(404, 'STUDENT_NOT_FOUND', 'Student record not found.', 'Refresh the directory and try again.');
      if (student.type !== 'Advising') {
        throw failure(409, 'NOT_AN_ADVISING_STUDENT', 'Advisors can only be assigned to Advising Students.', 'Choose an Advising Student record.');
      }

      const requestedAdvisorId = idOf(advisorId);
      const expectedId = idOf(expectedAdvisorId);
      const currentAdvisorId = idOf(student.advisor);
      const advisor = requestedAdvisorId
        ? await UserModel.findOne({ _id: requestedAdvisorId, ...activeAdvisor })
          .select('fullName email advisingStatus').session(session).lean()
        : null;
      if (requestedAdvisorId && !advisor) {
        if (currentAdvisorId === requestedAdvisorId) {
          const pending = await pendingAssignmentEvent(EventModel, student._id, currentAdvisorId, session);
          if (pending) {
            await EventModel.updateOne({ _id: pending._id, notificationStatus: 'PENDING' }, {
              $set: { notificationStatus: 'SUPERSEDED' },
            }, { session });
            outcome = { inactiveAdvisor: true };
            return;
          }
        }
        throw failure(404, 'ACTIVE_ADVISOR_NOT_FOUND', 'That advisor is not an active member of the advising system.', 'Refresh the active advisor list or add the advisor first.');
      }
      const existingEvent = await EventModel.findOne({
        targetType: 'Student', targetId: student._id, idempotencyKey,
      }).session(session).lean();

      if (existingEvent) {
        if (idOf(existingEvent.details?.advisorId) !== requestedAdvisorId ||
            idOf(existingEvent.details?.expectedAdvisorId) !== expectedId) {
          throw failure(409, 'IDEMPOTENCY_KEY_REUSED', 'This assignment request key was already used for a different change.', 'Refresh the student record and submit the new assignment with a new request key.');
        }
        if (currentAdvisorId !== requestedAdvisorId) {
          if (existingEvent.notificationStatus === 'PENDING') {
            await EventModel.updateOne({ _id: existingEvent._id, notificationStatus: 'PENDING' }, {
              $set: { notificationStatus: 'SUPERSEDED' },
            }, { session });
          }
          outcome = { superseded: true };
          return;
        }
        if (existingEvent.notificationStatus === 'PENDING' && advisor) {
          await deliverPendingEvent({
            student, advisor, event: existingEvent, EventModel, createNotice, session,
          });
        }
        outcome = { unchanged: true, advisor };
        return;
      }

      if (currentAdvisorId !== expectedId) {
        if (currentAdvisorId === requestedAdvisorId) {
          const pending = currentAdvisorId
            ? await pendingAssignmentEvent(EventModel, student._id, currentAdvisorId, session)
            : null;
          await deliverPendingEvent({ student, advisor, event: pending, EventModel, createNotice, session });
          outcome = { unchanged: true, advisor };
          return;
        }
        throw failure(409, 'ASSIGNMENT_CHANGED', 'The student’s advisor changed before this request was applied.', 'Refresh the student record and submit a new assignment with a new request key.');
      }

      if (currentAdvisorId === requestedAdvisorId) {
        const pending = currentAdvisorId
          ? await pendingAssignmentEvent(EventModel, student._id, currentAdvisorId, session)
          : null;
        await deliverPendingEvent({ student, advisor, event: pending, EventModel, createNotice, session });
        outcome = { unchanged: true, advisor };
        return;
      }

      const changed = await StudentModel.updateOne({
        _id: student._id,
        advisor: asObjectId(expectedAdvisorId),
        type: 'Advising',
      }, { $set: { advisor: asObjectId(advisor?._id) } }, { session, runValidators: true });
      if (changed.matchedCount !== 1) {
        throw failure(409, 'ASSIGNMENT_CHANGED', 'The student’s advisor changed before this request was applied.', 'Refresh the student record and submit a new assignment with a new request key.');
      }

      await EventModel.updateMany({
        targetType: 'Student',
        targetId: student._id,
        notificationStatus: 'PENDING',
        'details.advisorId': { $ne: idOf(advisor?._id) },
      }, { $set: { notificationStatus: 'SUPERSEDED' } }, { session });

      const action = advisor
        ? (currentAdvisorId ? 'ADVISOR_REASSIGNED' : 'ADVISOR_ASSIGNED')
        : 'ADVISOR_UNASSIGNED';
      const [event] = await EventModel.create([{
        targetType: 'Student',
        targetId: student._id,
        action,
        actorId,
        actorRole,
        idempotencyKey,
        ...(advisor ? { notificationStatus: 'SENT' } : {}),
        details: {
          previousAdvisorId: currentAdvisorId || null,
          advisorId: idOf(advisor?._id) || null,
          expectedAdvisorId: expectedId || null,
          advisorName: advisor?.fullName || '',
        },
      }], { session });

      if (advisor) await createNotice(notificationFor(student, advisor, event._id), { session });
      outcome = { unchanged: false, advisor };
    });

    if (outcome?.superseded) {
      throw failure(409, 'ASSIGNMENT_REQUEST_SUPERSEDED', 'This assignment request was already handled, and the student has since been assigned elsewhere.', 'Refresh the student record before submitting another assignment.');
    }
    if (outcome?.inactiveAdvisor) {
      throw failure(404, 'ACTIVE_ADVISOR_NOT_FOUND', 'That advisor is no longer active, so the pending assignment notice was closed without delivery.', 'Refresh the active advisor list and choose an active advisor.');
    }
    return outcome;
  } catch (error) {
    if (error.code === 11000) {
      const savedEvent = await EventModel.findOne({
        targetType: 'Student', targetId: studentId, idempotencyKey,
      }).lean();
      if (savedEvent) {
        if (idOf(savedEvent.details?.advisorId) !== idOf(advisorId) ||
            idOf(savedEvent.details?.expectedAdvisorId) !== idOf(expectedAdvisorId)) {
          throw failure(409, 'IDEMPOTENCY_KEY_REUSED', 'This assignment request key was already used for a different change.', 'Refresh the student record and submit the new assignment with a new request key.');
        }
        const currentStudent = await StudentModel.findById(studentId).lean();
        if (idOf(currentStudent?.advisor) !== idOf(advisorId)) {
          throw failure(409, 'ASSIGNMENT_REQUEST_SUPERSEDED', 'This assignment request was already handled, and the student has since been assigned elsewhere.', 'Refresh the student record before submitting another assignment.');
        }
        const assignedAdvisor = advisorId
          ? await UserModel.findById(advisorId).select('fullName email advisingStatus').lean()
          : null;
        return { unchanged: true, advisor: assignedAdvisor };
      }
    }
    if (isTransactionUnavailable(error)) {
      throw failure(503, 'TRANSACTIONS_REQUIRED', 'The database does not support the transaction required to safely save this assignment.', 'Configure MongoDB as a replica set or use MongoDB Atlas, then retry this request. No assignment change was saved.');
    }
    if (error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
      throw failure(503, 'ASSIGNMENT_OUTCOME_UNCONFIRMED', 'The database could not confirm whether this assignment committed.', 'Retry the exact same request key. Do not submit a new assignment until the result is confirmed.');
    }
    if (!(error instanceof AdvisorAssignmentError)) {
      throw failure(503, 'ASSIGNMENT_NOT_SAVED', 'The assignment could not be saved, so no advisor change or notification was committed.', 'Retry the exact same request key. If the issue continues, ask an administrator to check MongoDB transaction support.');
    }
    throw error;
  } finally {
    if (session) {
      try { await session.endSession(); } catch { /* Closing a committed session must not change the API result. */ }
    }
  }
}
