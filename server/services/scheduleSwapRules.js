import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { SchedulingError, assertCompleteCourses, canViewSchedule, requireRule, inclusiveDeadline } from './schedulingRules.js';

export const objectId = (value, name) => requireRule(typeof value === 'string' && /^[a-f\d]{24}$/i.test(value), `Choose a valid ${name}.`);
export const swapHandler = fn => async (req, res) => {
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

export async function transaction(work) {
  const session = await mongoose.startSession();
  try { let result; await session.withTransaction(async () => { result = await work(session); }); return result; }
  finally { await session.endSession(); }
}

export async function termById(id, session = null) {
  objectId(id, 'academic term');
  const term = await AcademicTerm.findById(id).session(session);
  requireRule(term, 'Academic term not found.', 404);
  return term;
}

export async function currentStudentSchedule(studentId, termId, session = null) {
  objectId(String(studentId), 'student');
  const term = await termById(termId, session);
  const student = await Student.findById(studentId).session(session);
  requireRule(student && student.type === 'Normal' && student.role === 'NORMAL_STUDENT', 'Whole-schedule swaps are available only to Normal Students.', 403);
  requireRule(student.active && student.accountStatus === 'ACTIVE', 'Your student account is not active for whole-schedule swaps.', 403);
  const record = await StudentSchedule.findOne({ student: student._id, academicTerm: term._id }).session(session);
  requireRule(record && canViewSchedule('NORMAL_STUDENT', 'Normal', record) && record.status === 'Processed',
    'A processed schedule is required before using whole-schedule swaps.', 409,
    'Ask the Coordinator to assign or process your standard schedule for this term.');
  requireRule(record.template && record.groupNumber && record.courses?.length, 'Your processed schedule is missing its standard group or selected courses.', 409,
    'Ask the Coordinator to reconcile the schedule assignment before starting a swap.');
  assertCompleteCourses(record.courses);
  return { student, term, record };
}

export function groupSnapshot(template, schedule) {
  return { templateId: template._id, name: template.name, groupNumber: schedule.groupNumber };
}

export function plainCourses(courses = []) {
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

export function sameCourseOfferings(left = [], right = []) {
  const offeringsByCode = courses => new Map(courses.map(course => [String(course.courseCode || '').trim().toUpperCase(), String(course.offeringId)]));
  const a = offeringsByCode(left), b = offeringsByCode(right);
  return a.size === b.size && [...a].every(([code, offeringId]) => b.get(code) === offeringId);
}

export function swapDeadline(term) {
  const deadline = term.swapDeadline ? inclusiveDeadline(term.swapDeadline) : NaN;
  requireRule(Number.isFinite(deadline), 'This term has no configured swap deadline.', 409,
    'Ask the Administrator to set the whole-schedule swap deadline for this term.');
  return deadline;
}

