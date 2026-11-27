// FR60: Bachelor Project on an eligible advising student's draft schedule.
// Success: { success: true, data }. Failure: { success: false, error: { code, message, hint, details? } }.
//
// The Advisor/Coordinator chooses Winter or Spring (independent of the draft's term) and up to 4 additional courses
// (max 2 Core, max 2 Humanities) from the published offerings of that season's term. The additional courses are extra
// hours, so FR60 submits them through the REAL extra-hours request (ExtraHoursRequest, Reqs 83-87). The Coordinator
// approves it, the student pays or defers it (Reqs 90-95) and services/extraHoursActivation.js puts the courses in the
// usable schedule. FR60 never approves, settles or activates anything itself.
import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { findAdvisingStudent } from './advisingStudentController.js';
import { calculateExtraHoursCostAndEligibility } from './extraHoursController.js';
import { SchedulingError } from '../services/schedulingRules.js';
import { inTransaction } from '../services/advisingSlots.js';
import { bachelorEligibility, calculateAllowance, normalizeCode } from '../services/advisingAllowance.js';
import { loadAdvisingContext, termSeason } from '../services/advisingEligibility.js';
import { getExtraHoursDisplayStatus, historyEntry } from '../services/extraHoursStatus.js';
import { graduationAcademicHistory } from '../services/graduationAcademicHistory.js';
import {
  BachelorProjectError, PROJECT_SEASONS, requireProjectSeason, findProjectTerm, listAdditionalCandidates,
  resolveAdditionalCourses, countSelection, sameCourseSelection, additionalCoursesUsable, activationBlocker, courseHours,
  coursesMissingCreditHours, requestClosed, requestPendingOpen,
} from '../services/bachelorProject.js';

const fail = (res, status, code, message, hint, details) =>
  res.status(status).json({ success: false, error: { code, message, hint, ...(details ? { details } : {}) } });

const handle = (action, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof BachelorProjectError) return fail(res, error.status, error.code, error.message, error.hint, error.details);
    // Rule errors of the extra-hours calculation (probation, 3-hour / 34-hour limits) are shown as they are.
    if (error instanceof SchedulingError) return fail(res, error.status, error.code || 'EXTRA_HOURS_RULE_ERROR', error.message, error.hint);
    console.error(`Error while trying to ${action}: ${error.message}`);
    return fail(res, 500, 'SERVER_ERROR', `Something went wrong on the server and we could not ${action}.`,
      'Please try again in a moment. If it keeps happening, check that the server is connected to MongoDB.');
  }
};

const err = (status, code, message, hint, details) => new BachelorProjectError(status, code, message, hint, details);
const isId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);
const idOf = (value) => String(value?._id ?? value ?? '');

// Student + draft term + the Advisor's right to act for this student.
async function loadScope(req, { needDraft = false, editable = false } = {}) {
  const reads = ['GET', 'DELETE'].includes(req.method);
  if (!reads && (req.body === null || typeof req.body !== 'object' || Array.isArray(req.body))) {
    throw err(400, 'INVALID_BODY', 'The request body must be a JSON object.', 'Send a JSON body with the Content-Type: application/json header.');
  }
  const termId = (reads ? req.query : req.body)?.academicTermId;
  if (termId === undefined || termId === null || termId === '') {
    throw err(400, 'ACADEMIC_TERM_REQUIRED', 'Choose an academic term first.', reads ? 'Add ?academicTermId=<term id> to the request.' : 'Send academicTermId in the request body.');
  }
  if (!isId(termId)) throw err(400, 'INVALID_ACADEMIC_TERM_ID', 'The academic term id is not valid.', 'Pick a term from the term list instead of typing its id.');

  const found = await findAdvisingStudent(req.params.studentId);
  if (!found.student) throw err(found.status, found.code, found.message, found.hint);
  const { student } = found;
  // Same rule as the extra-hours request (Req 83): an Advisor acts only for their assigned students.
  if (req.auth?.role === 'ADVISOR' && idOf(student.advisor) !== String(req.auth.id)) {
    throw err(403, 'STUDENT_NOT_ASSIGNED', 'You can only plan the Bachelor Project for your assigned advising students.',
      'Open a student assigned to you, or ask the Coordinator.');
  }
  const term = await AcademicTerm.findById(termId).lean();
  if (!term) throw err(404, 'ACADEMIC_TERM_NOT_FOUND', 'The selected academic term does not exist.', 'Refresh the terms and select one from the list.');

  const schedule = await StudentSchedule.findOne({ student: student._id, academicTerm: term._id }).lean();
  if (needDraft && !schedule) {
    throw err(404, 'DRAFT_NOT_FOUND', 'This student has no draft schedule for the selected term yet.', 'Create the draft first, then add the Bachelor Project.');
  }
  if (editable && schedule && schedule.status !== 'Draft') {
    throw err(409, 'SCHEDULE_NOT_EDITABLE', `This schedule is "${schedule.status}", so the Bachelor Project can no longer be changed here.`,
      'Only schedules in Draft status can be edited. Ask for the schedule to be reopened first.');
  }
  return { student, term, schedule };
}

