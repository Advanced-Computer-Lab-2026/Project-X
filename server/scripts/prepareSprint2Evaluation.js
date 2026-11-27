// Evaluation fixtures: preview from the audited snapshot; --apply commits guarded,
// validated changes in one transaction. Never deletes records or resets passwords.
import 'dotenv/config';
import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import Student from '../models/Student.js';
import User from '../models/User.js';
import CourseRecord from '../models/CourseRecord.js';
import StudentSchedule from '../models/StudentSchedule.js';
import CourseOffering from '../models/CourseOffering.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import GraduationPlan from '../models/GraduationPlan.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';
import { CourseOfferingRequest } from '../models/CourseOfferingRequest.js';
import { normalizeCode, bachelorEligibility, calculateAllowance, latestAttemptsByCode } from '../services/advisingAllowance.js';
import { graduationAcademicHistory } from '../services/graduationAcademicHistory.js';
import { checkGraduationFeasibility } from '../services/graduationFeasibility.js';
import { checkGraduationPlan } from '../services/graduationPlanRules.js';
import { checkExitExamPlacement } from '../services/exitExamEligibility.js';
import { validateScheduleDetailed } from '../services/advisingValidation.js';
import { selectCourseSlots, assertCompleteCourses, resolveCreditHours } from '../services/schedulingRules.js';
import { calculateExtraHoursCostAndEligibility } from '../controllers/extraHoursController.js';
import { postWalletTransaction } from '../services/walletLedger.js';

