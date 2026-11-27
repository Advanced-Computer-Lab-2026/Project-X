import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import { isProbation, calculateAllowance, normalizeCode } from '../services/advisingAllowance.js';
import { SchedulingError, requireRule } from '../services/schedulingRules.js';
import { getExtraHoursDisplayStatus, historyEntry } from '../services/extraHoursStatus.js';
import { inTransaction } from '../services/advisingSlots.js';
import { notifyExtraHoursDecision } from '../services/extraHoursNotifications.js';
import { advanceAdvisingWorkflowRevision } from '../services/advisingWorkflowRevision.js';
import { canWithdrawExtraHours, pendingExtraHoursFilter, withdrawExtraHours } from '../services/extraHoursWithdrawal.js';
import { notifyCoordinatorsOfWorkflowTransition, logNoActiveCoordinatorRecipients } from '../services/coordinatorWorkflowNotifications.js';
import { loadExtraHoursCourseOptions, validateExtraHoursCourseSelection } from '../services/extraHoursCourseSelection.js';

export const REPEATED_COURSE_HOURLY_RATE = 1000;
export const NEW_COURSE_HOURLY_RATE = 800;
export const MAX_EXTRA_HOURS_NON_GRADUATING = 3;
export const MAX_TOTAL_HOURS = 34;

const objectId = (value) => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);

const fail = (res, status, code, message, hint) =>
  res.status(status).json({ success: false, error: { code, message, hint } });

export function calculateExtraHoursCostAndEligibility(student, requestedCourses, graduatingWithinOneYear, records = []) {
  // Rule 1: Probation students cannot receive extra hours
  if (isProbation(student)) {
    throw new SchedulingError(
      422,
      'Probation students cannot receive extra hours.',
      'Students on academic probation (GPA >= 3.70 or standing Probation) must focus on their reduced allowance and cannot be assigned extra hours.'
    );
  }

  // Standard allowance
  const { allowedHours } = calculateAllowance(student);
  const standardAllowance = Number(allowedHours) || 0;

  requireRule(
    Array.isArray(requestedCourses) && requestedCourses.length > 0,
    'At least one course must be specified for extra credit hours.',
    400,
    'Add one or more courses with their credit hours.'
  );

  // Match existing student course records (failed, unattended, or passed) to determine repeated vs new
  const previousCodes = new Set(records.map((r) => normalizeCode(r.courseCode)));

  let requestedHours = 0;
  const itemizedCost = [];

  for (const c of requestedCourses) {
    const code = normalizeCode(c.courseCode);
    requireRule(code.length > 0, 'Every requested course needs a valid course code.', 400);

    const hours = Number(c.creditHours);
    requireRule(
      Number.isFinite(hours) && hours > 0,
      `Course ${code} must have positive credit hours.`,
      400,
      'Specify valid credit hours (>= 1) for each course.'
    );

    requestedHours += hours;

    const isRepeated = previousCodes.has(code);
    const pricePerHour = isRepeated ? REPEATED_COURSE_HOURLY_RATE : NEW_COURSE_HOURLY_RATE;
    const subtotal = hours * pricePerHour;

    itemizedCost.push({
      courseCode: code,
      courseName: c.courseName ? String(c.courseName).trim() : '',
      creditHours: hours,
      isRepeated,
      pricePerHour,
      subtotal,
    });
  }

  const totalHours = standardAllowance + requestedHours;

  // Rule 2: Other students may not exceed 34 total hours
  if (totalHours > MAX_TOTAL_HOURS) {
    throw new SchedulingError(
      422,
      `Other students may not exceed 34 total hours. Standard allowance is ${standardAllowance}h, requested extra is ${requestedHours}h (${totalHours}h total).`,
      'Reduce the requested courses so the combined total does not exceed 34 credit hours.'
    );
  }

  // Rule 3: A student not graduating within one year may add at most three hours above the standard allowance
  if (!graduatingWithinOneYear && requestedHours > MAX_EXTRA_HOURS_NON_GRADUATING) {
    throw new SchedulingError(
      422,
      `A student not graduating within one year may add at most three hours above the standard allowance. Requested: ${requestedHours}h.`,
      'Limit the extra hours request to at most 3 credit hours, or specify that the student is graduating within one year.'
    );
  }

  // Rule 4: A student graduating within one year may add hours up to the 34-hour maximum
  const maxAllowedExtra = graduatingWithinOneYear
    ? Math.max(0, MAX_TOTAL_HOURS - standardAllowance)
    : Math.min(MAX_EXTRA_HOURS_NON_GRADUATING, Math.max(0, MAX_TOTAL_HOURS - standardAllowance));

  if (requestedHours > maxAllowedExtra) {
    throw new SchedulingError(
      422,
      `Requested extra hours (${requestedHours}h) exceed the maximum permitted extra allowance (${maxAllowedExtra}h).`,
      `Adjust requested courses to stay within ${maxAllowedExtra} extra credit hours.`
    );
  }

  const totalCost = itemizedCost.reduce((sum, item) => sum + item.subtotal, 0);

  const eligibilityChecks = {
    isProbation: false,
    standardAllowance,
    maxAllowedExtra,
    totalHours,
    eligible: true,
    remarks: graduatingWithinOneYear
      ? `Graduating within one year: may add up to ${maxAllowedExtra} extra hours (34h total max).`
      : `Standard progression: may add at most ${MAX_EXTRA_HOURS_NON_GRADUATING} extra hours above standard allowance.`,
  };

  return {
    requestedHours,
    standardAllowance,
    totalHours,
    itemizedCost,
    totalCost,
    eligibilityChecks,
  };
}

