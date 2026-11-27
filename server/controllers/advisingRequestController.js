import mongoose from 'mongoose';
import AdvisingRequest, {
  MANDATORY_REMOVAL_REASON_CATEGORIES,
  REQUEST_STATUSES,
} from '../models/AdvisingRequest.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseRecord from '../models/CourseRecord.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import { ROLES } from '../constants/identity.js';
import {
  latestAttemptsByCode,
  normalizeCode,
  passedCodeSet,
} from '../services/advisingAllowance.js';
import { validateScheduleDetailed, issueToString } from '../services/advisingValidation.js';
import { deriveScheduleWorkflow } from '../services/advisingStatus.js';
import { inTransaction } from '../services/advisingSlots.js';
import { advanceAdvisingWorkflowRevision } from '../services/advisingWorkflowRevision.js';
import { notifyCoordinatorsOfWorkflowTransition, logNoActiveCoordinatorRecipients } from '../services/coordinatorWorkflowNotifications.js';
import { mandatoryCourseRecords, removalEvidence, removalReasonIssue } from '../services/mandatoryRemoval.js';
import { findAdvisingStudent } from './advisingStudentController.js';

const MAX_REASON_LENGTH = 2000;
const MAX_SEARCH_LENGTH = 100;

const fail = (res, status, code, message, hint) =>
  res.status(status).json({ success: false, error: { code, message, hint } });

const isTransactionUnsupported = (error) =>
  error?.code === 20 ||
  error?.codeName === 'IllegalOperation' ||
  /transaction numbers are only allowed|transactions are not supported|replica set|sessions are not supported/i.test(
    error?.message || ''
  );

function handleTransactionError(error, res, next) {
  if (isTransactionUnsupported(error)) {
    return fail(
      res,
      503,
      'TRANSACTION_REQUIRED',
      'The request was not changed because this database cannot provide an atomic workflow update.',
      'Use the configured replica-set database, then retry the request.'
    );
  }
  return next(error);
}

const isObjectId = (value) =>
  typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);

const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function buildCourseCodeRegex(rawCode = '', { exact = true } = {}) {
  const clean = String(rawCode).trim();
  const match = clean.match(/^([A-Za-z]+)\s*(\d.*)$/);
  const pattern = match
    ? `${escapeRegex(match[1])}\\s*${escapeRegex(match[2])}`
    : escapeRegex(clean).replace(/\s+/g, '\\s*');
  return new RegExp(exact ? `^${pattern}$` : pattern, 'i');
}

function parseDate(value, label, endOfDay = false) {
  if (!value) return { date: null };
  const raw = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return { error: `Choose a valid ${label} date in YYYY-MM-DD format.` };
  }
  const date = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    return { error: `Choose a valid ${label} date in YYYY-MM-DD format.` };
  }
  if (endOfDay) date.setUTCDate(date.getUTCDate() + 1);
  return { date };
}

async function syncStudentPendingStatus(studentId, session) {
  if (!session) throw new Error('Advising request transitions require a transaction session.');
  let query = AdvisingRequest.findOne({
    student: studentId,
    status: 'Pending',
  }).sort({ createdAt: -1 });

  query = query.session(session);

  const pending = await query;
  await advanceAdvisingWorkflowRevision(studentId, session, {
    pendingRequestType: pending ? pending.requestType : 'None',
  });
}

async function releaseCourseEntrySeats(entry, session = null) {
  if (!entry?.offeringId) return;
  let findQuery = CourseOffering.findById(entry.offeringId);
  if (session && typeof findQuery.session === 'function') {
    findQuery = findQuery.session(session);
  }
  const offering = await findQuery;
  if (!offering) return;

  for (const assigned of entry.slots || []) {
    const slot = offering.scheduleSlots?.id
      ? offering.scheduleSlots.id(assigned.slotId)
      : (offering.scheduleSlots || []).find((s) => String(s._id) === String(assigned.slotId));
    if (slot && (slot.enrolledCount || 0) > 0) {
      slot.enrolledCount -= 1;
    }
  }
  if ((offering.enrolledCount || 0) > 0) {
    offering.enrolledCount -= 1;
  }
  await offering.save(session ? { session } : {});
}