// The project term for each season with the offerings context of that term (one load per distinct term).
async function seasonContexts(student, draftTerm, records) {
  const terms = await AcademicTerm.find().lean();
  const result = {};
  for (const season of PROJECT_SEASONS) {
    const term = findProjectTerm(terms, season, draftTerm);
    const ctx = term ? await loadAdvisingContext({ student, term, records }) : null;
    if (ctx) ctx.remainingCodes = new Set(graduationAcademicHistory(student, ctx.catalogue, records).remaining.map((course) => normalizeCode(course.courseCode)));
    result[season] = { term, ctx };
  }
  return result;
}

const scheduledCodes = async (studentId, termId) => {
  const schedule = await StudentSchedule.findOne({ student: studentId, academicTerm: termId }).lean();
  return { schedule, codes: new Set((schedule?.courses || []).map((c) => normalizeCode(c.courseCode))) };
};

function requestView(request) {
  if (!request) return null;
  const status = getExtraHoursDisplayStatus(request);
  return {
    _id: idOf(request),
    coordinatorDecision: request.coordinatorDecision,
    settlementStatus: request.settlementStatus,
    settlementOption: request.settlementOption,
    displayStatus: status.displayStatus,
    requestedHours: request.requestedHours,
    totalHours: request.totalHours,
    standardAllowance: request.standardAllowance,
    totalCost: request.totalCost,
    graduatingWithinOneYear: Boolean(request.graduatingWithinOneYear),
    responseNote: request.responseNote || '',
    courses: (request.courses || []).map((c) => ({ courseCode: c.courseCode, courseName: c.courseName, creditHours: c.creditHours, isRepeated: c.isRepeated, subtotal: c.subtotal })),
    decidedAt: request.decidedAt ?? null,
    settledAt: request.settledAt ?? null,
    withdrawnAt: request.withdrawnAt ?? null,
  };
}

async function projectView(project, catalogue = []) {
  if (!project) return null;
  const request = project.extraHoursRequest ? await ExtraHoursRequest.findById(project.extraHoursRequest).lean() : null;
  const projectSchedule = project.academicTerm ? (await StudentSchedule.findOne({ academicTerm: project.academicTerm, student: project.student }).lean()) : null;
  const courses = project.additionalCourses || [];
  const usable = additionalCoursesUsable(request, projectSchedule, courses);
  return {
    season: project.season,
    academicTerm: { _id: idOf(project.academicTerm), name: project.academicTermName || '' },
    additionalCourses: courses.map((c) => {
      const entry = catalogue.find((item) => normalizeCode(item.code) === normalizeCode(c.courseCode));
      // Read the workbook's Total Hours when the separate creditHours field is empty. Keep existing request prices
      // unchanged; this display lookup does not recalculate an earlier request.
      const hours = entry ? courseHours(entry) : { creditHours: null, contactHours: null, officialCreditHoursMissing: true };
      return { offeringId: idOf(c.offeringId), courseCode: c.courseCode, courseName: c.courseName, category: c.category, ...hours };
    }),
    counts: countSelection(courses),
    graduatingWithinOneYear: Boolean(project.graduatingWithinOneYear),
    extraHoursRequest: requestView(request),
    additionalCoursesUsable: usable,
    // A project saved before this integration can hold courses without a request: say so instead of hiding them.
    requestMissing: courses.length > 0 && !request,
    blocker: courses.length > 0 && !request
      ? 'No extra-hours request has been submitted for these courses yet. Save the Bachelor Project to submit it.'
      : activationBlocker(request, usable),
    addedAt: project.addedAt ?? null,
    updatedAt: project.updatedAt ?? null,
  };
}

