import { Router } from 'express';
import mongoose from 'mongoose';
import { User } from '../../models/User.js';
import { Student } from '../../models/Student.js';
import { ActivityEvent } from '../models/ActivityEvent.js';
import { ACCOUNT_STATUS, ROLES } from '../../constants/identity.js';
import { notifyAdvisorMembership } from '../services/advisorEmail.js';
import { AdvisorAssignmentError, assignAdvisingStudent } from '../../services/advisorAssignment.js';
import { requireAuth, requireRoles } from '../../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireRoles(ROLES.COORDINATOR, ROLES.ADMINISTRATOR));
// GUC advisor accounts may use either the staff or student GUC domain.
// Notice delivery uses notificationEmail when one is configured.
const emailPattern = /^[^\s@]+@(?:student\.)?guc\.edu\.eg$/i;
const advisorView = (advisor, assigned = 0) => ({ id: String(advisor._id), fullName: advisor.fullName, email: advisor.email, assignedStudents: assigned, advisingStatus: advisor.advisingStatus || 'ACTIVE' });
const activeMembership = { role: ROLES.ADVISOR, accountStatus: ACCOUNT_STATUS.ACTIVE, $or: [{ advisingStatus: 'ACTIVE' }, { advisingStatus: { $exists: false } }] };

router.get('/', async (_req, res, next) => {
  try {
    const [advisors, assignments] = await Promise.all([
      User.find(activeMembership).select('fullName email advisingStatus').sort({ fullName: 1 }).lean(),
      Student.aggregate([{ $match: { advisor: { $ne: null } } }, { $group: { _id: '$advisor', count: { $sum: 1 } } }]),
    ]);
    const counts = new Map(assignments.map((item) => [String(item._id), item.count]));
    return res.json({ success: true, data: { advisors: advisors.map((advisor) => advisorView(advisor, counts.get(String(advisor._id)) || 0)) } });
  } catch (error) { return next(error); }
});

router.get('/lookup', async (req, res, next) => {
  try {
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    if (!emailPattern.test(email)) return res.status(400).json({ success: false, error: { code: 'INVALID_GUC_EMAIL', message: 'Enter a valid GUC email for the advisor.', hint: 'Use the email address on the advisor’s GUC account.' } });
    const advisor = await User.findOne({ email, role: ROLES.ADVISOR }).select('fullName email advisingStatus accountStatus').lean();
    if (!advisor) return res.status(404).json({ success: false, error: { code: 'ADVISOR_NOT_FOUND', message: 'No advisor account matches that email.', hint: 'Check the spelling or ask the Administrator to create the advisor account.' } });
    if (advisor.accountStatus !== ACCOUNT_STATUS.ACTIVE) return res.status(409).json({ success: false, error: { code: 'ADVISOR_ACCOUNT_INACTIVE', message: 'That advisor account is inactive.', hint: 'Reactivate the account before adding advising membership.' } });
    return res.json({ success: true, data: { advisor: advisorView(advisor), alreadyMember: (advisor.advisingStatus || 'ACTIVE') === 'ACTIVE' } });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!emailPattern.test(email)) return res.status(400).json({ success: false, error: { code: 'INVALID_GUC_EMAIL', message: 'Enter a valid GUC email for the advisor.', hint: 'Use the email address on the advisor’s GUC account.' } });
    const advisor = await User.findOne({ email, role: ROLES.ADVISOR });
    if (!advisor) return res.status(404).json({ success: false, error: { code: 'ADVISOR_NOT_FOUND', message: 'No advisor account matches that email.', hint: 'Check the spelling or ask the Administrator to create the advisor account.' } });
    if (advisor.accountStatus !== ACCOUNT_STATUS.ACTIVE) return res.status(409).json({ success: false, error: { code: 'ADVISOR_ACCOUNT_INACTIVE', message: 'That advisor account is inactive.', hint: 'Reactivate the account before adding advising membership.' } });
    if ((advisor.advisingStatus || 'ACTIVE') === 'ACTIVE') return res.status(409).json({ success: false, error: { code: 'ADVISOR_ALREADY_MEMBER', message: 'This advisor is already in the advising system.', hint: 'Choose another advisor or review the current roster.' } });
    advisor.advisingStatus = 'ACTIVE';
    await advisor.save();
    await ActivityEvent.create({ targetType: 'Advisor', targetId: advisor._id, action: 'ADVISOR_ADDED', actorId: req.auth.id, actorRole: req.auth.role, details: { email } });
    const notification = await notifyAdvisorMembership(advisor, 'ADVISOR_ADDED');
    return res.status(201).json({ success: true, data: { advisor: advisorView(advisor), notification } });
  } catch (error) { return next(error); }
});

