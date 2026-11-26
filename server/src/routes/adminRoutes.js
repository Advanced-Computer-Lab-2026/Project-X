import { Router } from 'express';
import mongoose from 'mongoose';
import { Student } from '../../models/Student.js';
import { ActivityEvent } from '../models/ActivityEvent.js';
import AcademicTerm from '../../models/AcademicTerm.js';
import StudentSchedule from '../../models/StudentSchedule.js';
import { deriveTermWorkflows, WORKFLOW_SCHEDULE_FIELDS } from '../../services/advisingStatus.js';
import { ACCOUNT_STATUS, ROLES } from '../../constants/identity.js';
import { requireAuth, requireRoles } from '../../middleware/auth.js';
import { getCoordinatorPendingWork, getCoordinatorFormalPendingWork, getCoordinatorLegacyReconciliation } from '../../controllers/coordinatorPendingWorkController.js';
import { getAcademicStandingHistory, finalizeAcademicStanding, correctAcademicStanding } from '../../controllers/academicStandingController.js';

const router = Router();
router.use(requireAuth);
const directoryAccess = requireRoles(ROLES.COORDINATOR, ROLES.ADMINISTRATOR, ROLES.ADVISOR);
const pendingWorkAccess = requireRoles(ROLES.COORDINATOR, ROLES.ADMINISTRATOR);
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const validObjectId = (id) => mongoose.Types.ObjectId.isValid(id);
const studentView = (student) => ({
  id: String(student._id), studentId: student.studentId, fullName: student.fullName, name: student.fullName,
  email: student.email, type: student.type, faculty: student.faculty, major: student.major,
  semester: student.semester, standing: student.standing, gpa: student.gpa,
  advisingReason: student.advisingReason || '', reason: student.advisingReason || '',
  advisor: student.advisor ? { id: String(student.advisor._id), fullName: student.advisor.fullName, email: student.advisor.email, advisingStatus: student.advisor.advisingStatus || 'ACTIVE' } : null,
  advisorId: student.advisor ? String(student.advisor._id) : '',
  workflowStatus: student.workflowStatus, workflow: student.workflowStatus,
  blockingStep: student.blockingStep || '', blocker: student.blockingStep || '',
  pendingRequestType: student.pendingRequestType || '', accountStatus: student.accountStatus,
  active: student.accountStatus === ACCOUNT_STATUS.ACTIVE, lastUpdated: student.updatedAt,
  updated: student.updatedAt, createdAt: student.createdAt,
});

// Req 59: an advising student's status/blocker is calculated from the persisted schedule of the selected term,
// so the directory never shows a stale copy stored on the student record.
function applyAdvisingWorkflow(view, derived) {
  if (!derived) return;
  view.workflowStatus = derived.workflowStatus; view.workflow = derived.workflowStatus;
  view.blockingStep = derived.blockingStep; view.blocker = derived.blockingStep;
  view.blockingReasons = derived.blockingReasons || [];
  view.lastUpdated = derived.updatedAt || null; view.updated = derived.updatedAt || null;
}

// Calculated workflow of every advising student for one term: Map(studentId -> { workflowStatus, blockingStep }).
async function deriveAllAdvisingWorkflows(academicTermId) {
  const students = await Student.find({ type: 'Advising' }).select('_id type major semester gpa standing workflowStatus blockingStep').lean();
  return deriveTermWorkflows(students, academicTermId);
}

