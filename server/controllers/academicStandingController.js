import mongoose from 'mongoose';
import {
  AcademicStandingError,
  correctStudentSemesterStanding,
  finalizeStudentSemesterStanding,
  getStudentStandingHistory,
} from '../services/academicStandingHistory.js';

function errorResponse(res, error) {
  if (error instanceof AcademicStandingError) {
    return res.status(error.status).json({ success: false, error: {
      code: error.code, message: error.message, hint: error.hint,
    } });
  }
  if (error?.code === 11000 && error.keyPattern?.student && error.keyPattern?.academicPeriodKey) {
    return res.status(409).json({ success: false, error: {
      code: 'SEMESTER_STANDING_ALREADY_FINALIZED',
      message: 'This semester already has a finalized standing record.',
      hint: 'Refresh the history and use the correction action with a reason if the official value changed.',
    } });
  }
  if (error?.code === 11000 || error?.code === 112 || error?.code === 251) {
    return res.status(409).json({ success: false, error: {
      code: 'ACADEMIC_STANDING_CONFLICT',
      message: 'The academic record changed during this operation.',
      hint: 'Reload the student history and retry the action against the latest record.',
    } });
  }
  if (error?.code === 20 || error?.codeName === 'IllegalOperation') {
    return res.status(503).json({ success: false, error: {
      code: 'TRANSACTIONS_REQUIRED',
      message: 'Academic standing could not be saved because transactional database support is unavailable.',
      hint: 'Use the approved replica-set database deployment and retry.',
    } });
  }
  return res.status(500).json({ success: false, error: {
    code: 'ACADEMIC_STANDING_FAILED',
    message: 'The academic standing operation could not be completed.',
    hint: 'Retry the operation. If it continues, contact an Administrator.',
  } });
}

export async function getAcademicStandingHistory(req, res, next) {
  try {
    const data = await getStudentStandingHistory(req.params.studentId);
    return res.json({ success: true, data });
  } catch (error) {
    if (error instanceof AcademicStandingError) return errorResponse(res, error);
    return next(error);
  }
}

function rejectClientStanding(body) {
  if (Object.hasOwn(body || {}, 'standing')) {
    throw new AcademicStandingError(400, 'STANDING_IS_DERIVED', 'Academic standing is calculated from the official GPA and cannot be submitted separately.', 'Send officialGpa only; the system derives the standing at the approved 3.70 threshold.');
  }
}

export async function finalizeAcademicStanding(req, res, next) {
  try {
    rejectClientStanding(req.body);
    const sourceReference = req.body?.sourceReference;
    if (sourceReference !== undefined && (typeof sourceReference !== 'string' || sourceReference.trim().length > 120)) {
      throw new AcademicStandingError(400, 'INVALID_PROVENANCE_REFERENCE', 'The official source reference is invalid.', 'Use at most 120 characters, or leave the reference empty.');
    }
    const record = await finalizeStudentSemesterStanding({
      studentId: req.params.studentId,
      academicYear: req.body?.academicYear,
      semester: req.body?.semester,
      officialGpa: req.body?.officialGpa,
      sourceReference: sourceReference?.trim() || '',
      actorId: req.auth.id,
      actorRole: req.auth.role,
    });
    return res.status(201).json({ success: true, data: record });
  } catch (error) {
    if (error instanceof AcademicStandingError || error?.code === 11000 || error?.code === 20 || error?.codeName === 'IllegalOperation') return errorResponse(res, error);
    return next(error);
  }
}

export async function correctAcademicStanding(req, res, next) {
  try {
    rejectClientStanding(req.body);
    if (!mongoose.isValidObjectId(req.params.recordId)) {
      throw new AcademicStandingError(400, 'INVALID_STANDING_RECORD_ID', 'The semester record id is invalid.', 'Reload the history and select a valid finalized record.');
    }
    const record = await correctStudentSemesterStanding({
      studentId: req.params.studentId,
      recordId: req.params.recordId,
      officialGpa: req.body?.officialGpa,
      expectedRevision: req.body?.expectedRevision,
      reason: req.body?.reason,
      actorId: req.auth.id,
      actorRole: req.auth.role,
    });
    return res.json({ success: true, data: record });
  } catch (error) {
    if (error instanceof AcademicStandingError || error?.code === 11000 || error?.code === 20 || error?.codeName === 'IllegalOperation') return errorResponse(res, error);
    return next(error);
  }
}