const base = new URL('../../.tmp/', import.meta.url);
const audit = JSON.parse(await readFile(new URL('evaluation-audit.json', base)));
const c = audit.collections;
const stamp = new Date('2026-11-27T12:00:00+02:00');
const prefix = 'EVAL27';
const id = key => new mongoose.Types.ObjectId(createHash('sha256').update(`${prefix}:${key}`).digest('hex').slice(0, 24));
const equalId = (a, b) => String(a) === String(b);
const must = (condition, message) => { if (!condition) throw new Error(message); };
const student = name => { const s = c.students.find(s => s.fullName === name); must(s, `Missing ${name}`); return s; };
const course = code => { const v = c.courses.find(v => normalizeCode(v.code) === normalizeCode(code)); must(v, `Missing course ${code}`); return v; };
const term = name => { const v = c.academicterms.find(v => v.name.trim() === name); must(v, `Missing term ${name}`); return v; };
const winter = term('Winter 2026'), spring = term('Spring 2027 (TEST)'), summer = term('Summer 2027');
const coordinator = c.users.find(u => u.role === 'COORDINATOR' && u.accountStatus === 'ACTIVE');
const noura = c.users.find(u => u.email === 'noura.hassan@guc.edu.eg');
const allowances = c.academicterms.map(t => ({ termId: t._id, verified: true, extraHours: 0 }));
const inserts = [], updates = [], checks = [], walletPostings = [];
const clone = value => structuredClone(value);
function update(Model, before, fields, key) {
  const inserted = inserts.find(i => i.Model === Model && equalId(i.doc._id, before._id));
  if (inserted) { Object.assign(inserted.doc, fields); Object.assign(before, fields); return; }
  const existing = updates.find(u => u.Model === Model && equalId(u.before._id, before._id));
  if (existing) Object.assign(existing.fields, fields);
  else updates.push({ Model, before: clone(before), fields, key });
  Object.assign(before, fields);
}
function add(Model, fields, key, age = 0) {
  const date = new Date(stamp.getTime() - age * 86400000);
  const doc = { _id: id(key), ...fields, createdAt: date, updatedAt: date };
  inserts.push({ Model, doc, key });
  return doc;
}
function recordsFor(s) { return c.courserecords.filter(r => equalId(r.student, s._id)); }
function addRecord(s, code, status = 'passed') {
  const cr = course(code);
  if (status === 'passed' && recordsFor(s).some(r => normalizeCode(r.courseCode) === normalizeCode(code) && r.status === 'passed')) return;
  const record = add(CourseRecord, { student: s._id, courseCode: cr.code, courseName: cr.name,
    creditHours: resolveCreditHours(cr), semester: cr.curriculumPlacements.find(p => ['Common', s.major].includes(p.scope))?.semester || 1,
    academicYear: '2025-2026', term: 'Second-Makeup', status, grade: status === 'passed' ? 'Pass' : 'F', removalApproved: false,
  }, `record:${s.studentId}:${normalizeCode(code)}:${status}`, 60);
  const conflict = recordsFor(s).find(r => normalizeCode(r.courseCode) === normalizeCode(code) && r.academicYear === record.academicYear && r.term === record.term);
  must(!conflict, `Existing attempt conflicts with ${s.fullName} ${code}`);
  c.courserecords.push(record);
}
function history(s) { return graduationAcademicHistory(s, c.courses, recordsFor(s), c.studentschedules.filter(r => equalId(r.student, s._id))); }
function completeExcept(s, blocked) {
  const keep = new Set(blocked.map(normalizeCode));
  for (const item of history(s).remaining) if (!keep.has(normalizeCode(item.courseCode))) addRecord(s, item.courseCode);
}
// Repair the catalogue-language gaps in existing accounts, preserving every old attempt.
const ahmed = student('Ahmed Hany'), bachelor = student('TEST FR60 Bachelor Student');
for (const code of ['AS102','SM101','CPS402','RPW401','DE101','DE202','DE303','DE404']) addRecord(ahmed, code);
for (const code of ['DE101','DE202','DE303','DE404']) addRecord(bachelor, code);
update(Student, bachelor, { advisor: noura._id }, 'assign-bachelor-advisor');
for (const s of [bachelor]) {
  const result = bachelorEligibility({ student: s, records: recordsFor(s), catalogue: c.courses });
  must(result.eligible, `Bachelor eligibility failed: ${s.fullName}`);
  checks.push({ scenario: 'Bachelor eligible', student: s.fullName, result });
}
// Real prerequisite chains, rather than a flag pretending that an exit exam is allowed.
for (const [name, blocked, target, assignments, pending] of [
  ['Karim Samir', ['CSIS402','CSEN601','CSEN702'], 'CSEN702', [['CSIS402','Spring'],['CSEN601','Summer']], true],
  ['Salma Wael', ['CSIS402','CSEN601','CSEN702'], 'CSEN702', [['CSIS402','Spring'],['CSEN601','Summer']], true],
  ['Ziad Fathy', ['DMET603','DMET703','DMET902','DMET1001','DMET1003'], 'DMET902', [['DMET603','Spring'],['DMET703','Summer'],['DMET1001','Summer'],['DMET1003','Summer']], false],
]) {
  const s = student(name);
  update(Student, s, { semester: 10 }, `final-year-exit-fixture:${s.studentId}`);
  completeExcept(s, blocked);
  addRecord(s, target, 'failed');
  const plan = add(GraduationPlan, { student: s._id, createdBy: s.advisor, status: 'Draft', academicYear: '2026-2027',
    assignments: [...assignments.map(([code, season]) => ({ courseCode: course(code).code, term: season })), { courseCode: course(target).code, term: null }],
  }, `exit-plan:${s.studentId}`);
  const eligibility = checkExitExamPlacement({ student: s, ...history(s), records: recordsFor(s), plan,
    calendar: c.academicterms, activatedAllowances: allowances, now: stamp });
  must(eligibility.eligible, `${name} exit eligibility: ${eligibility.status} ${eligibility.message}`);
  checks.push({ scenario: 'Exit exam eligible', student: name, plan: String(plan._id), result: eligibility });
  if (pending) add(ExitExamRequest, { student: s._id, requestedBy: s.advisor, courseCode: course(target).code,
    courseName: course(target).name, academicYear: '2026-2027', reason: `${prefix}: pending exit-exam demonstration; prerequisite chain cannot fit the planning year.`,
    graduationPlan: plan._id, eligibilityEvidence: eligibility, status: 'Pending',
  }, `exit-pending:${s.studentId}`);
  if (name === 'Karim Samir') add(ExitExamRequest, { student: s._id, requestedBy: s.advisor, courseCode: course(target).code,
    courseName: course(target).name, academicYear: '2026-2027', reason: `${prefix}: historical rejected request for report filtering.`,
    graduationPlan: plan._id, eligibilityEvidence: eligibility, status: 'Rejected', decidedBy: coordinator._id,
    decidedAt: new Date(stamp.getTime() - 86400000), responseNote: `${prefix}: historical evaluation fixture; revised pending request is separate.`, decisionValidation: eligibility,
  }, `exit-rejected:${s.studentId}`, 2);
}
// A validated draft plus two independently actionable submissions on an existing account.
const feasible = checkGraduationFeasibility({ student: bachelor, ...history(bachelor), calendar: c.academicterms,
  academicYear: '2026-2027', activatedAllowances: allowances, now: stamp });
