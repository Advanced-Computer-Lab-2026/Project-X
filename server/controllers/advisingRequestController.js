import mongoose from 'mongoose';
import AdvisingRequest from '../models/AdvisingRequest.js';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { calculateAllowance } from '../services/advisingAllowance.js';
import { inTransaction } from '../services/advisingSlots.js';
import { advanceAdvisingWorkflowRevision } from '../services/advisingWorkflowRevision.js';

const VALID_REQUEST_TYPES = [
  'Mandatory Course Removal',
  'Extra Hours',
  'Exit Exam',
  'Graduation Plan',
];

// Helper to keep student pendingRequestType in sync
async function syncStudentPendingStatus(studentId, session = null) {
  let query = AdvisingRequest.findOne({
    student: studentId,
    status: 'Pending',
  }).sort({ createdAt: -1 });

  if (session && typeof query.session === 'function') {
    query = query.session(session);
  }

  const pending = await query;

  if (!session) throw new Error('Advising request transitions require a transaction session.');
  await advanceAdvisingWorkflowRevision(studentId, session, { pendingRequestType: pending ? pending.requestType : 'None' });
}

// ---------------------------------------------------------------- Student Endpoints

export async function createMyAdvisingRequest(req, res, next) {
  try {
    const studentId = req.auth.id;
    const {
      academicTermId,
      requestType,
      courseCode,
      courseName,
      requestedHours,
      graduationPlan,
      reason,
    } = req.body;

    if (!academicTermId || !mongoose.isValidObjectId(academicTermId)) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_TERM', message: 'A valid academicTermId is required.' },
      });
    }

    if (!VALID_REQUEST_TYPES.includes(requestType)) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_REQUEST_TYPE',
          message: `requestType must be one of: ${VALID_REQUEST_TYPES.join(', ')}.`,
        },
      });
    }

    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        error: { code: 'REASON_REQUIRED', message: 'A reason for the request is required.' },
      });
    }

    const [student, term] = await Promise.all([
      Student.findById(studentId),
      AcademicTerm.findById(academicTermId),
    ]);

    if (!student) {
      return res.status(404).json({ success: false, error: { message: 'Student not found.' } });
    }
    if (!term) {
      return res.status(404).json({ success: false, error: { message: 'Academic term not found.' } });
    }

    let normalizedCourse = null;
    let resolvedCourseName = courseName || '';

    // Specific validation per request type
    if (requestType === 'Mandatory Course Removal') {
      if (!courseCode || !courseCode.trim()) {
        return res.status(400).json({
          success: false,
          error: { code: 'COURSE_CODE_REQUIRED', message: 'courseCode is required for Mandatory Course Removal.' },
        });
      }

      // Flexible match for course code (handles "CSEN 301", "CSEN301", lowercase, etc.)
      const cleanInput = courseCode.trim();
      const codeMatch = cleanInput.match(/^([A-Za-z]+)\s*(\d.*)$/);
      const courseRegex = codeMatch
        ? new RegExp(`^${codeMatch[1]}\\s*${codeMatch[2]}$`, 'i')
        : new RegExp(`^${cleanInput.replace(/\s+/g, '\\s*')}$`, 'i');

      // Verify that student actually has a failed or unattended attempt for this course
      const record = await CourseRecord.findOne({
        student: studentId,
        courseCode: courseRegex,
        status: { $in: ['failed', 'unattended'] },
      }).sort({ createdAt: -1 });

      if (!record) {
        return res.status(422).json({
          success: false,
          error: {
            code: 'NOT_A_FAILED_COURSE',
            message: `${courseCode.trim()} is not currently a failed or unattended course for this student.`,
            hint: 'You can only request removal for mandatory courses resulting from failed or unattended attempts.',
          },
        });
      }

      normalizedCourse = record.courseCode || courseCode.trim().toUpperCase();

      if (record.removalApproved) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'REMOVAL_ALREADY_APPROVED',
            message: `A removal request for ${normalizedCourse} has already been approved.`,
          },
        });
      }

      resolvedCourseName = record.courseName || resolvedCourseName;
    } else if (requestType === 'Extra Hours') {
      const hours = Number(requestedHours);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 12) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_HOURS',
            message: 'requestedHours must be a positive number between 1 and 12.',
          },
        });
      }
    } else if (requestType === 'Exit Exam') {
      if (!courseCode || !courseCode.trim()) {
        return res.status(400).json({
          success: false,
          error: { code: 'COURSE_CODE_REQUIRED', message: 'courseCode is required for an Exit Exam request.' },
        });
      }
      normalizedCourse = courseCode.trim().toUpperCase();
    } else if (requestType === 'Graduation Plan') {
      if (!graduationPlan || typeof graduationPlan !== 'object') {
        return res.status(400).json({
          success: false,
          error: { code: 'GRADUATION_PLAN_REQUIRED', message: 'A graduationPlan object is required.' },
        });
      }
    }

    // Check if there is already an active Pending request of the same type for this term
    const duplicateQuery = {
      student: studentId,
      academicTerm: academicTermId,
      requestType,
      status: 'Pending',
    };
    if (normalizedCourse) duplicateQuery.courseCode = normalizedCourse;

    const { allowedHours } = calculateAllowance(student);
    const result = await inTransaction(async (session) => {
      const existingPending = await AdvisingRequest.findOne(duplicateQuery).session(session);
      if (existingPending) return { conflict: true };
      const [newRequest] = await AdvisingRequest.create([{
        student: studentId,
        academicTerm: academicTermId,
        requestType,
        courseCode: normalizedCourse,
        courseName: resolvedCourseName,
        requestedHours: requestType === 'Extra Hours' ? Number(requestedHours) : null,
        currentAllowedHours: allowedHours || 0,
        graduationPlan: requestType === 'Graduation Plan' ? graduationPlan : undefined,
        reason: reason.trim(),
        status: 'Pending',
      }], { session });
      await syncStudentPendingStatus(studentId, session);
      return { newRequest };
    });
    if (result.conflict) {
      return res.status(409).json({
        success: false,
        error: { code: 'DUPLICATE_PENDING_REQUEST', message: `You already have a pending ${requestType} request for this term.` },
      });
    }

    return res.status(201).json({
      success: true,
      data: result.newRequest,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMyAdvisingRequests(req, res, next) {
  try {
    const studentId = req.auth.id;
    const { termId } = req.query;

    const filter = { student: studentId };
    if (termId && mongoose.isValidObjectId(termId)) filter.academicTerm = termId;

    const requests = await AdvisingRequest.find(filter)
      .populate('academicTerm', 'name termStart termEnd')
      .populate('respondedBy', 'fullName email role')
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      data: requests,
    });
  } catch (error) {
    next(error);
  }
}

