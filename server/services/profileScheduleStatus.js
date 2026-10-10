import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';

export class ProfileScheduleError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ProfileScheduleError';
    this.status = status;
  }
}

// Identity & Access read adapter; never writes scheduling or student records.
// The caller must supply the student loaded using the authenticated identity.
export function createProfileScheduleStatusReader({
  Term = AcademicTerm, Schedule = StudentSchedule,
} = {}) {
  return async function readProfileScheduleStatus(student, academicTermId) {
    if (academicTermId === undefined) {
      return { academicTerm: null, workflowStatus: null };
    }
    if (typeof academicTermId !== 'string' ||
        !mongoose.isObjectIdOrHexString(academicTermId.trim())) {
      throw new ProfileScheduleError(400,
        'The selected academic term is invalid. Choose a term from the profile term list.');
    }
    const termId = academicTermId.trim();
    const term = await Term.findById(termId).select('_id name').lean();
    if (!term) {
      throw new ProfileScheduleError(404,
        'The selected academic term no longer exists. Refresh the term list and choose an available term.');
    }
    const academicTerm = { id: String(term._id), name: term.name };
    if (student.type === 'Advising') {
      // Existing advising state has no term-specific source integrated yet.
      return { academicTerm, workflowStatus: student.workflowStatus || null };
    }
    if (student.type !== 'Normal') {
      throw new ProfileScheduleError(500,
        'Your student type could not be verified. Contact support to check your profile.');
    }
    const assignment = await Schedule.findOne({
      student: student._id, academicTerm: termId,
    }).select('_id').lean();
    // A stored assignment label cannot prove assignment in the requested term.
    const storedStatus = student.workflowStatus === 'Schedule Assigned'
      ? null : student.workflowStatus || null;
    return { academicTerm, workflowStatus: assignment ? 'Schedule Assigned' : storedStatus };
  };
}

export const readProfileScheduleStatus = createProfileScheduleStatusReader();