router.get('/students', directoryAccess, async (req, res, next) => {
  try {
    const academicTermId = typeof req.query.academicTermId === 'string' ? req.query.academicTermId.trim() : '';
    if (academicTermId) {
      if (!validObjectId(academicTermId)) return res.status(400).json({ success: false, error: { code: 'INVALID_TARGET_TERM', message: 'The selected academic term is invalid.', hint: 'Choose a term from the academic term list.' } });
      const targetTerm = await AcademicTerm.findById(academicTermId).select('_id');
      if (!targetTerm) return res.status(404).json({ success: false, error: { code: 'TARGET_TERM_NOT_FOUND', message: 'The selected academic term no longer exists.', hint: 'Refresh the term list and choose an available term.' } });
    }
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 25));
    const filter = {};
    const text = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (text) {
      const regex = new RegExp(escapeRegex(text), 'i');
      filter.$or = [{ studentId: regex }, { fullName: regex }, { email: regex }];
    }
    // Advisor directory access is read-only and limited to normal students.
    const directoryScope = req.auth.role === ROLES.ADVISOR ? { type: 'Normal' } : {};
    // Req 59: with a target term, advising students are filtered/faceted by their calculated status and blocker.
    const derivedFilters = {};
    const exactFilters = { type: 'type', advisorId: 'advisor', major: 'major', semester: 'semester', standing: 'standing', workflowStatus: 'workflowStatus', blockingStep: 'blockingStep', accountStatus: 'accountStatus' };
    for (const [param, field] of Object.entries(exactFilters)) {
      const value = typeof req.query[param] === 'string' ? req.query[param].trim() : '';
      if (!value) continue;
      if ((param === 'workflowStatus' || param === 'blockingStep') && !academicTermId) {
        return res.status(400).json({ success: false, error: { code: 'TARGET_TERM_REQUIRED', message: 'Select a target academic term before filtering advising workflow status.', hint: 'Choose a term from the selector, then apply the workflow filter again.' } });
      }
      if ((param === 'workflowStatus' || param === 'blockingStep') && academicTermId && value !== 'Schedule Assigned' && directoryScope.type !== 'Normal') {
        derivedFilters[param] = value;
        continue;
      }
      if (param === 'advisorId' && value !== 'unassigned') {
        if (!validObjectId(value)) return res.status(400).json({ success: false, error: { code: 'INVALID_ADVISOR_FILTER', message: 'The advisor filter is invalid.', hint: 'Choose an advisor from the filter list.' } });
        filter[field] = new mongoose.Types.ObjectId(value);
      } else if (param === 'advisorId') filter.advisor = null;
      else if (param === 'semester') {
        const semester = Number(value);
        if (!Number.isInteger(semester) || semester < 1 || semester > 20) return res.status(400).json({ success: false, error: { code: 'INVALID_SEMESTER_FILTER', message: 'The semester filter is invalid.', hint: 'Choose a semester from the list.' } });
        filter[field] = semester;
      } else if (param === 'accountStatus') {
        if (!Object.values(ACCOUNT_STATUS).includes(value)) return res.status(400).json({ success: false, error: { code: 'INVALID_ACCOUNT_STATUS_FILTER', message: 'The account status filter is invalid.', hint: 'Choose Active or Inactive.' } });
        filter[field] = value;
      } else filter[field] = value;
    }
    Object.assign(filter, directoryScope);
    const advisingDerived = academicTermId && directoryScope.type !== 'Normal' ? await deriveAllAdvisingWorkflows(academicTermId) : null;
    const andClauses = Object.entries(derivedFilters).map(([field, value]) => ({
      $or: [
        { type: { $ne: 'Advising' }, [field]: value },
        { _id: { $in: [...advisingDerived].filter(([, derived]) => derived[field] === value).map(([id]) => new mongoose.Types.ObjectId(id)) } },
      ],
    }));
    if (andClauses.length) filter.$and = andClauses;
    const targetScheduleStudentIds = academicTermId ? await StudentSchedule.distinct('student', { academicTerm: academicTermId }) : [];
    if (req.query.workflowStatus === 'Schedule Assigned') {
      if (!academicTermId) return res.status(400).json({ success: false, error: { code: 'TARGET_TERM_REQUIRED', message: 'Select a target academic term to filter by assigned schedule.', hint: 'Choose a term from the Directory selector, then retry the Schedule Assigned filter.' } });
      filter.type = 'Normal';
      filter._id = { $in: targetScheduleStudentIds };
      delete filter.workflowStatus;
    }
    const storedScope = advisingDerived ? { ...directoryScope, type: { $ne: 'Advising' } } : directoryScope;
    const [docs, total, types, advisorIds, majors, semesters, standings, statuses, blockers, accountStatuses] = await Promise.all([
      Student.find(filter).populate('advisor', 'fullName email advisingStatus accountStatus role').sort({ fullName: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Student.countDocuments(filter), Student.distinct('type', directoryScope), Student.distinct('advisor', directoryScope), Student.distinct('major', directoryScope), Student.distinct('semester', directoryScope), Student.distinct('standing', directoryScope), Student.distinct('workflowStatus', storedScope), Student.distinct('blockingStep', storedScope), Student.distinct('accountStatus', directoryScope),
    ]);
    const [advisorDocs, scheduleDocs] = await Promise.all([
      (await import('../../models/User.js')).User.find({ _id: { $in: advisorIds.filter(Boolean) } }).select('fullName email').lean(),
      academicTermId ? StudentSchedule.find({ student: { $in: docs.map((student) => student._id) }, academicTerm: academicTermId }).select(WORKFLOW_SCHEDULE_FIELDS).lean() : [],
    ]);
    const derivedValues = (field) => (advisingDerived ? [...advisingDerived.values()].map((derived) => derived[field]).filter(Boolean) : []);
    const schedulesByStudent = new Map(scheduleDocs.map((schedule) => [String(schedule.student), schedule]));
    const facets = {
      types: types.filter(Boolean).sort(), advisors: [...advisorDocs.map((a) => ({ id: String(a._id), fullName: a.fullName })), { id: 'unassigned', fullName: 'Unassigned' }],
      majors: majors.filter(Boolean).sort(), semesters: semesters.filter((n) => Number.isFinite(n)).sort((a, b) => a - b),
      standings: standings.filter(Boolean).sort(), workflowStatuses: academicTermId ? [...new Set([...statuses.filter((status) => status && status !== 'Schedule Assigned'), ...derivedValues('workflowStatus'), ...(targetScheduleStudentIds.length ? ['Schedule Assigned'] : [])])].sort() : [],
      blockingSteps: academicTermId ? [...new Set([...blockers.filter(Boolean), ...derivedValues('blockingStep')])].sort() : [], accountStatuses: accountStatuses.filter(Boolean).sort(),
    };
    return res.json({
      success: true, data: {
        students: docs.map((student) => {
          const row = studentView(student);
          const schedule = schedulesByStudent.get(String(student._id));
          if (student.type === 'Normal') {
            row.scheduleAssigned = Boolean(schedule);
            row.scheduleAssignedAt = schedule?.updatedAt || null;
            if (schedule) { row.workflowStatus = 'Schedule Assigned'; row.workflow = 'Schedule Assigned'; row.lastUpdated = schedule.updatedAt; row.updated = schedule.updatedAt; }
          } else if (student.type === 'Advising' && academicTermId) applyAdvisingWorkflow(row, advisingDerived?.get(String(student._id)));
          else if (student.type === 'Advising') {
            row.workflowStatus = null; row.workflow = null;
            row.blockingStep = 'Select a target term to calculate this advising workflow.'; row.blocker = row.blockingStep;
            row.lastUpdated = null; row.updated = null;
          }
          return row;
        }), total, page, pageSize, facets
      }
    });
  } catch (error) { return next(error); }
});