async function buildView({ student, term, schedule, records, catalogue, contexts }) {
  const eligibility = bachelorEligibility({ student, records, catalogue });
  const seasons = {};
  for (const season of PROJECT_SEASONS) {
    const { term: projectTerm, ctx } = contexts[season];
    const inSchedule = projectTerm ? (await scheduledCodes(student._id, projectTerm._id)).codes : new Set();
    seasons[season] = {
      academicTerm: projectTerm ? { _id: idOf(projectTerm), name: projectTerm.name } : null,
      candidates: ctx ? listAdditionalCandidates(ctx, inSchedule) : [],
      note: projectTerm ? null : `No ${season} academic term starting after ${term.name} exists yet, so a ${season} Bachelor Project cannot be planned.`,
    };
  }
  const project = schedule?.bachelorProject ? { ...schedule.bachelorProject, student: student._id } : null;
  return {
    academicTerm: { _id: idOf(term), name: term.name, season: termSeason(term) },
    eligibility,
    seasons,
    limits: countSelection([]).limits,
    probation: calculateAllowance(student).probation,
    hasDraft: Boolean(schedule),
    draftStatus: schedule?.status ?? null,
    editable: Boolean(schedule) && schedule.status === 'Draft',
    project: await projectView(project, catalogue),
  };
}

async function loadAll(student, term) {
  const base = await loadAdvisingContext({ student, term });
  const contexts = await seasonContexts(student, term, base.records);
  return { records: base.records, catalogue: base.catalogue, contexts };
}

// GET /api/advising-schedules/:studentId/bachelor-project?academicTermId=
export const getBachelorProject = handle('load the Bachelor Project', async (req, res) => {
  const { student, term, schedule } = await loadScope(req);
  const data = await loadAll(student, term);
  res.json({ success: true, data: await buildView({ student, term, schedule, ...data }) });
});