// FR 69: Approval removes the course from the mandatory list and any unprocessed draft schedule.
export async function removeCourseFromUnprocessedDrafts({
  studentId,
  courseCode,
  session = null,
  validateSchedule = null,
} = {}) {
  const targetCode = normalizeCode(courseCode);
  let findQuery = StudentSchedule.find({
    student: studentId,
    status: { $in: ['Draft', 'Ready for Student Review'] },
  });
  if (session && typeof findQuery.session === 'function') {
    findQuery = findQuery.session(session);
  }

  const schedules = (await findQuery) || [];
  let removedCount = 0;

  for (const schedule of schedules) {
    const matchingEntries = (schedule.courses || []).filter(
      (entry) => normalizeCode(entry.courseCode) === targetCode
    );
    if (!matchingEntries.length) continue;

    for (const entry of matchingEntries) {
      await releaseCourseEntrySeats(entry, session);
    }

    schedule.courses = (schedule.courses || []).filter(
      (entry) => normalizeCode(entry.courseCode) !== targetCode
    );

    if (schedule.status === 'Ready for Student Review') {
      await AdvisingSlotChangeRequest.updateMany(
        {
          schedule: schedule._id,
          courseCode: buildCourseCodeRegex(courseCode, { exact: true }),
          status: 'Pending',
        },
        {
          $set: {
            status: 'Rejected',
            responseNote: 'Closed automatically because the mandatory course was approved for removal.',
            respondedAt: new Date(),
          },
        },
        session ? { session } : {}
      ).catch(() => {});
    }

    // Recompute draft validation issues when DB context (or an injected validator) is available.
    const validator =
      validateSchedule || (mongoose.connection?.readyState === 1 ? validateScheduleDetailed : null);
    if (validator) {
      try {
        const detailed = await validator(schedule);
        schedule.validationIssues = detailed.map(issueToString);
        if (
          schedule.status === 'Ready for Student Review' &&
          (!schedule.courses.length || detailed.length > 0)
        ) {
          schedule.status = 'Draft';
          schedule.complete = false;
        }
      } catch {
        if (schedule.status === 'Ready for Student Review' && !schedule.courses.length) {
          schedule.status = 'Draft';
          schedule.complete = false;
        }
      }
    } else if (schedule.status === 'Ready for Student Review' && !schedule.courses.length) {
      schedule.status = 'Draft';
      schedule.complete = false;
    }

    await schedule.save(session ? { session } : {});
    removedCount += 1;

    if (mongoose.connection?.readyState === 1) {
      try {
        const studentDoc = await Student.findById(studentId)
          .select('workflowStatus blockingStep')
          .session(session || undefined)
          .lean();
        if (studentDoc && ['Not Started', 'Draft', 'Ready for Student Review', 'Change Request Pending'].includes(studentDoc.workflowStatus)) {
          const derived = await deriveScheduleWorkflow(studentDoc, schedule);
          await Student.updateOne(
            { _id: studentId },
            { $set: { workflowStatus: derived.workflowStatus, blockingStep: derived.blockingStep } },
            session ? { session } : {}
          );
        }
      } catch {
        // Non-fatal workflow projection refresh.
      }
    }
  }

  return removedCount;
}

const populateRequestQuery = (query) =>
  query
    .populate('student', 'studentId fullName email major semester gpa standing advisor')
    .populate('requestedBy', 'fullName email role')
    .populate('academicTerm', 'name termStart termEnd')
    .populate('respondedBy', 'fullName email role');

