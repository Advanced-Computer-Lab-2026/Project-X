import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import { CourseOfferingRequest } from '../models/CourseOfferingRequest.js';
import { Student } from '../models/Student.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { ACCOUNT_STATUS, ROLES } from '../constants/identity.js';
import { createNotification } from '../services/notificationService.js';

const fail = (res, status, code, message, hint) => res.status(status).json({
  success: false,
  error: { code, message, hint },
});
const objectId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const courseCode = (value) => String(value || '').trim().replace(/\s+/g, '').toUpperCase();
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const courseCodePattern = (value) => new RegExp(`^${[...courseCode(value)].map(escapeRegex).join('\\s*')}$`, 'i');

async function ensureAdministratorNotifications({ admins, student, course, term, request, offering, session }) {
  const action = offering ? 'review and publish the existing offering' : 'create and publish a course offering';
  const message = `${student.fullName} (${student.studentId}) needs ${course.code} — ${course.name} in ${term.name} for an advising schedule. Please ${action} in Course Offerings. Request ${request._id}.`;
  for (const admin of admins) {
    const exists = await Notification.exists({
      recipientId: admin._id,
      recipientModel: 'User',
      type: 'COURSE_OFFERING_REQUEST',
      relatedEntityId: request._id,
      readAt: null,
    }).session(session);
    if (!exists) {
      await createNotification({
        recipientId: admin._id,
        recipientModel: 'User',
        type: 'COURSE_OFFERING_REQUEST',
        title: `Course offering requested: ${course.code} · ${term.name}`,
        message,
        relatedEntityId: request._id,
      }, { session });
    }
  }
}

export async function createCourseOfferingRequest(req, res, next) {
  const requestedCode = courseCode(req.body?.courseCode);
  const { academicTermId, studentId } = req.body || {};
  if (!requestedCode || requestedCode.length > 24 || !objectId(academicTermId) || !objectId(studentId)) {
    return fail(res, 400, 'INVALID_OFFERING_REQUEST', 'The course offering request is incomplete.', 'Refresh the draft and submit a valid course, academic term, and student.');
  }

  const session = await mongoose.startSession();
  try {
    let result;
    let duplicate = false;
    await session.withTransaction(async () => {
      // Keep operations on this session sequential. The MongoDB driver does not
      // support parallel commands inside a transaction.
      const student = await Student.findById(studentId).session(session);
      // Catalogue codes are stored with display spaces (for example "PHYS 202"),
      // while this request normalizes them to "PHYS202". Match both forms.
      const course = await Course.findOne({ code: courseCodePattern(requestedCode) }).session(session);
      const term = await AcademicTerm.findById(academicTermId).session(session);
      const admins = await User.find({ role: ROLES.ADMINISTRATOR, accountStatus: ACCOUNT_STATUS.ACTIVE })
        .select('_id').session(session).lean();
      if (!student || student.type !== 'Advising') throw Object.assign(new Error('The selected advising student could not be found.'), { apiStatus: 404, apiCode: 'ADVISING_STUDENT_NOT_FOUND', apiHint: 'Return to the advising directory and select an advising student.' });
      if (!course) throw Object.assign(new Error(`${requestedCode} is not in the course catalogue.`), { apiStatus: 404, apiCode: 'COURSE_NOT_FOUND', apiHint: 'Check the course code or ask Academic Services to add the course first.' });
      if (!term) throw Object.assign(new Error('The selected academic term could not be found.'), { apiStatus: 404, apiCode: 'TERM_NOT_FOUND', apiHint: 'Refresh the academic term list and choose an available term.' });
      if (!admins.length) throw Object.assign(new Error('No active Administrators can receive this request.'), { apiStatus: 503, apiCode: 'NO_ACTIVE_ADMINISTRATORS', apiHint: 'Ask an Administrator to activate an account before submitting this request.' });

      const offering = await CourseOffering.findOne({ course: course._id, academicTerm: term._id }).session(session);
      const pending = await CourseOfferingRequest.findOne({ course: course._id, academicTerm: term._id, student: student._id, status: 'Pending' }).session(session);
      if (offering?.status === 'Open') throw Object.assign(new Error(`${requestedCode} already has an open offering for ${term.name}.`), { apiStatus: 409, apiCode: 'OFFERING_ALREADY_AVAILABLE', apiHint: 'Refresh the draft; the course should now be available to add.' });
      if (pending) {
        await ensureAdministratorNotifications({ admins, student, course, term, request: pending, offering, session });
        result = pending;
        duplicate = true;
        return;
      }

      const request = (await CourseOfferingRequest.create([{
        course: course._id,
        academicTerm: term._id,
        student: student._id,
        requestedBy: req.auth.id,
        offering: offering?._id || null,
      }], { session }))[0];
      await ensureAdministratorNotifications({ admins, student, course, term, request, offering, session });
      result = request;
    });
    return res.status(duplicate ? 200 : 201).json({
      success: true,
      message: duplicate ? 'An Administrator has already been notified about this course and term.' : 'The Administrator has been notified. The request is pending review.',
      data: { request: result, duplicate },
    });
  } catch (error) {
    if (error?.code === 11000) {
      try {
        const course = await Course.findOne({ code: courseCodePattern(requestedCode) }).select('_id');
          const pending = course && await CourseOfferingRequest.findOne({ course: course._id, academicTerm: academicTermId, student: studentId, status: 'Pending' });
        if (pending) return res.json({ success: true, message: 'An Administrator has already been notified about this course and term.', data: { request: pending, duplicate: true } });
      } catch { /* Return the original database error below. */ }
    }
    if (error?.apiStatus) return fail(res, error.apiStatus, error.apiCode, error.message, error.apiHint);
    return next(error);
  } finally {
    await session.endSession();
  }
}

