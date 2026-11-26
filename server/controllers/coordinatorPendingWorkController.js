import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';
import GraduationPlan from '../models/GraduationPlan.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { User } from '../models/User.js';
import { expireOpenRequests } from '../services/scheduleSwapExpiry.js';
import { deriveTermWorkflows } from '../services/advisingStatus.js';
import {
  buildCoordinatorPendingWork, paginateCoordinatorPendingWork,
  buildFormalAcademicYearRequests, paginateFormalAcademicYearRequests,
  buildLegacyReconciliationRows,
} from '../services/coordinatorPendingWork.js';

const GROUPS = new Set(['studentType', 'requestType', 'advisor']);
const fail = (res, status, code, message, hint) => res.status(status).json({
  success: false,
  error: { code, message, hint },
});

function readPagination(query) {
  const pageText = query.page ?? '1';
  const sizeText = query.pageSize ?? '25';
  if (typeof pageText !== 'string' || !/^[1-9]\d{0,5}$/.test(pageText)) return null;
  if (typeof sizeText !== 'string' || !/^[1-9]\d{0,2}$/.test(sizeText)) return null;
  const page = Number(pageText);
  const pageSize = Number(sizeText);
  return Number.isSafeInteger(page) && Number.isSafeInteger(pageSize) && pageSize <= 100 ? { page, pageSize } : null;
}

export async function getCoordinatorPendingWork(req, res, next) {
  const academicTermId = req.query.academicTermId;
  if (typeof academicTermId !== 'string' || !mongoose.isValidObjectId(academicTermId.trim())) {
    return fail(res, 400, 'INVALID_ACADEMIC_TERM', 'Choose a valid academic term.', 'Select a term from the academic term list, then reload pending work.');
  }
  const termId = academicTermId.trim();
  const pagination = readPagination(req.query);
  if (!pagination) return fail(res, 400, 'INVALID_PAGINATION', 'The pending-work page is invalid.', 'Use a positive page and a page size from 1 to 100.');
  const groupBy = req.query.groupBy ?? 'studentType';
  if (typeof groupBy !== 'string' || !GROUPS.has(groupBy)) {
    return fail(res, 400, 'INVALID_GROUPING', 'Choose a supported pending-work grouping.', 'Group by studentType, requestType, or advisor.');
  }

  try {
    const term = await AcademicTerm.findById(termId).select('_id name').lean();
    if (!term) return fail(res, 404, 'ACADEMIC_TERM_NOT_FOUND', 'The selected academic term no longer exists.', 'Refresh the term list and choose an available term.');

    // Reuse the scheduling workflow's persisted deadline-expiry check so this
    // dashboard never displays a stale Open request as actionable past deadline.
    await expireOpenRequests({ termId });

    const students = await Student.find({ type: { $in: ['Normal', 'Advising'] } })
      .select('_id studentId fullName email type major semester advisor workflowStatus blockingStep')
      .lean();
    const studentIds = students.map((student) => student._id);
    const byType = (type) => students.filter((student) => student.type === type).map((student) => student._id);
    const advisingIds = byType('Advising');
    const normalIds = byType('Normal');
    const advisorIds = [...new Set(students.map((student) => student.advisor).filter(Boolean).map(String))];

    const [schedules, swaps, slotChanges, advisingRequests, extraHoursRequests, reversalSettlements, advisors] = await Promise.all([
      studentIds.length ? StudentSchedule.find({ student: { $in: studentIds }, academicTerm: termId })
        .select('_id student academicTerm updatedAt status complete courses validationIssues workflowHistory.action').lean() : [],
      normalIds.length ? ScheduleSwapRequest.find({ academicTerm: termId, status: { $in: ['Open', 'Completed', 'Withdrawn', 'Expired'] } })
        .select('_id requester completedBy academicTerm status createdAt updatedAt completedAt withdrawnAt expiredAt').lean() : [],
      advisingIds.length ? AdvisingSlotChangeRequest.find({ student: { $in: advisingIds }, academicTerm: termId, status: 'Pending' })
        .select('_id student academicTerm status createdAt updatedAt').lean() : [],
      advisingIds.length ? AdvisingRequest.find({ student: { $in: advisingIds }, academicTerm: termId })
        .select('_id student academicTerm requestType status courseCode approvedHours createdAt updatedAt').lean() : [],
      advisingIds.length ? ExtraHoursRequest.find({ student: { $in: advisingIds }, academicTerm: termId })
        .select('_id student academicTerm coordinatorDecision settlementStatus requestedHours courses.courseCode itemizedCost.courseCode createdAt updatedAt').lean() : [],
      advisingIds.length ? ExtraHoursSettlement.find({
        student: { $in: advisingIds }, academicTerm: termId,
        status: { $in: ['SUCCEEDED', 'OUTSTANDING'] }, 'reversalRequest.status': 'PENDING',
      }).select('_id student request academicTerm status reversalRequest.status reversalRequest.requestedAt reversalRequest.requestVersion').lean() : [],
      advisorIds.length ? User.find({ _id: { $in: advisorIds } }).select('_id fullName').lean() : [],
    ]);
    const reversalRequestIds = [...new Set(reversalSettlements.map((settlement) => String(settlement.request)).filter(Boolean))];
    const associatedReversalRequests = reversalRequestIds.length
      ? await ExtraHoursRequest.find({ _id: { $in: reversalRequestIds }, academicTerm: termId })
        .select('_id student academicTerm').lean()
      : [];
    const reversalRequestsById = new Map(associatedReversalRequests.map((request) => [String(request._id), request]));
    const validReversalRequestIds = new Set(associatedReversalRequests
      .filter((request) => String(request.academicTerm) === String(termId))
      .map((request) => String(request._id)));
    const validReversalSettlements = reversalSettlements.filter((settlement) => validReversalRequestIds.has(String(settlement.request))
      && String(reversalRequestsById.get(String(settlement.request))?.student) === String(settlement.student)
      && String(settlement.academicTerm) === String(termId));
    const advisingIdSet = new Set(advisingIds.map(String));

    const readinessByStudent = await deriveTermWorkflows(students.filter((student) => student.type === 'Advising'), termId, {
      schedules: schedules.filter((schedule) => advisingIdSet.has(String(schedule.student))),
      slotChanges,
      advisingRequests,
      extraHoursRequests,
    });
    const rows = buildCoordinatorPendingWork({ students, schedules, swaps, slotChanges, advisingRequests, extraHoursRequests, financialReversals: validReversalSettlements, advisors, readinessByStudent });
    const page = paginateCoordinatorPendingWork(rows, { ...pagination, groupBy });
    return res.json({ success: true, data: { academicTerm: { id: String(term._id), name: term.name }, groupBy, ...page } });
  } catch (error) {
    return next(error);
  }
}