// ---------------------------------------------------------------- Req 83: Advisor requests extra credit hours
export async function getExtraHoursCourseOptions(req, res, next) {
  try {
    const { studentId } = req.params;
    const { termId } = req.query;
    if (!objectId(studentId) || !objectId(termId)) return fail(res, 400, 'INVALID_SELECTION_CONTEXT', 'Select a valid advising student and academic term.', 'Return to the student overview and select an academic term.');
    const [student, term] = await Promise.all([Student.findById(studentId), AcademicTerm.findById(termId)]);
    if (!student || student.type !== 'Advising') return fail(res, 404, 'ADVISING_STUDENT_NOT_FOUND', 'Advising student not found.', 'Choose an existing advising student.');
    if (!term) return fail(res, 404, 'TERM_NOT_FOUND', 'Academic term not found.', 'Refresh the term list and select a current term.');
    if (req.user?.role === 'ADVISOR' && String(student.advisor) !== String(req.user.id)) return fail(res, 403, 'FORBIDDEN', 'This student is not assigned to you.', 'Choose one of your assigned advising students.');
    const courses = await loadExtraHoursCourseOptions(student, term);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, data: { courses } });
  } catch (error) { next(error); }
}

export async function createExtraHoursRequest(req, res, next) {
  try {
    const { studentId, academicTermId, courses, graduatingWithinOneYear, reason } = req.body || {};

    if (!objectId(studentId)) {
      return fail(res, 400, 'INVALID_STUDENT_ID', 'A valid studentId is required.', 'Select an advising student.');
    }
    if (!objectId(academicTermId)) {
      return fail(res, 400, 'INVALID_TERM_ID', 'A valid academicTermId is required.', 'Choose an academic term.');
    }
    if (!Array.isArray(courses) || !courses.length || courses.some(c => !c || typeof c.courseCode !== 'string')) {
      return fail(res, 400, 'INVALID_COURSES', 'Select at least one valid course.', 'Choose courses from the student’s remaining-course list and enter their requested hours.');
    }

    const [student, term] = await Promise.all([
      Student.findById(studentId),
      AcademicTerm.findById(academicTermId),
    ]);

    if (!student || student.type !== 'Advising') {
      return fail(res, 404, 'ADVISING_STUDENT_NOT_FOUND', 'Advising student not found.', 'Choose a registered advising student.');
    }
    if (!term) {
      return fail(res, 404, 'TERM_NOT_FOUND', 'Academic term not found.', 'Select an active academic term.');
    }

    // Role check: Advisor can only request for their assigned students
    if (req.user?.role === 'ADVISOR' && String(student.advisor) !== String(req.user.id)) {
      return fail(
        res,
        403,
        'FORBIDDEN',
        'You can only request extra hours for your assigned advising students.',
        'Choose a student assigned to your advising roster.'
      );
    }

    // Load student's past course records to evaluate repeated vs new
    const records = await CourseRecord.find({ student: student._id }).lean();

    // Run rules calculation
    let breakdown = calculateExtraHoursCostAndEligibility(
      student,
      courses,
      Boolean(graduatingWithinOneYear),
      records
    );
    const options = await loadExtraHoursCourseOptions(student, term, records);
    const selectedCourses = validateExtraHoursCourseSelection(courses, options);
    breakdown = calculateExtraHoursCostAndEligibility(student, selectedCourses, Boolean(graduatingWithinOneYear), records);

    const submitted = await inTransaction(async (session) => {
      const existingPending = await ExtraHoursRequest.findOne({
        student: student._id,
        academicTerm: term._id,
        ...pendingExtraHoursFilter(),
      }).session(session);
      if (existingPending) return { conflict: true };
      const [extraRequest] = await ExtraHoursRequest.create([{
        student: student._id,
        advisor: req.user.id,
        academicTerm: term._id,
        courses: breakdown.itemizedCost,
        requestedHours: breakdown.requestedHours,
        standardAllowance: breakdown.standardAllowance,
        totalHours: breakdown.totalHours,
        graduatingWithinOneYear: Boolean(graduatingWithinOneYear),
        eligibilityChecks: breakdown.eligibilityChecks,
        itemizedCost: breakdown.itemizedCost,
        totalCost: breakdown.totalCost,
        reason: reason ? String(reason).trim() : '',
        coordinatorDecision: 'Pending',
        settlementOption: 'None',
        settlementStatus: 'Unsettled',
        statusHistory: [historyEntry('Submitted', { actorId: req.user.id, actorRole: req.user.role })],
      }], { session });
      await advanceAdvisingWorkflowRevision(student._id, session, { pendingRequestType: 'Extra Hours' });
      const notice = await notifyCoordinatorsOfWorkflowTransition({
        studentId: extraRequest.student,
        actorId: req.user.id,
        actorRole: req.user.role,
        eventAction: 'EXTRA_HOURS_REQUEST_SUBMITTED',
        eventKey: `extra-hours-request:${extraRequest._id}`,
        notificationType: 'EXTRA_HOURS_REQUEST_SUBMITTED',
        title: 'Extra-hours request submitted',
        message: 'An extra-hours request is awaiting Coordinator review.',
        relatedEntityId: extraRequest._id,
        details: { requestId: String(extraRequest._id), academicTermId: String(extraRequest.academicTerm) },
        session,
      });
      return { extraRequest, notice };
    });
    if (submitted.conflict) {
      return fail(res, 409, 'DUPLICATE_PENDING_REQUEST',
        'A pending extra-hours request already exists for this student and term.',
        'Wait for the Coordinator to review the existing request, or withdraw it first.');
    }
    logNoActiveCoordinatorRecipients(submitted.notice);
    const extraRequest = submitted.extraRequest;

    const populated = await ExtraHoursRequest.findById(extraRequest._id)
      .populate('student', 'studentId fullName email major semester gpa standing advisor')
      .populate('advisor', 'fullName email')
      .populate('academicTerm', 'name termStart termEnd')
      .lean();

    return res.status(201).json({
      success: true,
      data: populated,
      message: 'Extra credit hours request submitted for Coordinator review.',
    });
  } catch (error) {
    if (error instanceof SchedulingError) {
      return fail(res, error.status, 'EXTRA_HOURS_RULE_ERROR', error.message, error.hint);
    }
    next(error);
  }
}