must(feasible.status === 'FEASIBLE', 'Bachelor graduation plan is not feasible');
for (const key of ['draft','submit-approve','submit-reject']) {
  const submitted = key !== 'draft';
  add(GraduationPlan, { student: bachelor._id, createdBy: noura._id, status: submitted ? 'Submitted' : 'Draft', academicYear: '2026-2027',
    assignments: feasible.assignments.map(({ courseCode, term }) => ({ courseCode, term })),
    ...(submitted ? { submittedAt: stamp, submissionVersion: 1, submissionValidation: feasible.validation } : {}),
  }, `graduation:${key}`);
}
const accepted = c.graduationplans.find(p => equalId(p.student, ahmed._id) && p.status === 'Accepted');
must(accepted, 'Ahmed accepted plan missing');
const acceptedCheck = checkGraduationPlan({ student: ahmed, ...history(ahmed), assignments: accepted.assignments,
  academicYear: accepted.academicYear, calendar: c.academicterms, activatedAllowances: allowances, now: stamp });
must(acceptedCheck.valid, 'Existing accepted graduation plan is not valid after history repair');
checks.push({ scenario: 'Accepted plan revalidated', student: ahmed.fullName, plan: accepted._id, result: acceptedCheck });

const seatDeltas = new Map();
// Publish the two missing future offerings needed by these schedule examples.
for (const [code, destination] of [['CSEN601',spring],['CSEN903',summer]]) {
  const cr = course(code);
  if (c.courseofferings.some(o => equalId(o.course, cr._id) && equalId(o.academicTerm, destination._id))) continue;
  const source = c.courseofferings.find(o => equalId(o.course, cr._id) && o.status === 'Open');
  must(source, `No source timetable for ${code}`);
  const { _id, createdAt, updatedAt, __v, ...fields } = clone(source);
  const offering = add(CourseOffering, { ...fields, academicTerm: destination._id, coordinator: coordinator._id,
    status: 'Open', enrolledCount: 0, notes: `${prefix}: evaluation offering copied from an existing timetable.`,
    scheduleSlots: source.scheduleSlots.map((slot, index) => ({ ...slot, _id: id(`offering-slot:${code}:${destination.name}:${index}`), enrolledCount: 0 })),
  }, `offering:${code}:${destination.name}`);
  c.courseofferings.push(offering);
}
function seats(courses, delta) {
  for (const row of courses) {
    const key = String(row.offeringId);
    if (!seatDeltas.has(key)) seatDeltas.set(key, { course: 0, slots: new Map() });
    const d = seatDeltas.get(key); d.course += delta;
    for (const slot of row.slots) d.slots.set(String(slot.slotId), (d.slots.get(String(slot.slotId)) || 0) + delta);
  }
}
function snapshot(s, t, code) {
  const cr = course(code), off = c.courseofferings.find(o => equalId(o.course, cr._id) && equalId(o.academicTerm, t._id) && o.status === 'Open');
  must(off, `No open ${code} offering in ${t.name}`);
  const semester = cr.curriculumPlacements.find(p => [s.major, 'Common'].includes(p.scope))?.semester || s.semester;
  for (const group of [...new Set(off.scheduleSlots.map(slot => slot.group))]) {
    for (const option of [...new Set(off.scheduleSlots.map(slot => slot.optionNumber ?? 1))]) {
      try {
        const ids = off.scheduleSlots.filter(slot => slot.group === group && (slot.optionNumber ?? 1) === option).map(slot => slot._id);
        return selectCourseSlots({ ...off, course: cr }, ids, s.major, semester, group);
      } catch { /* Try the next complete timetable option. */ }
    }
  }
  throw new Error(`No complete snapshot for ${code} ${t.name}`);
}
for (const [t, code, status] of [[winter,'CSEN903','Draft'],[spring,'CSEN601','Processed'],[summer,'CSEN903','Ready for Student Review']]) {
  const rows = [snapshot(ahmed, t, code)]; assertCompleteCourses(rows);
  const events = status === 'Draft' ? [] : ['Ready for Student Review', ...(status === 'Processed' ? ['Processed'] : [])].map(action => ({
    action, by: coordinator._id, byName: coordinator.fullName, byEmail: coordinator.email, byRole: coordinator.role, at: stamp,
  }));
  const fields = { student: ahmed._id, academicTerm: t._id, courses: rows, complete: true, validationIssues: [], status,
    workflowHistory: events, ...(status === 'Processed' ? { processedAt: stamp } : {}) };
  const existing = c.studentschedules.find(r => equalId(r.student, ahmed._id) && equalId(r.academicTerm, t._id));
  if (existing) { must(existing.status === 'Draft' && existing.courses.length === 0, 'Ahmed schedule was edited since audit'); seats(existing.courses, -1); update(StudentSchedule, existing, fields, `schedule:${status}`); }
  else add(StudentSchedule, fields, `schedule:${status}`);
  seats(rows, 1);
  checks.push({ scenario: status === 'Draft' ? 'Complete draft' : status, student: ahmed.fullName, term: t.name });
}