// PUT /api/advising-schedules/:studentId/bachelor-project
// body { academicTermId, season, additionalOfferingIds: [], graduatingWithinOneYear }
// Everything a save decides BEFORE any write: eligibility, project term, the FR60 course rules (classification, limits,
// offerings, prerequisites, major, duplicates) and how the selection relates to the linked request. Never writes.
async function prepareSelection(req, { forSave }) {
  const { student, term, schedule } = await loadScope(req, forSave ? { needDraft: true, editable: true } : {});
  const season = requireProjectSeason(req.body.season);
  if (req.body.graduatingWithinOneYear !== undefined && typeof req.body.graduatingWithinOneYear !== 'boolean') {
    throw err(400, 'INVALID_GRADUATING_FLAG', 'graduatingWithinOneYear must be true or false.', 'Tick or untick "Graduating within one year".');
  }
  const graduatingWithinOneYear = req.body.graduatingWithinOneYear === true;
  const data = await loadAll(student, term);

  const eligibility = bachelorEligibility({ student, records: data.records, catalogue: data.catalogue });
  if (!eligibility.eligible) {
    throw err(422, 'BACHELOR_NOT_ELIGIBLE', `${student.fullName} is not eligible for the Bachelor Project. ${eligibility.reason}`,
      'Only students who meet the bachelor-project eligibility shown in the advising summary can have the project added.');
  }
  const { term: projectTerm, ctx } = data.contexts[season];
  if (!projectTerm) {
    throw err(422, 'PROJECT_TERM_NOT_FOUND', `No ${season} academic term starting after ${term.name} exists, so the ${season} Bachelor Project cannot be planned.`,
      `Ask the Administrator to create the ${season} term (FR-16), or choose the other season.`);
  }
  const { codes: projectCodes } = await scheduledCodes(student._id, projectTerm._id);
  const previous = schedule?.bachelorProject || null;
  const linked = previous?.extraHoursRequest ? await ExtraHoursRequest.findById(previous.extraHoursRequest).lean() : null;
  // Courses already locked to this project's request count as "in the schedule" only for other courses.
  const lockedToLinked = new Set();
  if (linked) {
    const projectSchedule = await StudentSchedule.findOne({ student: student._id, academicTerm: projectTerm._id }).lean();
    for (const c of projectSchedule?.courses || []) if (idOf(c.extraHoursRequest) === idOf(linked)) lockedToLinked.add(normalizeCode(c.courseCode));
  }
  const takenCodes = new Set([...projectCodes].filter((code) => !lockedToLinked.has(code)));
  const additionalCourses = resolveAdditionalCourses(req.body.additionalOfferingIds, ctx, takenCodes);

  const sameTerm = linked && idOf(linked.academicTerm) === idOf(projectTerm);
  const unchanged = linked && sameTerm && sameCourseSelection(linked.courses, additionalCourses)
    && Boolean(linked.graduatingWithinOneYear) === graduatingWithinOneYear;

  // How the selection relates to the real request lifecycle.
  let plan;
  if (!additionalCourses.length) {
    if (linked && !requestClosed(linked)) {
      throw err(409, 'EXTRA_HOURS_REQUEST_OPEN', `The additional courses are part of a ${getExtraHoursDisplayStatus(linked).displayStatus.toLowerCase()} extra-hours request, so they cannot be removed here.`,
        requestPendingOpen(linked) ? 'Withdraw the pending request first (Advising students → Extra-hours requests → Withdraw request, FR96), then remove the courses.' : 'Approved extra hours can only be undone through the refund or deferred-charge cancellation flow (FR102).');
    }
    plan = { action: 'none' };
  } else if (!linked || requestClosed(linked)) {
    plan = { action: 'create' };
  } else if (unchanged) {
    plan = { action: 'keep' };
  } else if (requestPendingOpen(linked)) {
    plan = { action: 'update' };
  } else {
    throw err(409, 'EXTRA_HOURS_ALREADY_APPROVED', 'The extra-hours request for these courses is already approved, so the selection can no longer be changed.',
      'Approved extra hours can only be changed after the refund/cancellation step (Req 102).');
  }
  return { student, term, schedule, season, graduatingWithinOneYear, data, projectTerm, previous, linked, additionalCourses, plan };
}

const missingCreditHoursError = (missing) => err(422, 'OFFICIAL_CREDIT_HOURS_MISSING',
  `${missing.map((c) => c.courseCode).join(', ')} ${missing.length === 1 ? 'has' : 'have'} neither credit hours nor curriculum Total Hours in the catalogue, so no extra-hours request can be submitted for ${missing.length === 1 ? 'it' : 'them'}.`,
  'Ask the Coordinator to import the verified curriculum Total Hours or set the course credit hours, then try again.',
  { courses: missing.map((c) => ({ courseCode: c.courseCode, contactHours: c.contactHours ?? null })) });