// FR-122: term-scoped status and pending requests; reuses the persisted swap-expiry workflow check.
router.get('/pending-work', pendingWorkAccess, getCoordinatorPendingWork);
router.get('/pending-work/formal-requests', pendingWorkAccess, getCoordinatorFormalPendingWork);
router.get('/pending-work/legacy-reconciliation', pendingWorkAccess, getCoordinatorLegacyReconciliation);

// FR-118 standing records are finalized and corrected only by Administrators.
router.get('/students/:studentId/semester-standing-history', requireRoles(ROLES.ADMINISTRATOR), getAcademicStandingHistory);
router.post('/students/:studentId/semester-standing-history', requireRoles(ROLES.ADMINISTRATOR), finalizeAcademicStanding);
router.patch('/students/:studentId/semester-standing-history/:recordId', requireRoles(ROLES.ADMINISTRATOR), correctAcademicStanding);

router.get('/students/:id', directoryAccess, async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(400).json({ success: false, error: { code: 'INVALID_STUDENT_ID', message: 'The student record ID is invalid.', hint: 'Open a student from the directory and try again.' } });
    const academicTermId = typeof req.query.academicTermId === 'string' ? req.query.academicTermId.trim() : '';
    if (academicTermId) {
      if (!validObjectId(academicTermId)) return res.status(400).json({ success: false, error: { code: 'INVALID_TARGET_TERM', message: 'The selected academic term is invalid.', hint: 'Choose a term from the academic term list.' } });
      const targetTerm = await AcademicTerm.findById(academicTermId).select('_id');
      if (!targetTerm) return res.status(404).json({ success: false, error: { code: 'TARGET_TERM_NOT_FOUND', message: 'The selected academic term no longer exists.', hint: 'Refresh the term list and choose an available term.' } });
    }
    const studentQuery = req.auth.role === ROLES.ADVISOR
      ? Student.findOne({ _id: req.params.id, type: 'Normal' })
      : Student.findById(req.params.id);
    const student = await studentQuery.populate('advisor', 'fullName email advisingStatus accountStatus role').lean();
    if (!student) return res.status(404).json({ success: false, error: { code: 'STUDENT_NOT_FOUND', message: 'Student record not found.', hint: 'Refresh the directory and select a current record.' } });
    const history = await ActivityEvent.find({ targetType: 'Student', targetId: student._id }).sort({ createdAt: -1 }).limit(20).lean();
    const result = studentView(student);
    if (student.type === 'Normal' && academicTermId) {
      const schedule = await StudentSchedule.findOne({ student: student._id, academicTerm: academicTermId }).select('student updatedAt').lean();
      result.scheduleAssigned = Boolean(schedule);
      result.scheduleAssignedAt = schedule?.updatedAt || null;
      if (schedule) { result.workflowStatus = 'Schedule Assigned'; result.workflow = 'Schedule Assigned'; result.lastUpdated = schedule.updatedAt; result.updated = schedule.updatedAt; }
    } else if (student.type === 'Advising' && academicTermId) {
      const derived = (await deriveTermWorkflows([student], academicTermId)).get(String(student._id));
      applyAdvisingWorkflow(result, derived);
    } else if (student.type === 'Advising') {
      result.workflowStatus = null; result.workflow = null;
      result.blockingStep = 'Select a target term to calculate this advising workflow.'; result.blocker = result.blockingStep;
      result.lastUpdated = null; result.updated = null;
    }
    return res.json({ success: true, data: { student: result, history: history.map((event) => ({ id: String(event._id), action: event.action, details: event.details, createdAt: event.createdAt, actorRole: event.actorRole })) } });
  } catch (error) { return next(error); }
});