export async function getMyCourseOfferingRequests(req, res, next) {
  const { studentId, academicTermId } = req.query;
  if (!objectId(studentId) || !objectId(academicTermId)) {
    return fail(res, 400, 'INVALID_OFFERING_REQUEST_FILTER', 'Choose a valid student and academic term.', 'Refresh the draft page and try again.');
  }
  try {
    const rows = await CourseOfferingRequest.find({ student: studentId, academicTerm: academicTermId })
      .populate('course', 'code name')
      .populate('academicTerm', 'name')
      .sort({ createdAt: -1 })
      .lean();
    const requests = await Promise.all(rows.map(async (row) => {
      if (row.status === 'Pending') {
        const offering = await CourseOffering.findOne({ course: row.course._id, academicTerm: row.academicTerm._id, status: 'Open' }).select('_id').lean();
        if (offering) {
          const fulfilledAt = new Date();
          await CourseOfferingRequest.updateOne({ _id: row._id, status: 'Pending' }, { $set: { status: 'Fulfilled', offering: offering._id, fulfilledAt } });
          return { ...row, status: 'Fulfilled', offering: offering._id, fulfilledAt };
        }
      }
      return row;
    }));
    return res.json({ success: true, data: requests });
  } catch (error) { return next(error); }
}

export async function getCourseOfferingRequestForAdministrator(req, res, next) {
  if (!objectId(req.params.id)) {
    return fail(res, 400, 'INVALID_OFFERING_REQUEST_ID', 'This offering request link is invalid.', 'Refresh Notifications and open the request again.');
  }
  try {
    const row = await CourseOfferingRequest.findById(req.params.id)
      .populate('course', 'code name major recommendedSemester')
      .populate('academicTerm', 'name')
      .lean();
    if (!row) return fail(res, 404, 'OFFERING_REQUEST_NOT_FOUND', 'This course offering request no longer exists.', 'Return to Notifications and refresh the request list.');
    return res.json({ success: true, data: { request: {
      id: String(row._id),
      courseId: row.course?._id ? String(row.course._id) : '',
      course: row.course,
      academicTermId: row.academicTerm?._id ? String(row.academicTerm._id) : '',
      academicTerm: row.academicTerm,
      status: row.status,
    } } });
  } catch (error) { return next(error); }
}