export async function withdrawMyAdvisingRequest(req, res, next) {
  try {
    const studentId = req.auth.id;
    const { requestId } = req.params;

    if (!mongoose.isValidObjectId(requestId)) {
      return res.status(400).json({ success: false, error: { message: 'Invalid requestId.' } });
    }

    const request = await AdvisingRequest.findOne({
      _id: requestId,
      student: studentId,
    });

    if (!request) {
      return res.status(404).json({ success: false, error: { message: 'Request not found.' } });
    }

    if (request.status !== 'Pending') {
      return res.status(400).json({
        success: false,
        error: {
          code: 'CANNOT_WITHDRAW',
          message: `Only Pending requests can be withdrawn. This request is already ${request.status}.`,
        },
      });
    }

    const result = await inTransaction(async (session) => {
      const withdrawn = await AdvisingRequest.findOneAndUpdate(
        { _id: requestId, student: studentId, status: 'Pending' },
        { $set: { status: 'Withdrawn', withdrawnAt: new Date() } },
        { new: true, session, runValidators: true },
      );
      if (!withdrawn) return { conflict: true };
      await syncStudentPendingStatus(studentId, session);
      return { request: withdrawn };
    });
    if (result.conflict) {
      const latest = await AdvisingRequest.findById(requestId).select('status');
      return res.status(400).json({ success: false, error: {
        code: 'CANNOT_WITHDRAW',
        message: `Only Pending requests can be withdrawn. This request is already ${latest?.status || 'resolved'}.`,
      } });
    }

    return res.status(200).json({
      success: true,
      message: 'Request withdrawn successfully.',
      data: result.request,
    });
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------- Staff Endpoints

export async function getAdvisingRequestsStaff(req, res, next) {
  try {
    const { termId, requestType, status, studentId, q, advisorId } = req.query;
    const query = {};

    if (termId && mongoose.isValidObjectId(termId)) query.academicTerm = termId;
    if (requestType) query.requestType = requestType;
    if (status) query.status = status;

    let targetStudentIds = null;
    if (studentId || q) {
      const searchStr = (studentId || q).trim();
      const students = await Student.find({
        $or: [
          { studentId: new RegExp(searchStr, 'i') },
          { fullName: new RegExp(searchStr, 'i') },
          { email: new RegExp(searchStr, 'i') },
        ],
      }).select('_id');
      targetStudentIds = students.map((s) => s._id);
      query.student = { $in: targetStudentIds };
    }

    // Role-based filtering: Advisors strictly see their assigned students (FR 43/64). Coordinators and Admins see all.
    if (req.user.role === 'ADVISOR') {
      const assignedStudents = await Student.find({ advisor: req.user.id }).select('_id');
      const assignedIds = assignedStudents.map((s) => String(s._id));
      if (query.student && query.student.$in) {
        query.student.$in = query.student.$in.filter((id) => assignedIds.includes(String(id)));
      } else {
        query.student = { $in: assignedIds };
      }
    } else if (advisorId && mongoose.isValidObjectId(advisorId)) {
      const advisorStudents = await Student.find({ advisor: advisorId }).select('_id');
      const advIds = advisorStudents.map((s) => String(s._id));
      if (query.student && query.student.$in) {
        query.student.$in = query.student.$in.filter((id) => advIds.includes(String(id)));
      } else {
        query.student = { $in: advIds };
      }
    }

    const requests = await AdvisingRequest.find(query)
      .populate('student', 'studentId fullName email major semester gpa standing advisor')
      .populate('academicTerm', 'name termStart termEnd')
      .populate('respondedBy', 'fullName email role')
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      data: requests,
      count: requests.length,
    });
  } catch (error) {
    next(error);
  }
}