// A nonmatching normal-student group: keep every existing group and move only Layla,
// who has no swap request. The subset has a valid published template and seat counts.
const layla = student('Layla Naeem');
must(!c.scheduleswaprequests.some(r => equalId(r.requester || r.student, layla._id)), 'Layla has swap history; do not change her group');
const normalSchedule = c.studentschedules.find(r => equalId(r.student, layla._id) && equalId(r.academicTerm, winter._id));
const subset = normalSchedule.courses.slice(0, 3).map(row => {
  const offering = c.courseofferings.find(o => equalId(o._id, row.offeringId));
  const slots = row.slots.map(slot => {
    const source = offering.scheduleSlots.find(s => equalId(s._id, slot.slotId));
    return { ...source, _id: id(`nonmatching-slot:${row.courseCode}:${slot.slotId}`), group: '4', enrolledCount: 0 };
  });
  update(CourseOffering, offering, { scheduleSlots: [...offering.scheduleSlots, ...slots] }, 'nonmatching-group-slots');
  const cr = c.courses.find(cr => equalId(cr._id, offering.course));
  return selectCourseSlots({ ...offering, course: cr }, slots.map(s => s._id), layla.major, layla.semester, '4');
});
const template = add(ScheduleTemplate, { name: 'Evaluation - nonmatching subjects (Group 4)', major: 'CS', semester: 1,
  academicTerm: winter._id, groupNumber: '4', published: true }, 'nonmatching-template');