export async function getCoordinatorFormalPendingWork(req, res, next) {
  const pagination = readPagination(req.query);
  if (!pagination) return fail(res, 400, 'INVALID_PAGINATION', 'The formal-request page is invalid.', 'Use a positive page and a page size from 1 to 100.');
  const groupBy = req.query.groupBy ?? 'studentType';
  if (typeof groupBy !== 'string' || !GROUPS.has(groupBy)) {
    return fail(res, 400, 'INVALID_GROUPING', 'Choose a supported formal-request grouping.', 'Group by studentType, requestType, or advisor.');
  }
  let academicYear;
  if (req.query.academicYear !== undefined && req.query.academicYear !== '') {
    if (typeof req.query.academicYear !== 'string' || !/^\d{4}-\d{4}$/.test(req.query.academicYear)
      || Number(req.query.academicYear.slice(5)) !== Number(req.query.academicYear.slice(0, 4)) + 1) {
      return fail(res, 400, 'INVALID_ACADEMIC_YEAR', 'Choose a valid academic year.', 'Use the stored YYYY-YYYY academic-year format.');
    }
    academicYear = req.query.academicYear;
  }
  try {
    const yearFilter = academicYear ? { academicYear } : {};
    const [plans, exitExamRequests, planYears, exitExamYears] = await Promise.all([
      GraduationPlan.find({ ...yearFilter, status: 'Submitted' })
        .select('_id student academicYear status submissionVersion submittedAt createdAt updatedAt').lean(),
      ExitExamRequest.find({ ...yearFilter, status: 'Pending' })
        .select('_id student academicYear status createdAt updatedAt').lean(),
      GraduationPlan.distinct('academicYear', { status: 'Submitted' }),
      ExitExamRequest.distinct('academicYear', { status: 'Pending' }),
    ]);
    const studentIds = [...new Set([...plans, ...exitExamRequests].map((record) => String(record.student)).filter(Boolean))];
    const students = studentIds.length ? await Student.find({ _id: { $in: studentIds } })
      .select('_id studentId fullName type advisor').lean() : [];
    const advisorIds = [...new Set(students.map((student) => student.advisor && String(student.advisor)).filter(Boolean))];
    const advisors = advisorIds.length ? await User.find({ _id: { $in: advisorIds } }).select('_id fullName').lean() : [];
    const rows = buildFormalAcademicYearRequests({ graduationPlans: plans, exitExamRequests, students, advisors });
    const page = paginateFormalAcademicYearRequests(rows, { ...pagination, groupBy });
    const academicYears = [...new Set([...planYears, ...exitExamYears])].filter((year) => /^\d{4}-\d{4}$/.test(year || '')).sort();
    return res.json({ success: true, data: { academicYear: academicYear || null, academicYears, groupBy, ...page } });
  } catch (error) {
    return next(error);
  }
}

export async function getCoordinatorLegacyReconciliation(req, res, next) {
  const pagination = readPagination(req.query);
  if (!pagination) return fail(res, 400, 'INVALID_PAGINATION', 'The legacy-record page is invalid.', 'Use a positive page and a page size from 1 to 100.');
  const groupBy = req.query.groupBy ?? 'studentType';
  if (typeof groupBy !== 'string' || !GROUPS.has(groupBy)) {
    return fail(res, 400, 'INVALID_GROUPING', 'Choose a supported legacy-record grouping.', 'Group by studentType, requestType, or advisor.');
  }
  try {
    // These old generic records have no authoritative term/year link. Keep them
    // in their own reconciliation view instead of duplicating them into every
    // selected term or guessing a year from unrelated fields.
    const requests = await AdvisingRequest.find({
      academicTerm: null, status: 'Pending',
      requestType: { $in: ['Graduation Plan', 'Exit Exam', 'Extra Hours'] },
    }).select('_id student requestType status createdAt updatedAt').lean();
    const studentIds = [...new Set(requests.map((request) => String(request.student)).filter(Boolean))];
    const students = studentIds.length ? await Student.find({ _id: { $in: studentIds } })
      .select('_id studentId fullName type advisor').lean() : [];
    const advisorIds = [...new Set(students.map((student) => student.advisor && String(student.advisor)).filter(Boolean))];
    const advisors = advisorIds.length ? await User.find({ _id: { $in: advisorIds } }).select('_id fullName').lean() : [];
    const rows = buildLegacyReconciliationRows({ requests, students, advisors });
    const page = paginateFormalAcademicYearRequests(rows, { ...pagination, groupBy });
    return res.json({ success: true, data: { groupBy, ...page } });
  } catch (error) {
    return next(error);
  }
}
