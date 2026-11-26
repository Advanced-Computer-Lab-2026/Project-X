import GraduationPlan from '../models/GraduationPlan.js';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { loadGraduationAcademicHistory } from './graduationAcademicHistory.js';
import { checkGraduationPlan } from './graduationPlanRules.js';
import { approvedExitExamForPlan } from './approvedExitExam.js';
import Course from '../models/Course.js';
import { readActivatedGraduationAllowances } from './graduationAllowances.js';
import { inTransaction } from './advisingSlots.js';
import { notifyCoordinatorsOfWorkflowTransition, logNoActiveCoordinatorRecipients } from './coordinatorWorkflowNotifications.js';

export async function evaluateGraduationPlan(studentId, input, {
  students = Student, terms = AcademicTerm, courses = Course, plans = GraduationPlan,
  loadHistory = loadGraduationAcademicHistory, loadExitExam = approvedExitExamForPlan,
  loadAllowances = readActivatedGraduationAllowances, now = new Date(),
} = {}) {
  const student = await students.findById(studentId).lean();
  const unavailable = (code, message) => ({ valid: false, issues: [{ code, message }], terms: [], planningWindow: [] });
  if (!student || student.type !== 'Advising') return unavailable('STUDENT_NOT_FOUND', 'The advising student is no longer available. Return to the advising list and select an existing student.');
  await loadHistory(student);
  const majorPatterns = [student.major, student.faculty].filter(Boolean).map(value => new RegExp(`^${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
  // Match main's academic-history catalogue scope. An empty/unconfigured catalogue
  // must not be interpreted as proof that all graduation requirements are complete.
  if (!await courses.exists({ $or: [{ major: { $in: majorPatterns } }, { 'curriculumPlacements.scope': { $in: ['Common', student.major].filter(Boolean) } }] })) {
    return unavailable('CURRICULUM_UNAVAILABLE', 'No curriculum is configured for this student. Ask an Administrator to restore the catalogue before submitting.');
  }
  const calendar = await terms.find().lean();
  const plan = input.planId ? await plans.findOne({ _id: input.planId, student: studentId, academicYear: input.academicYear }).lean() : null;
  const exitExam = await loadExitExam(plan, student.courseRecord.remaining);
  const activatedAllowances = await loadAllowances(student, calendar);
  const validation = checkGraduationPlan({ student, remaining: student.courseRecord.remaining, completed: student.courseRecord.completed,
    academicYear: input.academicYear, assignments: input.assignments, calendar, approvedExitExamCourseCode: exitExam?.courseCode,
    now, checkExtraHours: true, activatedAllowances });
  if (exitExam) validation.exitExam = exitExam;
  for (const message of student.courseRecord.requirementWarnings || []) validation.issues.push({ code: 'UNRESOLVED_CURRICULUM', message });
  validation.valid = validation.issues.length === 0;
  return validation;
}

export async function submitGraduationPlan({ studentId, advisorId, planId }, {
  plans = GraduationPlan, evaluate = evaluateGraduationPlan, transact = inTransaction,
  notify = notifyCoordinatorsOfWorkflowTransition,
} = {}) {
  const filter = { _id: planId, student: studentId, createdBy: advisorId };
  const plan = await plans.findOne(filter).lean();
  if (!plan) return { status: 404, code: 'PLAN_NOT_FOUND', message: 'Plan not found.', hint: 'Open one of your own saved plans.' };
  // A retry after a lost response must not submit or create a second record.
  if (plan.status === 'Submitted') return { plan };
  if (plan.status !== 'Draft') return { status: 409, code: 'PLAN_NOT_DRAFT', message: 'Only a draft can be submitted.', hint: 'Reload your saved plans and open an editable draft.' };
  const validation = await evaluate(studentId, { academicYear: plan.academicYear, assignments: plan.assignments, planId: plan._id });
  if (!validation.valid) return { status: 422, code: 'PLAN_NOT_READY', message: 'Resolve the plan issues before submitting.', hint: 'Review the issues, update your draft, and try again.', validation };
  let transition;
  try {
    transition = await transact(async session => {
      const submitted = await plans.findOneAndUpdate({ ...filter, status: 'Draft', updatedAt: plan.updatedAt }, {
        $set: { status: 'Submitted', submittedAt: new Date(), submissionValidation: validation },
        $inc: { submissionVersion: 1 },
      }, { returnDocument: 'after', runValidators: true, session });
      if (!submitted) return null;

      const notice = await notify({
        studentId: submitted.student,
        actorId: advisorId,
        actorRole: 'ADVISOR',
        eventAction: 'GRADUATION_PLAN_SUBMITTED',
        eventKey: `graduation-plan:${submitted._id}:submission:${submitted.submissionVersion}`,
        notificationType: 'GRADUATION_PLAN_SUBMITTED',
        title: 'Graduation plan submitted',
        message: 'A graduation plan was submitted for Coordinator review.',
        relatedEntityId: submitted._id,
        details: { planId: String(submitted._id), submissionVersion: submitted.submissionVersion },
        session,
      });
      return { plan: submitted, notice };
    });
  } catch (error) {
    if (error.code === 20 || error.codeName === 'IllegalOperation' || /transaction numbers are only allowed|transactions are not supported|replica set|sessions are not supported/i.test(error.message || '')) {
      return { status: 503, code: 'TRANSACTIONS_UNAVAILABLE', message: 'The graduation plan could not be submitted atomically.', hint: 'Ask the Administrator to connect to a transaction-capable MongoDB deployment, then retry.' };
    }
    throw error;
  }
  if (!transition) {
    // Concurrent retries can both validate the same version. Return the single
    // persisted submission if the other request won; it owns the sole event.
    const latest = await plans.findOne(filter).lean();
    if (latest?.status === 'Submitted') return { plan: latest };
    return { status: 409, code: 'PLAN_CHANGED', message: 'The plan changed while it was being checked.', hint: 'Reload the plan and submit the latest version.' };
  }
  logNoActiveCoordinatorRecipients(transition.notice);
  return { plan: transition.plan };
}
