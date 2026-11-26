import Student from '../models/Student.js';
import User from '../models/User.js';
import CourseOffering from '../models/CourseOffering.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';

export async function getStaffDashboard(req, res) {
  const role = req.user?.role;
  if (!['ADMINISTRATOR', 'COORDINATOR', 'ADVISOR'].includes(role)) return res.status(403).json({ success: false,
    error: { code: 'FORBIDDEN', message: 'This overview is for staff accounts.', hint: 'Use your student dashboard instead.' } });
  const scope = role === 'ADVISOR' ? { type: 'Advising', advisor: req.user.id } : {};
  try {
    const preview = Student.find(scope).select('_id fullName studentId email type major semester accountStatus').sort({ fullName: 1 }).limit(5).lean();
    let counts;
    if (role === 'ADMINISTRATOR') {
      const [students, activeStudents, staff, draftOfferings] = await Promise.all([
        Student.countDocuments({}), Student.countDocuments({ accountStatus: 'ACTIVE' }),
        User.countDocuments({}), CourseOffering.countDocuments({ status: 'Draft' }),
      ]);
      counts = { students, activeStudents, staff, draftOfferings };
    } else if (role === 'COORDINATOR') {
      const [normalStudents, advisingStudents, unassignedAdvising, activeAdvisors] = await Promise.all([
        Student.countDocuments({ type: 'Normal' }), Student.countDocuments({ type: 'Advising' }),
        Student.countDocuments({ type: 'Advising', accountStatus: 'ACTIVE', advisor: null }),
        User.countDocuments({ role: 'ADVISOR', accountStatus: 'ACTIVE', advisingStatus: { $ne: 'REMOVED' } }),
      ]);
      counts = { normalStudents, advisingStudents, unassignedAdvising, activeAdvisors };
    } else {
      const assigned = await Student.find(scope).select('_id accountStatus').lean();
      const pending = { status: 'Pending', student: { $in: assigned.map(student => student._id) } };
      const [pendingSlots, pendingExceptions] = assigned.length ? await Promise.all([
        AdvisingSlotChangeRequest.countDocuments(pending), AdvisingRequest.countDocuments(pending),
      ]) : [0, 0];
      counts = { assignedStudents: assigned.length, activeAssigned: assigned.filter(student => student.accountStatus === 'ACTIVE').length, pendingSlots, pendingExceptions };
    }
    const students = (await preview).map(({ _id, ...student }) => ({ ...student, id: String(_id) }));
    return res.json({ success: true, data: { counts, students, scope: role === 'ADVISOR' ? 'assigned' : 'registry' } });
  } catch {
    return res.status(500).json({ success: false, error: { code: 'DASHBOARD_UNAVAILABLE',
      message: 'The staff overview could not be loaded.', hint: 'Retry the overview. Your records have not been changed.' } });
  }
}