// POST /api/advising-schedules/:studentId/bachelor-project/check
// Same body as PUT. Runs every FR60 rule on the selection WITHOUT saving anything and without creating, updating or
// pricing a request when both the credit-hours field and workbook Total Hours are missing.
export const checkBachelorProject = handle('check the Bachelor Project selection', async (req, res) => {
  const prepared = await prepareSelection(req, { forSave: false });
  const { additionalCourses, plan, student, graduatingWithinOneYear, data, projectTerm } = prepared;
  const missing = coursesMissingCreditHours(additionalCourses);
  const needsRequest = plan.action === 'create' || plan.action === 'update';
  let financial;
  if (!additionalCourses.length) {
    financial = { validated: true, status: 'NOT_REQUIRED', message: 'No additional courses, so no extra-hours request is needed.' };
  } else if (missing.length) {
    financial = { validated: false, status: 'OFFICIAL_CREDIT_HOURS_MISSING', missingCreditHours: missing.map((c) => ({ courseCode: c.courseCode, contactHours: c.contactHours ?? null })),
      message: needsRequest
        ? 'Not financially validated: these courses need credit hours or curriculum Total Hours before an extra-hours request can be submitted.'
        : 'Not financially validated: the selection matches the existing request, which is kept exactly as recorded.' };
  } else {
    try {
      const breakdown = calculateExtraHoursCostAndEligibility(student, additionalCourses.map((c) => ({ courseCode: c.courseCode, courseName: c.courseName, creditHours: c.creditHours })), graduatingWithinOneYear, data.records);
      financial = { validated: true, status: 'VALID', requestedHours: breakdown.requestedHours, totalHours: breakdown.totalHours, totalCost: breakdown.totalCost, message: 'The extra-hours rules accept this selection.' };
    } catch (error) {
      if (!(error instanceof SchedulingError)) throw error;
      financial = { validated: false, status: 'EXTRA_HOURS_RULE_ERROR', message: error.message, hint: error.hint };
    }
  }
  res.json({
    success: true,
    data: {
      academicTerm: { _id: idOf(projectTerm), name: projectTerm.name },
      courses: additionalCourses.map((c) => ({ offeringId: c.offeringId, courseCode: c.courseCode, category: c.category, creditHours: c.creditHours, contactHours: c.contactHours ?? null })),
      counts: countSelection(additionalCourses),
      courseRulesValid: true,
      financial,
      canSubmit: !needsRequest || financial.validated,
      saveWould: plan.action,
      saved: false,
    },
  });
});

