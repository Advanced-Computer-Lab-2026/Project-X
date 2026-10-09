import { Router } from 'express';
import mongoose from 'mongoose';
import { Student } from '../../models/Student.js';
import { ActivityEvent } from '../../models/ActivityEvent.js';
import { ACCOUNT_STATUS, ROLES } from '../../constants/identity.js';
import { requireAuth, requireRoles } from '../../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireRoles(ROLES.COORDINATOR, ROLES.ADMINISTRATOR));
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

router.get('/students', async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 25));
    const filter = {};
    const text = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (text) {
      const regex = new RegExp(escapeRegex(text), 'i');
      filter.$or = [{ studentId: regex }, { fullName: regex }, { email: regex }];
    }
    const exactFilters = { type: 'type', advisorId: 'advisor', major: 'major', semester: 'semester', standing: 'standing', workflowStatus: 'workflowStatus', blockingStep: 'blockingStep', accountStatus: 'accountStatus' };
    for (const [param, field] of Object.entries(exactFilters)) {
      const value = typeof req.query[param] === 'string' ? req.query[param].trim() : '';
      if (!value) continue;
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
    const [docs, total, types, advisorIds, majors, semesters, standings, statuses, blockers, accountStatuses] = await Promise.all([
      Student.find(filter).populate('advisor', 'fullName email advisingStatus accountStatus role').sort({ fullName: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Student.countDocuments(filter), Student.distinct('type'), Student.distinct('advisor'), Student.distinct('major'), Student.distinct('semester'), Student.distinct('standing'), Student.distinct('workflowStatus'), Student.distinct('blockingStep'), Student.distinct('accountStatus'),
    ]);
    const advisorDocs = await (await import('../../models/User.js')).User.find({ _id: { $in: advisorIds.filter(Boolean) } }).select('fullName email').lean();
    const facets = {
      types: types.filter(Boolean).sort(), advisors: [...advisorDocs.map((a) => ({ id: String(a._id), fullName: a.fullName })), { id: 'unassigned', fullName: 'Unassigned' }],
      majors: majors.filter(Boolean).sort(), semesters: semesters.filter((n) => Number.isFinite(n)).sort((a, b) => a - b),
      standings: standings.filter(Boolean).sort(), workflowStatuses: statuses.filter(Boolean).sort(),
      blockingSteps: blockers.filter(Boolean).sort(), accountStatuses: accountStatuses.filter(Boolean).sort(),
    };
    return res.json({ success: true, data: { students: docs.map(studentView), total, page, pageSize, facets } });
  } catch (error) { return next(error); }
});

router.get('/students/:id', async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(400).json({ success: false, error: { code: 'INVALID_STUDENT_ID', message: 'The student record ID is invalid.', hint: 'Open a student from the directory and try again.' } });
    const student = await Student.findById(req.params.id).populate('advisor', 'fullName email advisingStatus accountStatus role').lean();
    if (!student) return res.status(404).json({ success: false, error: { code: 'STUDENT_NOT_FOUND', message: 'Student record not found.', hint: 'Refresh the directory and select a current record.' } });
    const history = await ActivityEvent.find({ targetType: 'Student', targetId: student._id }).sort({ createdAt: -1 }).limit(20).lean();
    return res.json({ success: true, data: { student: studentView(student), history: history.map((event) => ({ id: String(event._id), action: event.action, details: event.details, createdAt: event.createdAt, actorRole: event.actorRole })) } });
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

export default router;