router.patch('/students/:id/account-status', requireRoles(ROLES.ADMINISTRATOR), async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(400).json({ success: false, error: { code: 'INVALID_STUDENT_ID', message: 'The student record ID is invalid.', hint: 'Refresh the directory and retry.' } });
    const status = req.body?.accountStatus;
    if (!Object.values(ACCOUNT_STATUS).includes(status)) return res.status(400).json({ success: false, error: { code: 'INVALID_ACCOUNT_STATUS', message: 'Choose Active or Inactive.', hint: 'Send accountStatus as ACTIVE or INACTIVE.' } });
    const student = await Student.findById(req.params.id);
    if (!student) return res.status(404).json({ success: false, error: { code: 'STUDENT_NOT_FOUND', message: 'Student record not found.', hint: 'Refresh the directory and retry.' } });
    if (student.accountStatus === status) return res.json({ success: true, data: { student: { id: String(student._id), accountStatus: status }, unchanged: true } });
    const previousStatus = student.accountStatus;
    student.accountStatus = status;
    await student.save();
    await ActivityEvent.create({ targetType: 'Student', targetId: student._id, action: status === 'ACTIVE' ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED', actorId: req.auth.id, actorRole: req.auth.role, details: { previousStatus, accountStatus: status } });
    return res.json({ success: true, data: { student: { id: String(student._id), accountStatus: student.accountStatus }, unchanged: false } });
  } catch (error) { return next(error); }
});

router.get('/staff', requireRoles(ROLES.ADMINISTRATOR), async (req, res, next) => {
  try {
    const roleFilter = typeof req.query.role === 'string' && req.query.role.trim() ? req.query.role.trim() : null;
    const filter = roleFilter ? { role: roleFilter } : {};
    const User = (await import('../../models/User.js')).User;
    const staff = await User.find(filter).select('-passwordHash').sort({ fullName: 1 }).lean();
    return res.json({
      success: true, data: {
        staff: staff.map(s => ({
          id: String(s._id), fullName: s.fullName, email: s.email, role: s.role, accountStatus: s.accountStatus, advisingStatus: s.advisingStatus
        }))
      }
    });
  } catch (error) { return next(error); }
});

router.patch('/staff/:id/account-status', requireRoles(ROLES.ADMINISTRATOR), async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(400).json({ success: false, error: { code: 'INVALID_STAFF_ID', message: 'The staff record ID is invalid.' } });
    const status = req.body?.accountStatus;
    if (!Object.values(ACCOUNT_STATUS).includes(status)) return res.status(400).json({ success: false, error: { code: 'INVALID_ACCOUNT_STATUS', message: 'Choose Active or Inactive.' } });
    const User = (await import('../../models/User.js')).User;
    const staffUser = await User.findById(req.params.id);
    if (!staffUser) return res.status(404).json({ success: false, error: { code: 'STAFF_NOT_FOUND', message: 'Staff record not found.' } });

    if (staffUser.accountStatus === status) return res.json({ success: true, data: { staff: { id: String(staffUser._id), accountStatus: status }, unchanged: true } });
    const previousStatus = staffUser.accountStatus;
    staffUser.accountStatus = status;
    await staffUser.save();
    await ActivityEvent.create({ targetType: 'Staff', targetId: staffUser._id, action: status === 'ACTIVE' ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED', actorId: req.auth.id, actorRole: req.auth.role, details: { previousStatus, accountStatus: status } });
    return res.json({ success: true, data: { staff: { id: String(staffUser._id), accountStatus: staffUser.accountStatus }, unchanged: false } });
  } catch (error) { return next(error); }
});

export default router;
