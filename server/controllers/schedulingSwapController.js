import mongoose from 'mongoose';
import ScheduleSwapRequest, { SWAP_STATUS } from '../models/ScheduleSwapRequest.js';
import AcademicTerm from '../models/AcademicTerm.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import CourseOffering from '../models/CourseOffering.js';
import { sameSubjects, selectCourseSlots } from '../services/schedulingRules.js';

function templateCoursesFromLoaded(template, selections, offeringsById) {
  const courses = [];
  for (const entry of selections) {
    const offering = offeringsById.get(String(entry.courseOffering));
    if (!offering) continue;
    courses.push(selectCourseSlots(offering, entry.slotIds, template.major, template.semester, template.groupNumber));
  }
  return courses;
}

// POST /api/scheduling/my/swap-requests
export async function submitSwapRequest(req, res, next) {
  try {
    const studentId = req.user?.id;
    const { termId, desiredGroupNumbers } = req.body || {};

    if (!termId || !mongoose.isObjectIdOrHexString(String(termId).trim())) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_TERM_ID',
          message: 'A valid academic term ID is required to submit a swap request.',
          hint: 'Select an academic term before submitting.',
        },
      });
    }

    const term = await AcademicTerm.findById(termId.trim());
    if (!term) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'TERM_NOT_FOUND',
          message: 'The selected academic term was not found.',
          hint: 'Refresh the academic term list and select an existing term.',
        },
      });
    }

    // 1. Check deadline: must submit before swapDeadline
    const now = new Date();
    const deadline = new Date(term.swapDeadline);
    if (now > deadline) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'SWAP_DEADLINE_PASSED',
          message: 'The whole-schedule swap deadline for this term has already passed.',
          hint: `The deadline was ${deadline.toLocaleString()}. Swap requests can no longer be submitted for this term.`,
        },
      });
    }

    // 2. Validate Student: must be a Normal student
    const student = await Student.findById(studentId);
    if (!student || student.type !== 'Normal') {
      return res.status(403).json({
        success: false,
        error: {
          code: 'NORMAL_STUDENTS_ONLY',
          message: 'Whole-schedule swap requests are available only to Normal Students.',
          hint: 'If you are an Advising student, please use the advising change request workflow.',
        },
      });
    }

    // 3. Auto-populate current group number and schedule from processed record
    const scheduleRecord = await StudentSchedule.findOne({
      student: student._id,
      academicTerm: term._id,
    });

    if (!scheduleRecord || scheduleRecord.status !== 'Processed' || !scheduleRecord.complete) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'SCHEDULE_NOT_PROCESSED',
          message: 'You can only submit a swap request once your current schedule has been processed.',
          hint: 'Wait for your schedule status to become "Processed" before requesting a schedule swap.',
        },
      });
    }

    const currentGroupNumber = scheduleRecord.groupNumber;
    if (!currentGroupNumber) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'MISSING_CURRENT_GROUP',
          message: 'Your current processed schedule does not have an assigned group number.',
          hint: 'Contact your academic coordinator to verify your group assignment.',
        },
      });
    }

    // 4. Check for existing active swap request (Only one active swap request allowed)
    const existingActiveRequest = await ScheduleSwapRequest.findOne({
      student: student._id,
      academicTerm: term._id,
      status: SWAP_STATUS.OPEN,
    });

    if (existingActiveRequest) {
      return res.status(409).json({
        success: false,
        error: {
          code: 'ACTIVE_SWAP_REQUEST_EXISTS',
          message: 'You already have an active swap request for this academic term.',
          hint: 'You may have only one active swap request at a time. Withdraw your open request if you wish to change your desired groups.',
        },
      });
    }

    // 5. Validate desired group numbers
    if (!Array.isArray(desiredGroupNumbers) || desiredGroupNumbers.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'NO_DESIRED_GROUPS',
          message: 'Please select at least one desired group number for the swap request.',
          hint: 'Check one or more eligible destination groups from the list before submitting.',
        },
      });
    }

    const cleanDesired = [
      ...new Set(
        desiredGroupNumbers
          .map((g) => String(g).trim())
          .filter((g) => g.length > 0)
      ),
    ];

    if (cleanDesired.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_DESIRED_GROUPS',
          message: 'The selected group numbers are invalid.',
          hint: 'Ensure you select valid group numbers.',
        },
      });
    }

    // Student cannot select their current group
    if (cleanDesired.includes(currentGroupNumber)) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'CANNOT_SELECT_CURRENT_GROUP',
          message: `Group ${currentGroupNumber} is already your current group.`,
          hint: 'Select destination groups different from your current group.',
        },
      });
    }

    // 6. Verify each desired group is an eligible destination group (exact same subjects)
    const candidateTemplates = await ScheduleTemplate.find({
      academicTerm: term._id,
      published: true,
      _id: { $ne: scheduleRecord.template },
      groupNumber: { $in: cleanDesired },
    });

    const candidateTemplateIds = candidateTemplates.map((t) => t._id);
    const selections = candidateTemplateIds.length
      ? await ScheduleTemplateOffering.find({ template: { $in: candidateTemplateIds } })
      : [];

    const selectionsByTemplate = new Map();
    for (const s of selections) {
      const key = String(s.template);
      if (!selectionsByTemplate.has(key)) selectionsByTemplate.set(key, []);
      selectionsByTemplate.get(key).push(s);
    }

    const offeringIds = [
      ...new Set(
        selections
          .map((s) => String(s.courseOffering))
          .filter((v) => mongoose.isObjectIdOrHexString(v))
      ),
    ];
    const offerings = offeringIds.length
      ? await CourseOffering.find({ _id: { $in: offeringIds } }).populate('course')
      : [];
    const offeringsById = new Map(offerings.map((o) => [String(o._id), o]));

    const validDesiredTemplates = [];
    const verifiedGroupNumbers = new Set();

    for (const template of candidateTemplates) {
      try {
        const courses = templateCoursesFromLoaded(
          template,
          selectionsByTemplate.get(String(template._id)) || [],
          offeringsById
        );
        if (sameSubjects(scheduleRecord.courses, courses)) {
          validDesiredTemplates.push(template);
          verifiedGroupNumbers.add(template.groupNumber);
        }
      } catch {
        // Skip template if courses cannot be loaded
      }
    }

    // Check if all requested groups were verified
    const unverified = cleanDesired.filter((g) => !verifiedGroupNumbers.has(g));
    if (unverified.length > 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INELIGIBLE_GROUPS_SELECTED',
          message: `The following group(s) are not eligible swap destinations: ${unverified.join(', ')}.`,
          hint: 'Only published groups offering the exact same registered course codes as your current schedule can be selected.',
        },
      });
    }

    // 7. Persist the Swap Request
    const swapRequest = new ScheduleSwapRequest({
      student: student._id,
      academicTerm: term._id,
      currentGroupNumber,
      currentTemplate: scheduleRecord.template,
      currentSchedule: scheduleRecord._id,
      desiredGroupNumbers: cleanDesired,
      desiredTemplates: validDesiredTemplates.map((t) => t._id),
      status: SWAP_STATUS.OPEN,
      expiresAt: deadline,
    });

    await swapRequest.save();

    // 8. Update workflow status on Student
    await Student.findByIdAndUpdate(student._id, {
      workflowStatus: 'Swap Request Open',
    });

    return res.status(201).json({
      success: true,
      message: 'Whole-schedule swap request submitted successfully.',
      data: {
        id: swapRequest._id,
        currentGroupNumber: swapRequest.currentGroupNumber,
        desiredGroupNumbers: swapRequest.desiredGroupNumbers,
        status: swapRequest.status,
        expiresAt: swapRequest.expiresAt,
        createdAt: swapRequest.createdAt,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        error: {
          code: 'ACTIVE_SWAP_REQUEST_EXISTS',
          message: 'An active swap request already exists for this term.',
          hint: 'You may have only one active swap request at a time.',
        },
      });
    }
    return next(error);
  }
}