// ---------------------------------------------------------------- Req 84, 85, 86: Coordinator views, searches and filters
export async function getExtraHoursRequests(req, res, next) {
  try {
    const { studentId, q, advisorId, decision, settlementOption, settlementStatus, termId } = req.query;
    const query = {};

    if (termId && objectId(termId)) query.academicTerm = termId;
    if (decision === 'Withdrawn') query.withdrawnAt = { $ne: null };
    else if (decision && ['Pending', 'Approved', 'Rejected'].includes(decision)) {
      query.coordinatorDecision = decision;
      query.withdrawnAt = null;
    }
    if (settlementOption && settlementOption !== 'All') {
      query.settlementOption = settlementOption;
    }
    if (settlementStatus && settlementStatus !== 'All') {
      query.settlementStatus = settlementStatus;
    }

    // Role-based scoping: Advisors see only their assigned students' requests
    if (req.user?.role === 'ADVISOR') {
      query.advisor = req.user.id;
    } else if (advisorId && objectId(advisorId)) {
      query.advisor = advisorId;
    }

    // Search by student ID, name, email, or direct ObjectId
    const searchTerm = (studentId || q || '').trim();
    if (searchTerm) {
      if (objectId(searchTerm)) {
        query.student = searchTerm;
      } else {
        const matchingStudents = await Student.find({
          type: 'Advising',
          $or: [
            { studentId: new RegExp(searchTerm, 'i') },
            { fullName: new RegExp(searchTerm, 'i') },
            { email: new RegExp(searchTerm, 'i') },
          ],
        }).select('_id');
        const studentIds = matchingStudents.map((s) => s._id);
        query.student = { $in: studentIds };
      }
    }

    const requests = await ExtraHoursRequest.find(query)
      .populate('student', 'studentId fullName email major semester gpa standing advisor')
      .populate('advisor', 'fullName email')
      .populate('coordinator', 'fullName email')
      .populate('academicTerm', 'name termStart termEnd')
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      data: {
        requests: requests.map(request => ({ ...request, displayStatus: getExtraHoursDisplayStatus(request).displayStatus,
          canWithdraw: req.user?.role === 'ADVISOR' && String(request.advisor?._id || request.advisor) === String(req.user.id) && canWithdrawExtraHours(request) })),
        count: requests.length,
      },
    });
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------- Req 84: View request details
export async function getExtraHoursRequestById(req, res, next) {
  try {
    const { requestId } = req.params;
    if (!objectId(requestId)) {
      return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid request ID.', 'Provide a valid request identifier.');
    }

    const request = await ExtraHoursRequest.findById(requestId)
      .populate('student', 'studentId fullName email major semester gpa standing advisor')
      .populate('advisor', 'fullName email')
      .populate('coordinator', 'fullName email')
      .populate('academicTerm', 'name termStart termEnd')
      .lean();

    if (!request) {
      return fail(res, 404, 'REQUEST_NOT_FOUND', 'Extra-hours request not found.', 'Check the request ID.');
    }

    if (req.user?.role === 'ADVISOR' && String(request.advisor?._id || request.advisor) !== String(req.user.id)) {
      return fail(res, 403, 'FORBIDDEN', 'You can only view extra-hours requests for your assigned students.', 'Open requests for your students.');
    }

    return res.status(200).json({ success: true, data: { ...request, displayStatus: getExtraHoursDisplayStatus(request).displayStatus,
      canWithdraw: req.user?.role === 'ADVISOR' && canWithdrawExtraHours(request) } });
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------- Req 87: Coordinator approves or rejects
export async function decideExtraHoursRequest(req, res, next) {
  try {
    const { requestId } = req.params;
    const { decision, responseNote } = req.body || {};

    if (!objectId(requestId)) {
      return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid request ID.', 'Provide a valid request identifier.');
    }
    if (!['Approved', 'Rejected'].includes(decision)) {
      return fail(res, 400, 'INVALID_DECISION', 'Decision must be either Approved or Rejected.', 'Choose Approved or Rejected.');
    }
    if (decision === 'Rejected' && (!responseNote || !String(responseNote).trim())) {
      return fail(
        res,
        400,
        'NOTE_REQUIRED',
        'A response note explaining the rejection is required.',
        'Provide constructive feedback explaining why the extra-hours request was rejected.'
      );
    }

    const result = await inTransaction(async (session) => {
      const request = await ExtraHoursRequest.findById(requestId).session(session);
      if (!request) return { failure: 'NOT_FOUND' };
      if (!canWithdrawExtraHours(request)) {
        return { failure: 'ALREADY_DECIDED', decision: request.withdrawnAt ? 'withdrawn' : request.coordinatorDecision };
      }

      request.coordinatorDecision = decision;
      request.responseNote = responseNote ? String(responseNote).trim() : '';
      request.coordinator = req.user.id;
      request.decidedAt = new Date();
      request.statusHistory = [...(request.statusHistory || []), historyEntry(decision, { actorId: req.user.id, actorRole: req.user.role, note: request.responseNote, at: request.decidedAt })];

      if (decision === 'Approved') {
        // Re-confirm eligibility rules and itemized cost inside the same transaction as the decision.
        const [student, term] = await Promise.all([
          Student.findById(request.student).session(session),
          AcademicTerm.findById(request.academicTerm).session(session),
        ]);
        if (!student || !term) return { failure: 'REQUEST_CONTEXT_CHANGED' };
        const records = await CourseRecord.find({ student: request.student }).session(session).lean();
        const options = await loadExtraHoursCourseOptions(student, term, records, session);
        const selectedCourses = validateExtraHoursCourseSelection(request.courses, options);
        const rechecked = calculateExtraHoursCostAndEligibility(
          student,
          selectedCourses,
          request.graduatingWithinOneYear,
          records
        );

        request.itemizedCost = rechecked.itemizedCost;
        request.totalCost = rechecked.totalCost;
        request.eligibilityChecks = rechecked.eligibilityChecks;
        request.settlementStatus = 'Unsettled';
        await advanceAdvisingWorkflowRevision(request.student, session, {
          workflowStatus: 'Awaiting Payment Choice',
          pendingRequestType: 'None',
        });
      } else {
        await advanceAdvisingWorkflowRevision(request.student, session, { pendingRequestType: 'None' });
      }

      await request.save({ session });
      await notifyExtraHoursDecision({ request, decision, actorId: req.user.id, actorRole: req.user.role, session });
      return { requestId: request._id };
    });

    if (result.failure === 'NOT_FOUND') {
      return fail(res, 404, 'REQUEST_NOT_FOUND', 'Extra-hours request not found.', 'Check the request ID.');
    }
    if (result.failure === 'ALREADY_DECIDED') {
      return fail(
        res,
        409,
        'ALREADY_DECIDED',
        'This request has already been withdrawn, decided, or opened for settlement.',
        'Decisions can only be made on Pending requests.'
      );
    }
    if (result.failure === 'REQUEST_CONTEXT_CHANGED') {
      return fail(res, 409, 'REQUEST_CONTEXT_CHANGED', 'The student or academic term is no longer available.', 'Refresh the request and verify its student and term before approving.');
    }

    const populated = await ExtraHoursRequest.findById(result.requestId)
      .populate('student', 'studentId fullName email major semester gpa standing advisor')
      .populate('advisor', 'fullName email')
      .populate('coordinator', 'fullName email')
      .populate('academicTerm', 'name termStart termEnd')
      .lean();

    return res.status(200).json({
      success: true,
      message: `Extra-hours request successfully ${decision.toLowerCase()}.`,
      data: populated,
    });
  } catch (error) {
    if (error instanceof SchedulingError) {
      return fail(res, error.status, 'EXTRA_HOURS_RULE_ERROR', error.message, error.hint);
    }
    next(error);
  }
}

// FR96: only the submitting Advisor can withdraw an undecided request.
export async function withdrawExtraHoursRequest(req, res) {
  if (!objectId(req.params.requestId)) return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid request ID.', 'Select a request from your extra-hours list.');
  try {
    const result = await withdrawExtraHours({ requestId: req.params.requestId, advisorId: req.auth.id });
    if (result.status) return fail(res, result.status, result.code, result.message, result.hint);
    return res.json({ success: true, data: { _id: result.request._id, withdrawnAt: result.request.withdrawnAt,
      withdrawnBy: result.request.withdrawnBy, displayStatus: 'Withdrawn', canWithdraw: false }, message: 'Extra-hours request withdrawn.' });
  } catch {
    return fail(res, 500, 'WITHDRAWAL_FAILED', 'The request could not be withdrawn.', 'Reload the request to check its current status, then retry if it is still Pending.');
  }
}

// ---------------------------------------------------------------- Req 88: Advising Student views approved extra-hours request
export async function getMyExtraHoursRequests(req, res, next) {
  try {
    const studentId = req.auth.id;
    const { termId } = req.query;

    const query = { student: studentId };
    if (termId && objectId(termId)) query.academicTerm = termId;

    const requests = await ExtraHoursRequest.find(query)
      .populate('advisor', 'fullName email')
      .populate('coordinator', 'fullName email')
      .populate('academicTerm', 'name termStart termEnd')
      .sort({ createdAt: -1 })
      .lean();

    const settledReqIds = requests
      .filter((r) => ['Settled', 'Deferred', 'Refunded', 'Cancelled'].includes(r.settlementStatus))
      .map((r) => r._id);

    const reversalByRequestId = new Map();
    if (settledReqIds.length > 0) {
      const settlements = await ExtraHoursSettlement.find({
        request: { $in: settledReqIds },
        status: { $in: ['SUCCEEDED', 'OUTSTANDING', 'REFUNDED', 'CANCELLED'] },
      })
        .sort({ attempt: -1 })
        .select('request status reversalRequest')
        .lean();
      for (const s of settlements) {
        const key = String(s.request);
        if (!reversalByRequestId.has(key)) {
          reversalByRequestId.set(key, s.reversalRequest || { status: 'NONE' });
        }
      }
    }

    // Map requests, ensuring approved requests provide full itemized breakdown
    const formatted = requests.map((reqDoc) => ({
      id: String(reqDoc._id),
      term: reqDoc.academicTerm ? { id: String(reqDoc.academicTerm._id), name: reqDoc.academicTerm.name } : null,
      advisor: reqDoc.advisor ? { id: String(reqDoc.advisor._id), fullName: reqDoc.advisor.fullName, email: reqDoc.advisor.email } : null,
      coordinator: reqDoc.coordinator ? { id: String(reqDoc.coordinator._id), fullName: reqDoc.coordinator.fullName, email: reqDoc.coordinator.email } : null,
      requestedHours: reqDoc.requestedHours,
      standardAllowance: reqDoc.standardAllowance,
      totalHours: reqDoc.totalHours,
      graduatingWithinOneYear: reqDoc.graduatingWithinOneYear,
      coordinatorDecision: reqDoc.coordinatorDecision,
      responseNote: reqDoc.responseNote,
      decidedAt: reqDoc.decidedAt,
      settlementOption: reqDoc.settlementOption,
      settlementStatus: reqDoc.settlementStatus,
      settledAt: reqDoc.settledAt,
      displayStatus: getExtraHoursDisplayStatus(reqDoc).displayStatus,
      reversalRequest: reversalByRequestId.get(String(reqDoc._id)) || { status: 'NONE' },
      courses: (reqDoc.courses || []).map((c) => ({
        courseCode: c.courseCode,
        courseName: c.courseName,
        creditHours: c.creditHours,
        isRepeated: c.isRepeated,
        pricePerHour: c.pricePerHour,
        subtotal: c.subtotal,
      })),
      itemizedCost: (reqDoc.itemizedCost || []).map((c) => ({
        courseCode: c.courseCode,
        courseName: c.courseName,
        creditHours: c.creditHours,
        isRepeated: c.isRepeated,
        pricePerHour: c.pricePerHour,
        subtotal: c.subtotal,
      })),
      totalCost: reqDoc.totalCost,
      createdAt: reqDoc.createdAt,
    }));

    return res.status(200).json({
      success: true,
      data: formatted,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMyExtraHoursRequestById(req, res, next) {
  try {
    const studentId = req.auth.id;
    const { requestId } = req.params;

    if (!objectId(requestId)) {
      return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid request ID.', 'Provide a valid request identifier.');
    }

    const reqDoc = await ExtraHoursRequest.findOne({ _id: requestId, student: studentId })
      .populate('advisor', 'fullName email')
      .populate('coordinator', 'fullName email')
      .populate('academicTerm', 'name termStart termEnd')
      .lean();

    if (!reqDoc) {
      return fail(res, 404, 'REQUEST_NOT_FOUND', 'Extra-hours request not found.', 'Check the request ID.');
    }

    return res.status(200).json({
      success: true,
      data: {
        id: String(reqDoc._id),
        term: reqDoc.academicTerm ? { id: String(reqDoc.academicTerm._id), name: reqDoc.academicTerm.name } : null,
        advisor: reqDoc.advisor ? { id: String(reqDoc.advisor._id), fullName: reqDoc.advisor.fullName, email: reqDoc.advisor.email } : null,
        coordinator: reqDoc.coordinator ? { id: String(reqDoc.coordinator._id), fullName: reqDoc.coordinator.fullName, email: reqDoc.coordinator.email } : null,
        requestedHours: reqDoc.requestedHours,
        standardAllowance: reqDoc.standardAllowance,
        totalHours: reqDoc.totalHours,
        graduatingWithinOneYear: reqDoc.graduatingWithinOneYear,
        coordinatorDecision: reqDoc.coordinatorDecision,
        responseNote: reqDoc.responseNote,
        decidedAt: reqDoc.decidedAt,
        settlementOption: reqDoc.settlementOption,
        settlementStatus: reqDoc.settlementStatus,
        settledAt: reqDoc.settledAt,
        displayStatus: getExtraHoursDisplayStatus(reqDoc).displayStatus,
        courses: reqDoc.courses,
        itemizedCost: reqDoc.itemizedCost,
        totalCost: reqDoc.totalCost,
        createdAt: reqDoc.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
}
