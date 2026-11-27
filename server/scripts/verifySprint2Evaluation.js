// Read-only verification of the prepared evaluation data. No emails/payments.
import 'dotenv/config';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { writeFile } from 'node:fs/promises';
import Student from '../models/Student.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import StudentSchedule from '../models/StudentSchedule.js';
import CourseOffering from '../models/CourseOffering.js';
import GraduationPlan from '../models/GraduationPlan.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { bachelorEligibility } from '../services/advisingAllowance.js';
import { loadExitExamEligibility } from '../services/exitExamEligibility.js';
import { evaluateGraduationPlan } from '../services/graduationSubmission.js';
import { sameSubjects, assertCompleteCourses } from '../services/schedulingRules.js';
import { getPasswordResetConfig } from '../config/passwordReset.js';
import { createPaymobGateway } from '../services/paymentGateway.js';

const result = { checkedAt: new Date().toISOString(), stage: 'connect', assertions: [], integrations: {} };
const check = (name, passed, details) => {
  result.assertions.push({ name, passed, details });
  if (!passed) result.failed = true;
};
try {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000, connectTimeoutMS: 10000, socketTimeoutMS: 30000, maxPoolSize: 2, autoIndex: false, autoCreate: false });
  result.database = mongoose.connection.name;
  result.stage = 'load accounts and catalogue';
  const students = await Student.find().lean(), catalogue = await Course.find().lean();
  const person = name => students.find(s => s.fullName === name);
  for (const name of ['Karim Samir','Salma Wael','Ziad Fathy']) {
    result.stage = `exit eligibility ${name}`;
    const s = person(name), plan = await GraduationPlan.findOne({ student: s._id, status: 'Draft' }).sort({ createdAt: -1 }).lean();
    const eligibility = await loadExitExamEligibility(s._id, plan);
    check(`Exit eligibility: ${name}`, eligibility?.eligible === true, { status: eligibility?.status, course: eligibility?.course?.courseCode, plan: String(plan?._id) });
  }
  for (const plan of await GraduationPlan.find({ status: { $in: ['Submitted','Accepted'] } }).lean()) {
    result.stage = `plan ${plan._id}`;
    const validation = await evaluateGraduationPlan(plan.student, { academicYear: plan.academicYear, assignments: plan.assignments, planId: plan._id });
    check(`Graduation plan: ${plan.status} ${plan._id}`, validation.valid, validation.issues);
  }
  const bachelor = person('TEST FR60 Bachelor Student');
  check('Bachelor eligible', bachelorEligibility({ student: bachelor, catalogue, records: await CourseRecord.find({ student: bachelor._id }).lean() }).eligible);
  const adham = await StudentSchedule.findOne({ student: person('Adham Mounir')._id, status: 'Processed' }).sort({ createdAt: 1 }).lean();
  const tameem = await StudentSchedule.findOne({ student: person('Tameem Salama')._id, academicTerm: adham.academicTerm }).lean();
  const layla = await StudentSchedule.findOne({ student: person('Layla Naeem')._id, academicTerm: adham.academicTerm }).lean();
  for (const s of [adham,tameem,layla]) assertCompleteCourses(s.courses);
  check('Matching normal schedules', sameSubjects(adham.courses, tameem.courses));
  check('Nonmatching normal schedules', !sameSubjects(adham.courses, layla.courses));
  for (const request of await AdvisingSlotChangeRequest.find({ status: 'Pending' }).lean()) {
    const schedule = await StudentSchedule.findById(request.schedule).lean();
    check(`Pending slot request ${request._id}`, schedule?.status === 'Ready for Student Review' && schedule.courses.some(c => c.slots.some(slot => String(slot.slotId) === String(request.currentSlotId))));
  }
  const full = [];
  for (const offering of await CourseOffering.find({ status: 'Open' }).lean()) {
    for (const slot of offering.scheduleSlots.filter(s => s.enrolledCount >= s.capacity)) full.push({ course: catalogue.find(c => String(c._id) === String(offering.course))?.code, academicTerm: String(offering.academicTerm), group: slot.group, type: slot.type, day: slot.day, period: slot.period, slotId: String(slot._id) });
  }
  check('Full slots exist', full.length > 0, full);
  const pending = await ExtraHoursRequest.find({ coordinatorDecision: 'Pending', withdrawnAt: null }).lean();
  check('Three pending extra-hours requests', pending.length >= 3, pending.map(p => ({ student: String(p.student), id: String(p._id), amount: p.totalCost })));
  result.integrations.paymentConfigurationComplete = createPaymobGateway().isConfigured();
  result.integrations.googleLiveOAuthConfigured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && !process.env.GOOGLE_CLIENT_ID.includes('mock'));
  try {
    const config = getPasswordResetConfig();
    const transport = nodemailer.createTransport(config.smtp);
    try { await transport.verify(); result.integrations.smtp = { verified: true, sentMessages: 0 }; }
    finally { transport.close(); }
  } catch (error) { result.integrations.smtp = { verified: false, type: error.name, code: error.code || null, responseCode: error.responseCode || null, sentMessages: 0 }; }
  await writeFile(new URL('../../.tmp/evaluation-final-verification.json', import.meta.url), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ database: result.database, assertions: result.assertions.length, failed: result.assertions.filter(a => !a.passed), integrations: result.integrations }));
  if (result.failed) process.exitCode = 1;
} catch (error) { console.error('Read-only verification failed at ' + result.stage + ': ' + error.name); process.exitCode = 1; }
finally { await mongoose.disconnect(); }