for (const row of subset) add(ScheduleTemplateOffering, { template: template._id, courseOffering: row.offeringId, slotIds: row.slots.map(s => s.slotId) }, `subset:${row.courseCode}`);
seats(normalSchedule.courses, -1); seats(subset, 1);
update(StudentSchedule, normalSchedule, { template: template._id, groupNumber: '4', courses: subset }, 'normal-nonmatching-schedule');
function swapFields(s, desiredNumber) {
  const schedule = c.studentschedules.find(r => equalId(r.student, s._id) && equalId(r.academicTerm, winter._id));
  const current = c.scheduletemplates.find(t => equalId(t._id, schedule.template));
  const desired = c.scheduletemplates.find(t => t.groupNumber === desiredNumber);
  must(current && desired, 'Swap templates missing');
  return { requester: s._id, academicTerm: winter._id, requesterSchedule: schedule._id,
    currentGroup: { templateId: current._id, name: current.name, groupNumber: current.groupNumber },
    currentSchedule: schedule.courses, desiredGroups: [{ templateId: desired._id, name: desired.name, groupNumber: desired.groupNumber }], status: 'Open' };
}
for (const [name, destination] of [['Adham Mounir','3'],['basmala ali','2']]) {
  const s = student(name);
  must(!c.scheduleswaprequests.some(r => equalId(r.requester, s._id) && r.status === 'Open'), `${name} already has an open swap`);
  add(ScheduleSwapRequest, swapFields(s, destination), `swap:${s.studentId}`);
}
// Bring the existing legacy Open swap into the current schema instead of duplicating it.
for (const legacy of c.scheduleswaprequests.filter(r => r.status === 'Open' && !r.requester && r.student)) {
  const s = c.students.find(s => equalId(s._id, legacy.student));
  update(ScheduleSwapRequest, legacy, swapFields(s, '2'), 'legacy-open-swap-migration');
}
// Three independent pending mandatory removals, preserving the existing approved history.
for (const [index, name] of ['Adam Hany','Tarek Emad','Hana Mostafa'].entries()) {
  const s = student(name), records = recordsFor(s);
  const passed = new Set(records.filter(r => r.status === 'passed').map(r => normalizeCode(r.courseCode)));
  const r = records.find(r => ['failed','unattended'].includes(r.status) && !r.removalApproved && !passed.has(normalizeCode(r.courseCode)));
  must(r, `No mandatory candidate for ${name}`);
  const fields = { student: s._id, requestedBy: s.advisor, academicTerm: winter._id, requestType: 'Mandatory Course Removal',
    courseCode: r.courseCode, courseName: r.courseName, reasonCategory: 'Other Academic Justification',
    reason: `${prefix}: independent ${['approval','rejection','withdrawal'][index]} demonstration; review the academic justification live.`, status: 'Pending' };
  add(AdvisingRequest, fields, `mandatory-pending:${s.studentId}`);
  if (index === 0) for (const status of ['Rejected','Withdrawn']) add(AdvisingRequest, { ...fields, status,
    reason: `${prefix}: historical ${status.toLowerCase()} example for reports.`,
    ...(status === 'Rejected' ? { respondedBy: coordinator._id, respondedAt: stamp, responseNote: 'Evaluation historical example: justification was not accepted.' } : { withdrawnAt: stamp }),
  }, `mandatory-history:${status}`, 3);
}
// Three pending extra-hours requests with costs computed by the application's rules.
for (const [name, code, graduating] of [['Tarek Emad','AS102',false],['Karim Samir','CSIS402',true],['Salma Wael','CSIS402',true]]) {
  const s = student(name), cr = course(code);
  const breakdown = calculateExtraHoursCostAndEligibility(s, [{ courseCode: cr.code, courseName: cr.name, creditHours: resolveCreditHours(cr) }], graduating, recordsFor(s));
  add(ExtraHoursRequest, { student: s._id, advisor: s.advisor, academicTerm: winter._id,
    ...breakdown, courses: breakdown.itemizedCost, graduatingWithinOneYear: graduating,
    reason: `${prefix}: pending extra-hours demonstration.`, coordinatorDecision: 'Pending', settlementStatus: 'Unsettled', settlementOption: 'None',
    statusHistory: [{ status: 'Submitted', at: stamp, actorId: s.advisor, actorRole: 'ADVISOR', note: `${prefix}: prepared pending request.` }],
  }, `extra-pending:${s.studentId}`);
}
// Explicitly simulated FAILED history; never fabricates a successful provider charge.
const nour = student('Nour Ashraf');
const payment = c.extrahoursrequests.find(r => equalId(r.student, nour._id) && r.coordinatorDecision === 'Approved' && r.settlementStatus === 'Unsettled');
must(payment, 'Nour payment case changed');
add(ExtraHoursSettlement, { request: payment._id, student: nour._id, academicTerm: winter._id, amount: payment.totalCost,
  method: 'GATEWAY', status: 'FAILED', reference: 'EVAL27-GW-FAILED-NOUR', attempt: 1,
  failureReason: 'Evaluation fixture: simulated gateway decline. No payment was attempted or charged.',
}, 'failed-gateway', 1);
update(ExtraHoursRequest, payment, { settlementStatus: 'Failed', settlementOption: 'Immediate Payment',
  statusHistory: [...(payment.statusHistory || []), { status: 'Payment Failed', at: stamp, actorId: nour._id, actorRole: 'ADVISING_STUDENT', note: `${prefix}: simulated failed gateway attempt; safe to retry or use wallet.` }],
}, 'failed-request-status');
walletPostings.push({ studentId: nour._id, direction: 'CREDIT', amount: 10000, sourceType: 'EVALUATION_SEED',
  sourceReference: 'Sprint 2 evaluation fixture; not a real payment', sourceEventId: 'EVAL27:wallet:nour', occurredAt: stamp });