// Exact ID lookup for the dedicated request form; no unsolicited student directory.
export async function getMandatoryRemovalContext(req, res, next) {
  try {
    const found = await findAdvisingStudent(req.params.studentId);
    if (!found.student) return fail(res, found.status, found.code, found.message, found.hint);
    const student = found.student;
    if (String(student.advisor?._id || student.advisor) !== String(req.user.id)) {
      return fail(res, 403, 'FORBIDDEN', 'This student is not assigned to you.', 'Use the ID of one of your assigned advising students.');
    }
    const [records, pending] = await Promise.all([
      CourseRecord.find({ student: student._id }).lean(),
      AdvisingRequest.find({ student: student._id, requestType: 'Mandatory Course Removal', status: 'Pending' }).select('courseCode').lean(),
    ]);
    const pendingCodes = new Set(pending.map(item => normalizeCode(item.courseCode)));
    const candidates = mandatoryCourseRecords(records).map(record => {
      const evidence = removalEvidence(records, record.courseCode);
      return { _id: record._id, courseCode: record.courseCode, courseName: record.courseName, creditHours: record.creditHours,
        status: record.status, grade: record.grade, term: record.term, academicYear: record.academicYear,
        pending: pendingCodes.has(normalizeCode(record.courseCode)), evidence,
        reasons: MANDATORY_REMOVAL_REASON_CATEGORIES.map(category => ({ category, issue: removalReasonIssue(category, evidence) })) };
    });
    return res.json({ success: true, data: { student: { _id: student._id, studentId: student.studentId, fullName: student.fullName, major: student.major, semester: student.semester },
      candidates, evidence: removalEvidence(records, '') } });
  } catch (error) { next(error); }
}

// ---------------------------------------------------------------- FR 64: Advisor submits removal request