router.delete('/', async (req, res, next) => {
  try {
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    if (!emailPattern.test(email)) return res.status(400).json({ success: false, error: { code: 'INVALID_GUC_EMAIL', message: 'Enter a valid GUC email for the advisor.', hint: 'Use the email address on the advisor’s GUC account.' } });
    const advisor = await User.findOne({ email, role: ROLES.ADVISOR });
    if (!advisor) return res.status(404).json({ success: false, error: { code: 'ADVISOR_NOT_FOUND', message: 'No advisor account matches that email.', hint: 'Refresh the roster and check the address.' } });
    if ((advisor.advisingStatus || 'ACTIVE') !== 'ACTIVE') return res.status(409).json({ success: false, error: { code: 'ADVISOR_NOT_MEMBER', message: 'This advisor is already removed from the advising system.', hint: 'Refresh the advisor roster.' } });
    advisor.advisingStatus = 'REMOVED';
    await advisor.save();
    await ActivityEvent.create({ targetType: 'Advisor', targetId: advisor._id, action: 'ADVISOR_REMOVED', actorId: req.auth.id, actorRole: req.auth.role, details: { email } });
    const notification = await notifyAdvisorMembership(advisor, 'ADVISOR_REMOVED');
    return res.json({ success: true, data: { advisor: advisorView(advisor), notification } });
  } catch (error) { return next(error); }
});

router.patch('/students/:studentId/advisor', async (req, res, next) => {
  try {
    const { studentId } = req.params;
    const advisorId = req.body?.advisorId;
    if (!mongoose.Types.ObjectId.isValid(studentId)) return res.status(400).json({ success: false, error: { code: 'INVALID_STUDENT_ID', message: 'The student record ID is invalid.', hint: 'Refresh the directory and select the student again.' } });
    if (advisorId !== null && typeof advisorId !== 'string') return res.status(400).json({ success: false, error: { code: 'INVALID_ADVISOR_ID', message: 'Choose a valid advisor.', hint: 'Select an advisor from the active advisor list.' } });
    if (advisorId && !mongoose.Types.ObjectId.isValid(advisorId)) return res.status(400).json({ success: false, error: { code: 'INVALID_ADVISOR_ID', message: 'Choose a valid advisor.', hint: 'Select an advisor from the active advisor list.' } });
    const expectedAdvisorId = req.body?.expectedAdvisorId;
    if (expectedAdvisorId !== null && typeof expectedAdvisorId !== 'string') return res.status(400).json({ success: false, error: { code: 'INVALID_EXPECTED_ADVISOR_ID', message: 'Refresh the student record before assigning an advisor.', hint: 'Submit the advisor currently shown on the student record as expectedAdvisorId.' } });
    if (expectedAdvisorId && !mongoose.Types.ObjectId.isValid(expectedAdvisorId)) return res.status(400).json({ success: false, error: { code: 'INVALID_EXPECTED_ADVISOR_ID', message: 'The current advisor reference is invalid.', hint: 'Refresh the student record and try again.' } });
    const keyHeader = req.headers['idempotency-key'];
    const idempotencyKey = typeof keyHeader === 'string' ? keyHeader.trim() : '';
    if (!idempotencyKey || idempotencyKey.length > 128) return res.status(400).json({ success: false, error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'This assignment request needs a valid request identity.', hint: 'Retry using the same Idempotency-Key for this action; use a new key for a new assignment.' } });

    const result = await assignAdvisingStudent({
      studentId,
      advisorId: advisorId || null,
      expectedAdvisorId: expectedAdvisorId || null,
      idempotencyKey,
      actorId: req.auth.id,
      actorRole: req.auth.role,
    });
    return res.json({ success: true, data: { unchanged: result.unchanged, advisor: result.advisor ? advisorView(result.advisor) : null } });
  } catch (error) {
    if (error instanceof AdvisorAssignmentError) {
      return res.status(error.status).json({ success: false, error: { code: error.code, message: error.message, hint: error.hint } });
    }
    return next(error);
  }
});

export default router;
