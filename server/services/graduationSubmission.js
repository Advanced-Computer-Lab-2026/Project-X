import GraduationPlan from '../models/GraduationPlan.js';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { attachAcademicHistory } from '../controllers/advisingStudentController.js';
import { checkGraduationPlan } from './graduationPlanRules.js';

export async function evaluateGraduationPlan(studentId, input) {
  const student = await Student.findById(studentId).lean();
  if (!student) throw Object.assign(new Error('Student not found.'), { status: 404 });
  await attachAcademicHistory(student);
  const calendar = await AcademicTerm.find().lean();
  const validation = checkGraduationPlan({ student, remaining: student.courseRecord.remaining, completed: student.courseRecord.completed, ...input, calendar });
  for (const message of student.courseRecord.requirementWarnings || []) validation.issues.push({ code: 'UNRESOLVED_CURRICULUM', message });
  validation.valid = validation.issues.length === 0;
  return validation;
}

export async function submitGraduationPlan({ studentId, advisorId, planId }, { plans = GraduationPlan, evaluate = evaluateGraduationPlan } = {}) {
  const filter = { _id: planId, student: studentId, createdBy: advisorId };
  const plan = await plans.findOne(filter).lean();
  if (!plan) return { status: 404, code: 'PLAN_NOT_FOUND', message: 'Plan not found.', hint: 'Open one of your own saved plans.' };
  // A retry after a lost response must not submit or create a second record.
  if (plan.status === 'Submitted') return { plan };
  const validation = await evaluate(studentId, { academicYear: plan.academicYear, assignments: plan.assignments });
  if (!validation.valid) return { status: 422, code: 'PLAN_NOT_READY', message: 'Resolve the plan issues before submitting.', hint: 'Review the issues, update your draft, and try again.', validation };
  const submitted = await plans.findOneAndUpdate({ ...filter, status: 'Draft', updatedAt: plan.updatedAt }, {
    $set: { status: 'Submitted', submittedAt: new Date(), submissionValidation: validation },
  }, { new: true, runValidators: true });
  if (!submitted) return { status: 409, code: 'PLAN_CHANGED', message: 'The plan changed while it was being checked.', hint: 'Reload the plan and submit the latest version.' };
  return { plan: submitted };
}