export async function getAdvisingRequestByIdStaff(req, res, next) {
  try {
    const { requestId } = req.params;
    if (!mongoose.isValidObjectId(requestId)) {
      return res.status(400).json({ success: false, error: { message: 'Invalid requestId.' } });
    }

    const request = await AdvisingRequest.findById(requestId)
      .populate('student', 'studentId fullName email major semester gpa standing advisor')
      .populate('academicTerm', 'name termStart termEnd')
      .populate('respondedBy', 'fullName email role')
      .lean();

    if (!request) {
      return res.status(404).json({ success: false, error: { message: 'Request not found.' } });
    }

    // If signed in as ADVISOR, verify the student belongs to this advisor
    if (req.user.role === 'ADVISOR') {
      const studentAdvisorId = request.student?.advisor?._id || request.student?.advisor;
      if (String(studentAdvisorId) !== String(req.user.id)) {
        return res.status(403).json({
          success: false,
          error: {
            code: 'FORBIDDEN',
            message: 'You can only view requests from students assigned to you.',
          },
        });
      }
    }

    return res.status(200).json({ success: true, data: request });
  } catch (error) {
    next(error);
  }
}

export async function decideAdvisingRequestStaff(req, res, next) {
  try {
    const { requestId } = req.params;
    const { decision, responseNote, approvedHours } = req.body;

    if (!['Approved', 'Rejected'].includes(decision)) {
      return res.status(400).json({ success: false, error: {
        code: 'INVALID_DECISION', message: 'Decision must be either Approved or Rejected.',
      } });
    }
    if (decision === 'Rejected' && (!responseNote || !responseNote.trim())) {
      return res.status(400).json({ success: false, error: {
        code: 'NOTE_REQUIRED', message: 'A response note explaining the rejection is required.',
      } });
    }

    const result = await inTransaction(async (session) => {
      const request = await AdvisingRequest.findById(requestId).session(session);
      if (!request) return { failure: 'NOT_FOUND' };
      if (request.status !== 'Pending') return { failure: 'ALREADY_DECIDED', status: request.status };

      if (req.user.role === 'ADVISOR') {
        const student = await Student.findById(request.student).session(session);
        if (!student || String(student.advisor) !== String(req.user.id)) return { failure: 'FORBIDDEN' };
      }

      request.status = decision;
      request.responseNote = responseNote ? responseNote.trim() : '';
      request.respondedBy = req.user.id;
      request.respondedAt = new Date();

      if (decision === 'Approved' && request.requestType === 'Mandatory Course Removal' && request.courseCode) {
        await CourseRecord.updateMany(
          {
            student: request.student,
            courseCode: request.courseCode,
            status: { $in: ['failed', 'unattended'] },
          },
          { $set: { removalApproved: true } },
          { session },
        );
      }
      if (decision === 'Approved' && request.requestType === 'Extra Hours') {
        const finalHours = Number(approvedHours) || request.requestedHours || 0;
        request.approvedHours = finalHours;
        const schedules = await StudentSchedule.find({
          student: request.student,
          academicTerm: request.academicTerm,
        }).session(session);
        for (const sched of schedules) {
          sched.extraAllowedHours = (sched.extraAllowedHours || 0) + finalHours;
          sched.totalAllowedHours = (sched.totalAllowedHours || 0) + finalHours;
          sched.remainingHours = (sched.remainingHours || 0) + finalHours;
          await sched.save({ session });
        }
      }

      await request.save({ session });
      await syncStudentPendingStatus(request.student, session);
      return { request };
    });

    if (result.failure === 'NOT_FOUND') {
      return res.status(404).json({ success: false, error: { message: 'Request not found.' } });
    }
    if (result.failure === 'ALREADY_DECIDED') {
      return res.status(400).json({ success: false, error: {
        code: 'ALREADY_DECIDED', message: `This request has already been ${result.status}.`,
      } });
    }
    if (result.failure === 'FORBIDDEN') {
      return res.status(403).json({ success: false, error: {
        code: 'FORBIDDEN', message: 'You can only decide on requests from students assigned to you.',
      } });
    }
    return res.status(200).json({
      success: true,
      message: `Request successfully ${decision.toLowerCase()}.`,
      data: result.request,
    });
  } catch (error) {
    const transactionUnavailable = error?.code === 20 || error?.codeName === 'IllegalOperation'
      || /transactions are not supported|transaction numbers are only allowed|sessions are not supported/i.test(error?.message || '');
    if (transactionUnavailable) {
      return res.status(503).json({ success: false, error: {
        code: 'TRANSACTION_REQUIRED',
        message: 'The request was not changed because this database cannot provide an atomic workflow update.',
        hint: 'Use the configured replica-set database, then retry the decision.',
      } });
    }
    next(error);
  }
}