// GET /api/scheduling/my/swap-requests?termId=...
export async function getMySwapRequests(req, res, next) {
  try {
    const studentId = req.user?.id;
    const { termId } = req.query || {};

    if (!termId || !mongoose.isObjectIdOrHexString(String(termId).trim())) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_TERM_ID',
          message: 'A valid academic term ID is required.',
          hint: 'Select an academic term to view swap requests.',
        },
      });
    }

    const term = await AcademicTerm.findById(termId.trim());
    if (!term) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'TERM_NOT_FOUND',
          message: 'The selected academic term was not found.',
          hint: 'Select an existing academic term.',
        },
      });
    }

    const requests = await ScheduleSwapRequest.find({
      student: studentId,
      academicTerm: term._id,
    }).sort({ createdAt: -1 });

    // Check if any open requests have expired
    const now = new Date();
    for (const r of requests) {
      if (r.status === SWAP_STATUS.OPEN && now > new Date(r.expiresAt)) {
        r.status = SWAP_STATUS.EXPIRED;
        await r.save();
      }
    }

    const activeRequest = requests.find((r) => r.status === SWAP_STATUS.OPEN) || null;

    return res.json({
      success: true,
      data: {
        requests,
        activeRequest,
        swapDeadline: term.swapDeadline,
        isDeadlinePassed: now > new Date(term.swapDeadline),
      },
    });
  } catch (error) {
    return next(error);
  }
}