for (const [method, status] of [['NEXT_INSTALLMENT','PENDING'],['WALLET','REJECTED']]) {
  const settlement = c.extrahourssettlements.find(r => equalId(r.student, student('Salma Fouad')._id) && r.method === method && ['OUTSTANDING','SUCCEEDED'].includes(r.status));
  must(settlement && (!settlement.reversalRequest || settlement.reversalRequest.status === 'NONE'), 'Reversal fixture changed');
  update(ExtraHoursSettlement, settlement, { reversalRequest: { status, requestedBy: settlement.student, requestedAt: stamp,
    reason: `${prefix}: ${status === 'PENDING' ? 'pending decision demonstration' : 'historical rejected reversal'}.`,
    ...(status === 'REJECTED' ? { decidedBy: coordinator._id, decidedAt: stamp, decisionNote: 'Evaluation fixture: charge remains active after rejection.' } : {}),
  } }, `financial-reversal:${status}`);
}

// Offering-request fulfillment is demonstrated against the previous term; current
// schedules remain intact. No actual notification/email is sent by this script.
const existingOffering = c.courseofferings.find(o => equalId(o.academicTerm, spring._id) && equalId(o.course, course('CSEN601')._id));
add(CourseOfferingRequest, { course: existingOffering.course, academicTerm: spring._id, student: ahmed._id,
  requestedBy: ahmed.advisor, offering: existingOffering._id, status: 'Fulfilled', fulfilledAt: stamp }, 'offering-fulfilled', 4);

for (const [offeringId, delta] of seatDeltas) {
  const off = c.courseofferings.find(o => equalId(o._id, offeringId));
  const next = (off.enrolledCount || 0) + delta.course;
  must(next >= 0 && next <= off.capacity, `Offering seat count invalid: ${offeringId}`);
  const slots = off.scheduleSlots.map(slot => {
    const enrolledCount = (slot.enrolledCount || 0) + (delta.slots.get(String(slot._id)) || 0);
    must(enrolledCount >= 0 && enrolledCount <= slot.capacity, `Slot seat count invalid: ${slot._id}`);
    return { ...slot, enrolledCount };
  });
  if (delta.course || [...delta.slots.values()].some(v => v)) update(CourseOffering, off, { enrolledCount: next, scheduleSlots: slots }, 'seat-accounting');
}
for (const t of [winter,spring,summer]) {
  const schedule = [...inserts.filter(i => i.Model === StudentSchedule).map(i => i.doc), ...updates.filter(u => u.Model === StudentSchedule).map(u => ({ ...u.before, ...u.fields }))]
    .find(s => equalId(s.student, ahmed._id) && equalId(s.academicTerm, t._id));
  const records = recordsFor(ahmed), offerings = c.courseofferings.filter(o => equalId(o.academicTerm, t._id));
  const issues = await validateScheduleDetailed(schedule, { student: ahmed, term: t, termId: t._id, records, catalogue: c.courses,
    courseByCode: new Map(c.courses.map(cr => [normalizeCode(cr.code), cr])), offeringsById: new Map(offerings.map(o => [String(o._id), o])),
    offeringByCourseId: new Map(offerings.map(o => [String(o.course), o])), passed: new Set(records.filter(r => r.status === 'passed').map(r => normalizeCode(r.courseCode))),
    latestAttempts: latestAttemptsByCode(records), allowedHours: calculateAllowance(ahmed).allowedHours, approvedExtraHours: 0 });
  must(issues.length === 0, `Schedule preflight failed for ${t.name}: ${issues.map(i => i.message).join('; ')}`);
}
// Validate all newly created records before asking MongoDB to change anything.
for (const item of inserts) await new item.Model(item.doc).validate();
for (const item of updates) if (item.Model !== Student) await new item.Model({ ...item.before, ...item.fields }).validate();
const report = { database: audit.database, preparedAt: stamp, inserts: inserts.map(i => ({ model: i.Model.modelName, key: i.key, id: String(i.doc._id) })),
  updates: updates.map(u => ({ model: u.Model.modelName, key: u.key, id: String(u.before._id), fields: Object.keys(u.fields) })), walletPostings, checks };