export async function createMandatoryRemovalRequest(req, res, next) {
  try {
    if (req.user?.role !== ROLES.ADVISOR) {
      return fail(
        res,
        403,
        'FORBIDDEN',
        'Only an Advisor can submit a mandatory-course removal request.',
        'Sign in as the student’s assigned Advisor to submit this request.'
      );
    }

    const { studentId, academicTermId, courseCode, reasonCategory = '', reason } = req.body || {};

    if (!isObjectId(studentId)) {
      return fail(
        res,
        400,
        'INVALID_STUDENT_ID',
        'A valid studentId is required.',
        'Select an advising student from your roster.'
      );
    }

    if (academicTermId !== undefined && academicTermId !== null && academicTermId !== '') {
      if (!isObjectId(academicTermId)) {
        return fail(
          res,
          400,
          'INVALID_TERM_ID',
          'The selected academicTermId is invalid.',
          'Choose a valid academic term.'
        );
      }
    }

    if (typeof courseCode !== 'string' || !courseCode.trim()) {
      return fail(
        res,
        400,
        'COURSE_CODE_REQUIRED',
        'Course code is required for a mandatory course removal request.',
        'Select one of the student’s mandatory (failed or unattended) courses.'
      );
    }

    const trimmedReasonCategory = typeof reasonCategory === 'string' ? reasonCategory.trim() : '';
    if (
      trimmedReasonCategory &&
      !MANDATORY_REMOVAL_REASON_CATEGORIES.includes(trimmedReasonCategory)
    ) {
      return fail(
        res,
        400,
        'INVALID_REASON_CATEGORY',
        'Choose a valid mandatory course removal reason category.',
        'Select one of the valid makeup or deferral cases.'
      );
    }

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (!trimmedReason) {
      return fail(
        res,
        400,
        'REASON_REQUIRED',
        'A reason explaining why this mandatory course should be removed is required.',
        'Describe the makeup eligibility or deferral case.'
      );
    }
    if (trimmedReason.length > MAX_REASON_LENGTH) {
      return fail(
        res,
        400,
        'REASON_TOO_LONG',
        `Reason cannot exceed ${MAX_REASON_LENGTH} characters.`,
        'Shorten the explanation and try again.'
      );
    }

    const [student, term] = await Promise.all([
      Student.findById(studentId),
      academicTermId ? AcademicTerm.findById(academicTermId) : Promise.resolve(null),
    ]);

    if (!student || student.type !== 'Advising') {
      return fail(
        res,
        404,
        'ADVISING_STUDENT_NOT_FOUND',
        'Advising student not found.',
        'Select a registered advising student.'
      );
    }

    if (String(student.advisor) !== String(req.user.id)) {
      return fail(
        res,
        403,
        'FORBIDDEN',
        'You can only request mandatory course removal for your assigned advising students.',
        'Open a student assigned to you.'
      );
    }

    if (academicTermId && !term) {
      return fail(
        res,
        404,
        'ACADEMIC_TERM_NOT_FOUND',
        'Academic term not found.',
        'Select a valid academic term.'
      );
    }

    // Verify course is genuinely mandatory (latest attempt failed or unattended, not passed later, removal not approved).
    const records = await CourseRecord.find({ student: student._id }).lean();
    const latestMap = latestAttemptsByCode(records);
    const passedSet = passedCodeSet(records);
    const targetCode = normalizeCode(courseCode);
    const latestAttempt = latestMap.get(targetCode);

    if (
      !latestAttempt ||
      passedSet.has(targetCode) ||
      !['failed', 'unattended'].includes(latestAttempt.status)
    ) {
      return fail(
        res,
        422,
        'NOT_A_MANDATORY_COURSE',
        `${courseCode.trim()} is not currently a failed or unattended mandatory course for this student.`,
        'Only failed or unattended courses whose latest attempt has not been passed qualify as mandatory.'
      );
    }

    if (latestAttempt.removalApproved) {
      return fail(
        res,
        409,
        'REMOVAL_ALREADY_APPROVED',
        `A removal request for ${latestAttempt.courseCode} has already been approved.`,
        'This course has already been removed from the mandatory list.'
      );
    }

    const evidence = removalEvidence(records, courseCode);
    const reasonIssue = removalReasonIssue(trimmedReasonCategory, evidence);
    if (reasonIssue) return fail(res, 422, reasonIssue.code, reasonIssue.message, reasonIssue.hint);

    const existingPending = await AdvisingRequest.findOne({
      student: student._id,
      requestType: 'Mandatory Course Removal',
      courseCode: buildCourseCodeRegex(latestAttempt.courseCode, { exact: true }),
      status: 'Pending',
    });

    if (existingPending) {
      return fail(
        res,
        409,
        'DUPLICATE_PENDING_REQUEST',
        `A pending mandatory-course removal request for ${latestAttempt.courseCode} already exists for this student.`,
        'Wait for the Coordinator to decide on the existing request.'
      );
    }

    const created = await inTransaction(async (session) => {
      // Recheck inside the write transaction. If two submissions race, the
      // student workflowRevision write below forces a retry, which sees the
      // winner's pending request before creating another one.
      const pending = await AdvisingRequest.findOne({
        student: student._id,
        requestType: 'Mandatory Course Removal',
        courseCode: latestAttempt.courseCode,
        status: 'Pending',
      }).session(session);
      if (pending) return { conflict: true };
      const docs = await AdvisingRequest.create(
        [
          {
            student: student._id,
            requestedBy: req.user.id,
            academicTerm: term?._id || null,
            requestType: 'Mandatory Course Removal',
            courseCode: latestAttempt.courseCode,
            courseName: latestAttempt.courseName || '',
            reasonCategory: trimmedReasonCategory,
            removalEvidence: evidence,
            reason: trimmedReason,
            status: 'Pending',
          },
        ],
        { session }
      );
      const doc = Array.isArray(docs) ? docs[0] : docs;
      await syncStudentPendingStatus(student._id, session);
      const notice = await notifyCoordinatorsOfWorkflowTransition({
        studentId: doc.student,
        actorId: req.user.id,
        actorRole: req.user.role,
        eventAction: 'MANDATORY_COURSE_REMOVAL_SUBMITTED',
        eventKey: `mandatory-course-removal:${doc._id}`,
        notificationType: 'MANDATORY_COURSE_REMOVAL_SUBMITTED',
        title: 'Mandatory-course removal request submitted',
        message: 'A mandatory-course removal request is awaiting Coordinator review.',
        relatedEntityId: doc._id,
        details: { requestId: String(doc._id), requestType: doc.requestType, courseCode: doc.courseCode },
        session,
      });
      return { doc, notice };
    });

    if (created.conflict) {
      return fail(res, 409, 'DUPLICATE_PENDING_REQUEST',
        `A pending mandatory-course removal request for ${latestAttempt.courseCode} already exists for this student.`,
        'Wait for the Coordinator to decide on the existing request.');
    }

    logNoActiveCoordinatorRecipients(created.notice);
    const populated = await populateRequestQuery(AdvisingRequest.findById(created.doc._id)).lean();

    return res.status(201).json({
      success: true,
      message: 'Mandatory-course removal request submitted for Coordinator review.',
      data: populated || created.doc,
    });
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------- FR 65–67: List, Search & Filter

export async function getAdvisingRequestsStaff(req, res, next) {
  try {
    const {
      termId,
      status,
      studentId,
      q,
      advisorId,
      submittedFrom,
      submittedTo,
    } = req.query || {};

    if (status && !REQUEST_STATUSES.includes(status)) {
      return fail(
        res,
        400,
        'INVALID_STATUS',
        `Choose a valid status (${REQUEST_STATUSES.join(', ')}).`,
        'Reset the status filter and try again.'
      );
    }

    if (advisorId && !isObjectId(advisorId)) {
      return fail(
        res,
        400,
        'INVALID_ADVISOR_ID',
        'Choose a valid Advisor from the filter list.',
        'Select an Advisor or clear the Advisor filter.'
      );
    }

    const fromParsed = parseDate(submittedFrom, 'start', false);
    if (fromParsed.error) {
      return fail(res, 400, 'INVALID_DATE', fromParsed.error, 'Use YYYY-MM-DD format.');
    }
    const toParsed = parseDate(submittedTo, 'end', true);
    if (toParsed.error) {
      return fail(res, 400, 'INVALID_DATE', toParsed.error, 'Use YYYY-MM-DD format.');
    }
    if (fromParsed.date && toParsed.date && fromParsed.date >= toParsed.date) {
      return fail(
        res,
        400,
        'INVALID_DATE_RANGE',
        'The submission date range is invalid.',
        'Choose an end date on or after the start date.'
      );
    }

    const andConditions = [{ requestType: 'Mandatory Course Removal' }];

    if (termId && isObjectId(termId)) {
      andConditions.push({ academicTerm: termId });
    }
    if (status) {
      andConditions.push({ status });
    }
    if (studentId) {
      if (!isObjectId(studentId)) {
        return fail(res, 400, 'INVALID_STUDENT_ID', 'Invalid studentId filter.');
      }
      andConditions.push({ student: studentId });
    }
    if (fromParsed.date || toParsed.date) {
      andConditions.push({
        createdAt: {
          ...(fromParsed.date ? { $gte: fromParsed.date } : {}),
          ...(toParsed.date ? { $lt: toParsed.date } : {}),
        },
      });
    }

    // Role-based access: Coordinator views all requests (FR 65-67); Advisor views only own/assigned requests read-only.
    if (req.user?.role === ROLES.ADVISOR) {
      const assignedStudents = await Student.find({ advisor: req.user.id }).select('_id').lean();
      const assignedIds = assignedStudents.map((s) => s._id);
      andConditions.push({
        $or: [
          { requestedBy: req.user.id },
          ...(assignedIds.length ? [{ student: { $in: assignedIds } }] : []),
        ],
      });
    } else if (advisorId) {
      // The filter identifies who submitted the request, not the student's current advisor.
      andConditions.push({ requestedBy: advisorId });
    }

    // FR 66: Search by student ID, course code, or Advisor name/GUC email.
    const searchStr = typeof q === 'string' ? q.trim().slice(0, MAX_SEARCH_LENGTH) : '';
    if (searchStr) {
      const textPattern = new RegExp(escapeRegex(searchStr), 'i');
      const coursePattern = buildCourseCodeRegex(searchStr, { exact: false });

      const [matchedStudents, matchedAdvisors] = await Promise.all([
        Student.find({
          $or: [
            { studentId: textPattern },
            { fullName: textPattern },
            { email: textPattern },
          ],
        })
          .select('_id')
          .lean(),
        User.find({
          role: ROLES.ADVISOR,
          $or: [{ fullName: textPattern }, { email: textPattern }],
        })
          .select('_id')
          .lean(),
      ]);

      const searchOr = [{ courseCode: coursePattern }];
      if (matchedStudents.length) {
        searchOr.push({ student: { $in: matchedStudents.map((s) => s._id) } });
      }
      if (matchedAdvisors.length) {
        const advisorIds = matchedAdvisors.map((a) => a._id);
        searchOr.push({ requestedBy: { $in: advisorIds } });
      }
      andConditions.push({ $or: searchOr });
    }

    const query = andConditions.length === 1 ? andConditions[0] : { $and: andConditions };
    const requests = await populateRequestQuery(AdvisingRequest.find(query))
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

// ---------------------------------------------------------------- FR 68: View Request Details

export async function getAdvisingRequestByIdStaff(req, res, next) {
  try {
    const { requestId } = req.params;
    if (!isObjectId(requestId)) {
      return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid requestId.');
    }

    const request = await populateRequestQuery(AdvisingRequest.findById(requestId)).lean();
    if (!request || request.requestType !== 'Mandatory Course Removal') {
      return fail(res, 404, 'REQUEST_NOT_FOUND', 'Mandatory-course removal request not found.');
    }

    if (req.user?.role === ROLES.ADVISOR) {
      const ownerId =
        request.requestedBy?._id ||
        request.requestedBy ||
        request.student?.advisor?._id ||
        request.student?.advisor;
      if (String(ownerId) !== String(req.user.id)) {
        return fail(
          res,
          403,
          'FORBIDDEN',
          'You can only view mandatory-course removal requests for your assigned students.',
          'Open a request submitted for your students.'
        );
      }
    }

    // Attach helpful context for Coordinator review (whether course sits inside an unprocessed draft)
    let unprocessedDrafts = [];
    if (request.student?._id && request.courseCode) {
      try {
        const drafts = await StudentSchedule.find({
          student: request.student._id,
          status: { $in: ['Draft', 'Ready for Student Review'] },
        })
          .populate('academicTerm', 'name')
          .select('academicTerm status courses.courseCode')
          .lean();
        const target = normalizeCode(request.courseCode);
        unprocessedDrafts = (drafts || [])
          .filter((d) => (d.courses || []).some((c) => normalizeCode(c.courseCode) === target))
          .map((d) => ({
            scheduleId: String(d._id),
            termName: d.academicTerm?.name || 'Draft term',
            status: d.status,
          }));
      } catch {
        unprocessedDrafts = [];
      }
    }

    return res.status(200).json({
      success: true,
      data: { ...request, unprocessedDrafts },
    });
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------- FR 69: Coordinator Approves / Rejects

export async function decideAdvisingRequestStaff(req, res, next) {
  try {
    if (req.user?.role !== ROLES.COORDINATOR) {
      return fail(
        res,
        403,
        'FORBIDDEN',
        'Only a Coordinator can approve or reject mandatory-course removal requests.',
        'Sign in with a Coordinator account to decide this request.'
      );
    }

    const { requestId } = req.params;
    const { decision, responseNote } = req.body || {};

    if (!isObjectId(requestId)) {
      return fail(res, 400, 'INVALID_REQUEST_ID', 'Invalid requestId.');
    }

    if (!['Approved', 'Rejected'].includes(decision)) {
      return fail(
        res,
        400,
        'INVALID_DECISION',
        'Decision must be either Approved or Rejected.',
        'Choose Approved or Rejected.'
      );
    }

    const trimmedNote = typeof responseNote === 'string' ? responseNote.trim() : '';
    if (!trimmedNote) {
      return fail(
        res,
        400,
        'NOTE_REQUIRED',
        'A response note explaining the decision is required.',
        'Provide a response note before confirming your decision.'
      );
    }
    if (trimmedNote.length > MAX_REASON_LENGTH) {
      return fail(
        res,
        400,
        'NOTE_TOO_LONG',
        `Response note cannot exceed ${MAX_REASON_LENGTH} characters.`
      );
    }

    let removedFromDraftCount = 0;

    const result = await inTransaction(async (session) => {
      let findReqQuery = AdvisingRequest.findById(requestId);
      findReqQuery = findReqQuery.session(session);
      const request = await findReqQuery;

      if (!request) {
        return { errorStatus: 404, errorCode: 'REQUEST_NOT_FOUND', errorMessage: 'Request not found.' };
      }

      if (request.requestType !== 'Mandatory Course Removal') {
        return {
          errorStatus: 400,
          errorCode: 'INVALID_REQUEST_TYPE',
          errorMessage: 'Only mandatory-course removal requests can be decided here.',
        };
      }

      if (request.status !== 'Pending') {
        return {
          errorStatus: 409,
          errorCode: 'ALREADY_DECIDED',
          errorMessage: `This request has already been ${request.status}.`,
        };
      }

      if (decision === 'Approved') {
        let recordsQuery = CourseRecord.find({ student: request.student });
        if (session && typeof recordsQuery.session === 'function') recordsQuery = recordsQuery.session(session);
        const currentRecords = await recordsQuery.lean();
        if (!mandatoryCourseRecords(currentRecords).some(record => normalizeCode(record.courseCode) === normalizeCode(request.courseCode))) {
          return { errorStatus: 409, errorCode: 'MANDATORY_COURSE_CHANGED', errorHint: 'Refresh the record and reject this outdated request if it no longer applies.', errorMessage: 'This course is no longer a mandatory candidate. Refresh the student’s record before deciding.' };
        }
        const issue = removalReasonIssue(request.reasonCategory, removalEvidence(currentRecords, request.courseCode));
        if (issue) return { errorStatus: 422, errorCode: issue.code, errorMessage: issue.message, errorHint: issue.hint };
      }

      request.status = decision;
      request.responseNote = trimmedNote;
      request.respondedBy = req.user.id;
      request.respondedAt = new Date();

      if (decision === 'Approved' && request.courseCode) {
        await CourseRecord.updateMany(
          {
            student: request.student,
            courseCode: buildCourseCodeRegex(request.courseCode, { exact: true }),
            status: { $in: ['failed', 'unattended'] },
          },
          { $set: { removalApproved: true } },
          { session }
        );

        removedFromDraftCount = await removeCourseFromUnprocessedDrafts({
          studentId: request.student,
          courseCode: request.courseCode,
          session,
        });
      }

      await request.save({ session });
      await syncStudentPendingStatus(request.student, session);

      return { request };
    });

    if (result?.errorStatus) {
      return fail(res, result.errorStatus, result.errorCode, result.errorMessage, result.errorHint);
    }

    const populated = await populateRequestQuery(
      AdvisingRequest.findById(result.request._id)
    ).lean();

    return res.status(200).json({
      success: true,
      message: `Request successfully ${decision.toLowerCase()}.`,
      data: populated || result.request,
      removedFromDraftCount,
    });
  } catch (error) {
    handleTransactionError(error, res, next);
  }
}
