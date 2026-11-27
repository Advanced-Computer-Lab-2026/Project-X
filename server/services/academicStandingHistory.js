import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import Student from '../models/Student.js';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { academicPeriodIdentity, assessProbationWarningEligibility, standingFromOfficialGpa, warningBelongsToEpisode } from './academicStandingRules.js';

const UNSENT = ['PENDING', 'RETRYABLE', 'PERMANENT_FAILURE'];

export class AcademicStandingError extends Error {
  constructor(status, code, message, hint) {
    super(message);
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

const sessionQuery = (query, session) => query.session(session).lean();

async function takeStudentWriteFence(studentId, session) {
  // Reuse the existing per-student transaction fence so simultaneous finalization,
  // correction, and schedule mutations serialize without changing current GPA/status.
  const student = await Student.findOneAndUpdate(
    { _id: studentId, type: 'Advising' },
    { $inc: { workflowRevision: 1 } },
    { new: true, session },
  ).select('_id fullName studentId type active accountStatus email');
  const value = typeof student?.lean === 'function' ? await student.lean() : student;
  if (!value) throw new AcademicStandingError(404, 'ADVISING_STUDENT_NOT_FOUND', 'Advising student record was not found.', 'Refresh the student directory and select an existing Advising Student.');
  return value;
}

async function writeActivity({ studentId, actorId, actorRole, action, idempotencyKey, details }, session) {
  await ActivityEvent.create([{
    targetType: 'Student', targetId: studentId, action, actorId, actorRole,
    idempotencyKey, details,
  }], { session });
}

function eventPeriodDetails(record) {
  return {
    standingRecordId: String(record._id), academicYear: record.academicYear,
    semester: record.semester, revision: record.revision,
  };
}

function validCorrectionReason(reason) {
  return typeof reason === 'string' && reason.trim().length > 0 && reason.trim().length <= 500;
}

function selectEpisodeWarning(warnings, eligibility) {
  return warnings
    .filter((warning) => warningBelongsToEpisode(warning, eligibility))
    .sort((left, right) => {
      const deliveryStarted = (warning) => warning.sentAt
        || ['SENT', 'UNKNOWN'].includes(warning.status)
        || (warning.status === 'SENDING' && warning.sendStartedAt)
        || warning.attemptsHistory?.some((attempt) => ['ACCEPTED', 'UNKNOWN'].includes(attempt.outcome));
      const leftSent = Boolean(deliveryStarted(left));
      const rightSent = Boolean(deliveryStarted(right));
      if (leftSent !== rightSent) return leftSent ? -1 : 1;
      const leftSequence = Number(left.episodeStartSequence) || Number.MAX_SAFE_INTEGER;
      const rightSequence = Number(right.episodeStartSequence) || Number.MAX_SAFE_INTEGER;
      if (leftSequence !== rightSequence) return leftSequence - rightSequence;
      return new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime();
    })[0] || null;
}

async function reconcileWarnings({ student, actorId, standingRecord, session, now = new Date(), correction = false }) {
  const records = await sessionQuery(StudentSemesterStanding.find({ student: student._id }).sort({ periodSequence: 1 }), session);
  const warnings = await sessionQuery(ProbationWarning.find({ student: student._id }), session);
  const eligibility = assessProbationWarningEligibility(student, records);
  const matching = eligibility.eligible ? selectEpisodeWarning(warnings, eligibility) : null;

  for (const warning of warnings) {
    const belongs = matching && String(matching._id) === String(warning._id);
    if (belongs) continue;
    if (UNSENT.includes(warning.status) || (warning.status === 'SENDING' && !warning.sendStartedAt)) {
      await ProbationWarning.updateOne({ _id: warning._id, status: warning.status, sendStartedAt: warning.sendStartedAt || null }, {
        $set: { status: 'CANCELLED', nextAttemptAt: null, leaseToken: '', leaseUntil: null,
          lastErrorCode: 'ELIGIBILITY_INVALIDATED' },
        $push: { reconciliationHistory: {
          occurredAt: now, standingRecordId: standingRecord._id, revision: standingRecord.revision,
          action: 'CANCELLED_BEFORE_SEND',
        } },
      }, { session });
    } else if (correction && ['SENT', 'UNKNOWN', 'SENDING'].includes(warning.status)) {
      const alreadyRecorded = (warning.reconciliationHistory || []).some((entry) => String(entry.standingRecordId) === String(standingRecord._id)
        && entry.revision === standingRecord.revision && entry.action === 'INVALIDATED_AFTER_SEND');
      if (!alreadyRecorded) {
        await ProbationWarning.updateOne({ _id: warning._id }, {
          $push: { reconciliationHistory: {
            occurredAt: now, standingRecordId: standingRecord._id, revision: standingRecord.revision,
            action: 'INVALIDATED_AFTER_SEND',
          } },
        }, { session });
      }
    }
  }

  if (!eligibility.eligible) return null;
  if (matching) {
    if (matching.status === 'CANCELLED' && !matching.sendStartedAt && !matching.sentAt) {
      await ProbationWarning.updateOne({ _id: matching._id, status: 'CANCELLED', sendStartedAt: null }, {
        $set: {
          status: 'PENDING', episodeStartSequence: eligibility.episodeStartSequence,
          qualifyingPeriodIds: eligibility.qualifyingPeriodIds,
          triggerPeriodId: eligibility.triggerPeriodId,
          triggerAcademicYear: eligibility.triggerAcademicYear,
          triggerSemester: eligibility.triggerSemester,
          nextAttemptAt: now, lastErrorCode: '',
        },
        $push: { reconciliationHistory: {
          occurredAt: now, standingRecordId: standingRecord._id, revision: standingRecord.revision,
          action: 'EPISODE_REVALIDATED',
        } },
      }, { session });
    }
    return matching;
  }

  const warningId = new mongoose.Types.ObjectId();
  const [warning] = await ProbationWarning.create([{
    _id: warningId,
    student: student._id,
    episodeId: randomUUID(),
    episodeKey: eligibility.episodeKey,
    episodeStartSequence: eligibility.episodeStartSequence,
    qualifyingPeriodIds: eligibility.qualifyingPeriodIds,
    triggerPeriodId: eligibility.triggerPeriodId,
    triggerAcademicYear: eligibility.triggerAcademicYear,
    triggerSemester: eligibility.triggerSemester,
    status: 'PENDING',
    nextAttemptAt: now,
  }], { session });
  await writeActivity({
    studentId: student._id, actorId, actorRole: 'ADMINISTRATOR',
    action: 'FR118_PROBATION_WARNING_QUEUED',
    idempotencyKey: `fr118:warning:${warning.episodeId}`,
    details: { warningId: String(warning._id), episodeKey: warning.episodeKey },
  }, session);
  return warning;
}

async function transact(studentId, callback, { startSession = () => mongoose.startSession() } = {}) {
  const session = await startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await callback(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

export async function getStudentStandingHistory(studentId) {
  if (!mongoose.isValidObjectId(studentId)) throw new AcademicStandingError(400, 'INVALID_STUDENT_ID', 'The student record id is invalid.', 'Refresh the directory and choose a valid Advising Student.');
  const student = await Student.findOne({ _id: studentId, type: 'Advising' }).select('_id').lean();
  if (!student) throw new AcademicStandingError(404, 'ADVISING_STUDENT_NOT_FOUND', 'Advising student record was not found.', 'Refresh the student directory and select an existing Advising Student.');
  const [records, warnings] = await Promise.all([
    StudentSemesterStanding.find({ student: student._id }).sort({ periodSequence: -1 })
      .populate('finalizedBy', 'fullName email role')
      .populate('corrections.correctedBy', 'fullName email role')
      .lean(),
    ProbationWarning.find({ student: student._id }).select('triggerAcademicYear triggerSemester status sentAt reconciliationHistory').sort({ createdAt: -1 }).lean(),
  ]);
  return {
    records,
    warnings: warnings.map((warning) => ({
      id: String(warning._id),
      triggerAcademicYear: warning.triggerAcademicYear, triggerSemester: warning.triggerSemester,
      status: warning.status, sentAt: warning.sentAt,
      correctedAfterWarning: Boolean(warning.reconciliationHistory?.some((entry) => entry.action === 'INVALIDATED_AFTER_SEND')),
    })),
  };
}

export async function finalizeStudentSemesterStanding({ studentId, academicYear, semester, officialGpa, sourceReference = '', actorId, actorRole = 'ADMINISTRATOR' }, dependencies = {}) {
  const period = academicPeriodIdentity(academicYear, semester);
  if (!period) throw new AcademicStandingError(400, 'INVALID_ACADEMIC_PERIOD', 'Choose a valid consecutive academic year and Winter or Spring semester.', 'Use a year such as 2025-2026 and select Winter or Spring. Summer and makeup periods do not count.');
  const standing = standingFromOfficialGpa(officialGpa);
  if (!standing) throw new AcademicStandingError(400, 'INVALID_GPA', 'Enter a valid non-negative numeric official GPA.', 'Use the official finalized GPA as a number; standing is calculated automatically at 3.70.');
  if (!mongoose.isValidObjectId(studentId)) throw new AcademicStandingError(400, 'INVALID_STUDENT_ID', 'The student record id is invalid.', 'Refresh the directory and choose a valid Advising Student.');
  if (!mongoose.isValidObjectId(actorId)) throw new AcademicStandingError(401, 'ADMIN_IDENTITY_REQUIRED', 'The Administrator identity could not be verified.', 'Sign in again and retry.');
  if (typeof sourceReference !== 'string' || sourceReference.trim().length > 120) throw new AcademicStandingError(400, 'INVALID_PROVENANCE_REFERENCE', 'The official source reference is invalid.', 'Use at most 120 characters, or leave the reference empty.');

  return transact(studentId, async (session) => {
    const student = await takeStudentWriteFence(studentId, session);
    const existing = await sessionQuery(StudentSemesterStanding.findOne({ student: student._id, academicPeriodKey: period.academicPeriodKey }), session);
    if (existing) throw new AcademicStandingError(409, 'SEMESTER_STANDING_ALREADY_FINALIZED', 'This semester already has a finalized standing record.', 'Use the correction action and provide a reason to change an existing record.');
    const [record] = await StudentSemesterStanding.create([{
      student: student._id, academicYear, semester, ...period,
      officialGpa, standing, finalizedAt: new Date(), finalizedBy: actorId,
      provenance: { source: 'ADMIN_FINALIZATION', reference: sourceReference.trim() }, revision: 1,
    }], { session });
    await writeActivity({
      studentId: student._id, actorId, actorRole,
      action: 'ACADEMIC_STANDING_FINALIZED',
      idempotencyKey: `fr118:standing:${record._id}:r1:finalized`,
      details: eventPeriodDetails(record),
    }, session);
    await reconcileWarnings({ student, actorId, standingRecord: record, session });
    return record.toObject ? record.toObject() : record;
  }, dependencies);
}

export async function correctStudentSemesterStanding({ studentId, recordId, officialGpa, expectedRevision, reason, actorId, actorRole = 'ADMINISTRATOR' }, dependencies = {}) {
  const standing = standingFromOfficialGpa(officialGpa);
  if (!standing) throw new AcademicStandingError(400, 'INVALID_GPA', 'Enter a valid non-negative numeric official GPA.', 'Use the official corrected GPA as a number; standing is calculated automatically at 3.70.');
  if (!validCorrectionReason(reason)) throw new AcademicStandingError(400, 'CORRECTION_REASON_REQUIRED', 'A correction reason is required.', 'Enter a reason of 1 to 500 characters explaining the official record correction.');
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) throw new AcademicStandingError(400, 'INVALID_RECORD_REVISION', 'The finalized record revision is invalid.', 'Reload the history and submit the revision currently shown for this record.');
  if (!mongoose.isValidObjectId(studentId) || !mongoose.isValidObjectId(recordId)) throw new AcademicStandingError(400, 'INVALID_RECORD_ID', 'The student or standing record id is invalid.', 'Refresh the student history and retry.');
  if (!mongoose.isValidObjectId(actorId)) throw new AcademicStandingError(401, 'ADMIN_IDENTITY_REQUIRED', 'The Administrator identity could not be verified.', 'Sign in again and retry.');

  return transact(studentId, async (session) => {
    const student = await takeStudentWriteFence(studentId, session);
    const record = await sessionQuery(StudentSemesterStanding.findOne({ _id: recordId, student: student._id }), session);
    if (!record) throw new AcademicStandingError(404, 'STANDING_RECORD_NOT_FOUND', 'The finalized semester record was not found.', 'Reload the student history and choose an existing record.');
    if (record.revision !== expectedRevision) throw new AcademicStandingError(409, 'STANDING_RECORD_CHANGED', 'The finalized semester record changed since it was loaded.', 'Reload the student history and review the latest value before correcting it.');
    if (record.officialGpa === officialGpa && record.standing === standing) {
      throw new AcademicStandingError(409, 'STANDING_RECORD_UNCHANGED', 'The corrected GPA matches the current finalized record.', 'Enter a changed official GPA or cancel the correction.');
    }
    const nextRevision = Number(record.revision || 1) + 1;
    const correctedAt = new Date();
    const correction = {
      revision: nextRevision, previousGpa: record.officialGpa, previousStanding: record.standing,
      correctedAt, correctedBy: actorId, reason: reason.trim(),
    };
    const update = await StudentSemesterStanding.updateOne({ _id: record._id, student: student._id, revision: record.revision }, {
      $set: { officialGpa, standing, revision: nextRevision }, $push: { corrections: correction },
    }, { session, runValidators: true });
    if (update.matchedCount !== 1) throw new AcademicStandingError(409, 'STANDING_RECORD_CHANGED', 'The semester record changed while the correction was being saved.', 'Reload the student history and retry with the latest record.');
    const correctedRecord = { ...record, officialGpa, standing, revision: nextRevision, updatedAt: correctedAt };
    await writeActivity({
      studentId: student._id, actorId, actorRole,
      action: 'ACADEMIC_STANDING_CORRECTED',
      idempotencyKey: `fr118:standing:${record._id}:r${nextRevision}:corrected`,
      details: { ...eventPeriodDetails(correctedRecord), reason: reason.trim() },
    }, session);
    await reconcileWarnings({ student, actorId, standingRecord: correctedRecord, session, now: correctedAt, correction: true });
    return { ...correctedRecord, corrections: [...(record.corrections || []), correction] };
  }, dependencies);
}

export async function getStudentForWarningDispatch(studentId, session) {
  return sessionQuery(Student.findById(studentId).select('_id fullName email type active accountStatus'), session);
}

export { reconcileWarnings, takeStudentWriteFence };