await writeFile(new URL('evaluation-preparation-plan.json', base), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ mode: process.argv.includes('--apply') ? 'apply' : 'preview', database: audit.database,
  inserts: inserts.length, updates: updates.length, accountsCreated: 0, passwordsReset: 0, checks: checks.map(({ scenario, student, term }) => ({ scenario, student, term })) }));

if (process.argv.includes('--apply')) {
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000, socketTimeoutMS: 15000, connectTimeoutMS: 10000, autoIndex: false, autoCreate: false });
    must(mongoose.connection.name === 'projectx_m2test_koks' && mongoose.connection.name === audit.database, 'Unexpected database; no changes allowed');
    must(!await GraduationPlan.exists({ _id: id('exit-plan:64-06741') }), 'This preparation has already been applied. Do not replay evaluation actions.');
    const swapIndexes = await ScheduleSwapRequest.collection.indexes();
    const obsolete = swapIndexes.find(i => i.name === 'student_1_academicTerm_1');
    if (obsolete) {
      must(process.argv.includes('--fix-legacy-swap-index'), 'Obsolete swap index detected; inspect it and explicitly use --fix-legacy-swap-index.');
      must(obsolete.unique && obsolete.key.student === 1 && obsolete.key.academicTerm === 1 && obsolete.partialFilterExpression?.status === 'Open', 'Unexpected legacy index definition');
      must(swapIndexes.some(i => i.unique && i.key.requester === 1 && i.partialFilterExpression?.status === 'Open'), 'Current one-open-request-per-student index must exist before removing the obsolete one');
      report.removedObsoleteIndex = obsolete;
    }
    const backup = { database: audit.database, at: new Date(), originals: updates.map(u => ({ collection: u.Model.collection.name, document: u.before })),
      newRecords: inserts.map(i => ({ collection: i.Model.collection.name, id: i.doc._id })), swapIndexes };
    await writeFile(new URL('evaluation-preparation-backup.json', base), JSON.stringify(backup, null, 2));
    if (obsolete) await ScheduleSwapRequest.collection.dropIndex(obsolete.name);
    await mongoose.connection.transaction(async session => {
      for (const item of updates) {
        const result = await item.Model.updateOne({ _id: item.before._id, ...(item.before.updatedAt ? { updatedAt: item.before.updatedAt } : {}) },
          { $set: item.fields }, { session, runValidators: true });
        must(result.matchedCount === 1, `${item.key}: data changed after audit; transaction rolled back`);
      }
      const batches = new Map();
      for (const item of inserts) {
        if (!batches.has(item.Model)) batches.set(item.Model, []);
        batches.get(item.Model).push(item.doc);
      }
      for (const [Model, docs] of batches) await Model.insertMany(docs, { session, ordered: true });
      for (const posting of walletPostings) await postWalletTransaction(posting, { session });
    });
    // Recheck the saved schedules with the full live validation service.
    const validations = [];
    for (const t of [winter,spring,summer]) {
      const schedule = await StudentSchedule.findOne({ student: ahmed._id, academicTerm: t._id }).lean();
      const issues = await validateScheduleDetailed(schedule);
      validations.push({ student: ahmed.fullName, term: t.name, status: schedule.status, issues });
    }
    report.savedScheduleValidation = validations;
    must(validations.every(v => v.issues.length === 0), 'Saved schedule validation has issues; inspect the result and preserve backup');
    report.applied = true;
    await writeFile(new URL('evaluation-preparation-result.json', base), JSON.stringify(report, null, 2));
    console.log('Committed evaluation preparation; saved schedules passed application validation. No emails or gateway charges were sent.');
  } catch (error) {
    console.error(JSON.stringify({ error: error.name, code: error.code || null,
      message: error.name === 'Error' ? error.message : 'Database preparation was not confirmed. Check the connection and inspect evaluation-preparation-result.json before retrying.' }));
    process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}