export const putBachelorProject = handle('save the Bachelor Project', async (req, res) => {
  const { student, term, schedule, season, graduatingWithinOneYear, data, projectTerm, previous, linked, additionalCourses, plan } = await prepareSelection(req, { forSave: true });

  // Extra hours are calculated by the real extra-hours rules (probation, 3-hour and 34-hour limits, pricing).
  let breakdown = null;
  if (plan.action === 'create' || plan.action === 'update') {
    // Extra hours use the course's credit hours, or the workbook's Total Hours when that field is empty.
    // If both are absent, an existing request is kept exactly as it is.
    const missing = coursesMissingCreditHours(additionalCourses);
    if (missing.length) throw missingCreditHoursError(missing);
    const requested = additionalCourses.map((c) => ({ courseCode: c.courseCode, courseName: c.courseName, creditHours: c.creditHours }));
    breakdown = calculateExtraHoursCostAndEligibility(student, requested, graduatingWithinOneYear, data.records);
    if (plan.action === 'create') {
      // Same rule as Req 83: one pending extra-hours request per student and term.
      const otherPending = await ExtraHoursRequest.findOne({ student: student._id, academicTerm: projectTerm._id, coordinatorDecision: 'Pending', withdrawnAt: null }).lean();
      if (otherPending) {
        throw err(409, 'DUPLICATE_PENDING_REQUEST', `A pending extra-hours request already exists for this student in ${projectTerm.name}.`,
          'Wait for the Coordinator to decide the existing request, then save the Bachelor Project again.');
      }
    }
  }

  const actor = { actorId: req.auth?.id, actorRole: req.auth?.role };
  const requestFields = breakdown && {
    academicTerm: projectTerm._id,
    courses: breakdown.itemizedCost,
    requestedHours: breakdown.requestedHours,
    standardAllowance: breakdown.standardAllowance,
    totalHours: breakdown.totalHours,
    graduatingWithinOneYear,
    eligibilityChecks: breakdown.eligibilityChecks,
    itemizedCost: breakdown.itemizedCost,
    totalCost: breakdown.totalCost,
    reason: `FR60 Bachelor Project (${season}, ${projectTerm.name}): additional courses ${additionalCourses.map((c) => c.courseCode).join(', ')}.`,
  };

  const now = new Date();
  const saved = await inTransaction(async (session) => {
    let requestId = plan.action === 'none' ? null : linked?._id ?? null;
    if (plan.action === 'create') {
      const [created] = await ExtraHoursRequest.create([{
        student: student._id, advisor: req.auth.id, ...requestFields,
        coordinatorDecision: 'Pending', settlementOption: 'None', settlementStatus: 'Unsettled',
        statusHistory: [historyEntry('Submitted', { ...actor, note: 'Submitted from the FR60 Bachelor Project.' })],
      }], { session });
      requestId = created._id;
      await Student.updateOne({ _id: student._id }, { $set: { pendingRequestType: 'Extra Hours' } }, { session });
    } else if (plan.action === 'update') {
      // Only while the Coordinator has not decided: the filter refuses if it was decided a moment ago.
      const updated = await ExtraHoursRequest.findOneAndUpdate(
        { _id: linked._id, coordinatorDecision: 'Pending', withdrawnAt: null, decidedAt: null },
        { $set: requestFields, $push: { statusHistory: historyEntry('Updated', { ...actor, note: 'FR60 Bachelor Project selection changed.' }) } },
        { new: true, session, runValidators: true },
      ).lean();
      if (!updated) {
        throw err(409, 'EXTRA_HOURS_REQUEST_CHANGED', 'The Coordinator decided the extra-hours request while it was being updated.', 'Reload the Bachelor Project and try again.');
      }
    }
    const project = {
      season,
      academicTerm: projectTerm._id,
      academicTermName: projectTerm.name,
      additionalCourses,
      graduatingWithinOneYear,
      extraHoursRequest: requestId,
      addedBy: previous?.addedBy ?? req.auth?.id,
      addedByRole: previous?.addedByRole ?? req.auth?.role,
      addedAt: previous?.addedAt ?? now,
      updatedBy: req.auth?.id,
      updatedAt: now,
    };
    const stored = await StudentSchedule.findOneAndUpdate(
      { _id: schedule._id, status: 'Draft' },
      { $set: { bachelorProject: project } },
      { new: true, session, runValidators: true },
    ).lean();
    if (!stored) throw err(409, 'DRAFT_CHANGED', 'The draft changed while the Bachelor Project was being saved.', 'Reload the draft and try again.');
    return stored;
  });

  const view = await buildView({ student, term, schedule: saved, ...data });
  res.status(previous ? 200 : 201).json({ success: true, data: { ...view, extraHoursAction: plan.action } });
});

// DELETE /api/advising-schedules/:studentId/bachelor-project?academicTermId=
export const removeBachelorProject = handle('remove the Bachelor Project', async (req, res) => {
  const { student, term, schedule } = await loadScope(req, { needDraft: true, editable: true });
  const project = schedule.bachelorProject;
  if (!project) throw err(404, 'BACHELOR_PROJECT_NOT_FOUND', 'This draft has no Bachelor Project.', 'Refresh the page to see the current draft.');
  const linked = project.extraHoursRequest ? await ExtraHoursRequest.findById(project.extraHoursRequest).lean() : null;
  if (linked && !requestClosed(linked)) {
    throw err(409, 'EXTRA_HOURS_REQUEST_OPEN', 'The Bachelor Project has an open extra-hours request, so it cannot be removed here.',
      requestPendingOpen(linked) ? 'Withdraw the pending request first (Advising students → Extra-hours requests → Withdraw request, FR96), then remove the courses.' : 'Approved extra hours can only be undone through the refund or deferred-charge cancellation flow (FR102).');
  }
  const stored = await StudentSchedule.findOneAndUpdate({ _id: schedule._id, status: 'Draft' }, { $set: { bachelorProject: null } }, { new: true }).lean();
  if (!stored) throw err(409, 'DRAFT_CHANGED', 'The draft changed while the Bachelor Project was being removed.', 'Reload the draft and try again.');
  const data = await loadAll(student, term);
  res.json({ success: true, data: await buildView({ student, term, schedule: stored, ...data }) });
});
