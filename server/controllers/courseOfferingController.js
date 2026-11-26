import mongoose from 'mongoose';
import CourseOffering from '../models/CourseOffering.js';
import Course from '../models/Course.js';
import AcademicTerm from '../models/AcademicTerm.js';
import User from '../models/User.js';
import { GERMAN_COURSE_FILTER } from '../services/germanCourses.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import {
  SEASONS,
  normalizeSeason,
  findTermsBySeasonAndYear,
  findAmbiguousYearTerms,
  checkPreviousTerm,
  buildDuplicatePlan,
  findDuplicationConflicts,
  findSlotsWithoutInstructor,
} from '../services/offeringDuplication.js';

const canQueryModel = (model) => {
  return mongoose.connection?.readyState === 1 || Boolean(model?.findOne?.mock || model?.find?.mock);
};

// Drafts only: an administrator supplies capacity; rooms and times are never invented.
export const prepareGermanOfferings = async (req, res) => {
  const { termId, capacity } = req.body || {};
  const fail = (status, message, hint) => res.status(status).json({ success: false, message, hint });
  if (!mongoose.isValidObjectId(termId)) return fail(400, 'Choose an academic term.', 'Select the target term and retry.');
  if (!Number.isSafeInteger(capacity) || capacity < 1) return fail(400, 'Enter a positive whole-number capacity.', 'Use the verified capacity planned for each new German offering.');
  try {
    if (!await AcademicTerm.findById(termId).select('_id')) return fail(404, 'Academic term not found.', 'Refresh the terms and select an existing term.');
    const courses = await Course.find(GERMAN_COURSE_FILTER).select('_id').lean();
    if (!courses.length) return fail(409, 'No German courses are in the catalogue.', 'Add the German courses to the course catalogue first.');
    const preparedAt = new Date();
    const result = await CourseOffering.bulkWrite(courses.map(course => ({ updateOne: {
      filter: { academicTerm: termId, course: course._id },
      update: { $setOnInsert: { academicTerm: termId, course: course._id, status: 'Draft', capacity,
        enrolledCount: 0, scheduleSlots: [], eligibleMajors: ['CS', 'DMET'], eligibleSemesters: [], createdAt: preparedAt, updatedAt: preparedAt,
        notes: 'German is available every term. Verify capacity and add actual teaching slots before publishing.' } }, upsert: true, timestamps: false,
    } })));
    res.status(201).json({ success: true, data: { createdCount: result.upsertedCount || 0, existingCount: result.matchedCount || 0 },
      message: `${result.upsertedCount || 0} German-course drafts prepared. Existing offerings were preserved.` });
  } catch {
    return fail(500, 'Could not prepare all German-course drafts.', 'Existing offerings are preserved. Retry to create any missing drafts, then review and publish them.');
  }
};
const validInstructorNames = names => Array.isArray(names) && names.every(name => typeof name === 'string' && name.trim());
const normalizeInstructorNames = names => [...new Set(names.map(name => name.trim()))];
const invalidInstructorNames = res => res.status(400).json({ success: false,
  message: 'Instructor names must be a list of nonempty names.',
  hint: 'Enter comma-separated instructor names in Offering Details, or clear the field to remove them.' });

/**
 * Validates whether unpublishing or cancelling an offering would invalidate
 * active student enrollments, active/processed student schedules, or published templates.
 */
export const checkUnpublishInvalidation = async (offering) => {
  // 1. Enrollment check
  const hasEnrolled =
    (offering.enrolledCount > 0) ||
    (Array.isArray(offering.scheduleSlots) && offering.scheduleSlots.some((s) => s.enrolledCount > 0));
  if (hasEnrolled) {
    return {
      blocked: true,
      reason: 'Students are actively assigned or enrolled in this offering.',
      hint: 'Reassign or withdraw students before unpublishing or cancelling this offering.',
    };
  }

  // 2. Active or processed StudentSchedule check
  if (canQueryModel(StudentSchedule)) {
    const scheduleQuery = StudentSchedule.findOne({
      'courses.offeringId': offering._id,
      status: { $in: ['Ready for Student Review', 'Processed'] },
    });
    const activeSchedule = scheduleQuery?.select ? await scheduleQuery.select('_id status student') : await scheduleQuery;
    if (activeSchedule) {
      return {
        blocked: true,
        reason: `Offering is included in an active student schedule (${activeSchedule.status}).`,
        hint: 'Student schedules must be withdrawn or updated before unpublishing this course offering.',
      };
    }
  }

  // 3. Published ScheduleTemplate check
  if (canQueryModel(ScheduleTemplateOffering) && canQueryModel(ScheduleTemplate)) {
    const templateLinksQuery = ScheduleTemplateOffering.find({ courseOffering: offering._id });
    const templateLinks = templateLinksQuery?.select ? await templateLinksQuery.select('template') : await templateLinksQuery;
    if (Array.isArray(templateLinks) && templateLinks.length > 0) {
      const templateIds = templateLinks.map((tl) => tl.template).filter(Boolean);
      if (templateIds.length > 0) {
        const pubQuery = ScheduleTemplate.findOne({ _id: { $in: templateIds }, published: true });
        const pubTemplate = pubQuery?.select ? await pubQuery.select('name') : await pubQuery;
        if (pubTemplate) {
          return {
            blocked: true,
            reason: `Offering is part of the published schedule template "${pubTemplate.name || 'Published Template'}".`,
            hint: 'Unpublish or update the schedule template before unpublishing this course offering.',
          };
        }
      }
    }
  }

  return { blocked: false };
};

/**
 * FR-26: View & Filter Course Offerings
 * GET /api/offerings
 */
export const getOfferings = async (req, res) => {
  try {
    const { termId, status, department, search } = req.query;
    const filter = {};

    if (termId) {
      filter.academicTerm = termId;
    }

    if (status && status !== 'All') {
      filter.status = status;
    }

    const offerings = await CourseOffering.find(filter)
      .populate('course')
      .populate('academicTerm')
      .populate('coordinator', 'fullName email role')
      .populate('instructors', 'fullName email role')
      .sort({ createdAt: -1 });

    let result = offerings;

    // Filter in-memory for populated course fields (department/major, course code/name search)
    if (department && department !== 'All') {
      result = result.filter(
        (o) => o.course && o.course.major && o.course.major.toLowerCase() === department.toLowerCase()
      );
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      result = result.filter((o) => {
        const code = o.course?.code?.toLowerCase() || '';
        const name = o.course?.name?.toLowerCase() || '';
        const coord = o.coordinator?.fullName?.toLowerCase() || '';
        return code.includes(q) || name.includes(q) || coord.includes(q);
      });
    }

    res.json({
      success: true,
      data: result,
      count: result.length,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve course offerings.',
      error: error.message,
    });
  }
};

/**
 * GET /api/offerings/:id
 * Retrieve a single course offering by ID
 */
export const getOfferingById = async (req, res) => {
  try {
    const offering = await CourseOffering.findById(req.params.id)
      .populate('course')
      .populate('academicTerm')
      .populate('coordinator', 'fullName email role')
      .populate('instructors', 'fullName email role');

    if (!offering) {
      return res.status(404).json({
        success: false,
        message: 'Course offering not found.',
      });
    }

    res.json({
      success: true,
      data: offering,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve course offering.',
      error: error.message,
    });
  }
};

/**
 * FR-22 / FR-23: Create Course Offering & Assign Staff
 * POST /api/offerings
 */
export const createOffering = async (req, res) => {
  try {
    const { courseId, academicTermId, capacity, status, coordinatorId, instructors, instructorNames = [], teachingAssistants, scheduleSlots, notes, eligibleMajors, eligibleSemesters } = req.body;
    if (!validInstructorNames(instructorNames)) return invalidInstructorNames(res);

    if (!courseId || !academicTermId) {
      return res.status(400).json({
        success: false,
        message: 'courseId and academicTermId are required.',
      });
    }

    // Verify course and term exist
    const [courseExists, termExists] = await Promise.all([
      Course.findById(courseId),
      AcademicTerm.findById(academicTermId),
    ]);

    if (!courseExists) {
      return res.status(404).json({ success: false, message: 'Referenced Course not found.' });
    }
    if (!termExists) {
      return res.status(404).json({ success: false, message: 'Referenced AcademicTerm not found.' });
    }

    // Check for duplicate offering
    const existing = await CourseOffering.findOne({ course: courseId, academicTerm: academicTermId });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'An offering for this course in the selected academic term already exists.',
      });
    }

    const offering = await CourseOffering.create({
      course: courseId,
      academicTerm: academicTermId,
      capacity: capacity || 60,
      status: status || 'Open',
      coordinator: coordinatorId || null,
      instructors: instructors || [],
      instructorNames: normalizeInstructorNames(instructorNames),
      teachingAssistants: teachingAssistants || [],
      scheduleSlots: scheduleSlots || [],
      notes: notes || '',
      eligibleMajors: eligibleMajors || [],
      eligibleSemesters: eligibleSemesters || [],
    });

    const populated = await CourseOffering.findById(offering._id)
      .populate('course')
      .populate('academicTerm')
      .populate('coordinator', 'fullName email role')
      .populate('instructors', 'fullName email role');

    res.status(201).json({
      success: true,
      message: 'Course offering created successfully.',
      data: populated,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: 'Failed to create course offering.',
      error: error.message,
    });
  }
};

/**
 * FR-25: Define & Update Schedule Slots and Capacities
 * PUT /api/offerings/:id/slots
 */
export const updateOfferingSlots = async (req, res) => {
  try {
    const { id } = req.params;
    const { scheduleSlots, capacity } = req.body;

    const offering = await CourseOffering.findById(id);
    if (!offering) {
      return res.status(404).json({
        success: false,
        message: 'Course offering not found.',
      });
    }

    if (scheduleSlots !== undefined) {
      if (!Array.isArray(scheduleSlots)) return res.status(400).json({ success: false, message: 'Slots must be an array.' });
      // Selected slots are copied into processed schedules. Protect their identity and
      // timing, and never accept client-supplied seat counts.
      const fields = ['type', 'group', 'meetingNumber', 'optionNumber', 'day', 'period', 'startTime', 'endTime', 'location'];
      const bookingFields = ['group', 'day', 'period', 'location', 'instructor'];
      const previousSlots = new Map(offering.scheduleSlots.map(slot => [String(slot._id), slot]));
      const submittedIds = new Set();
      const changedBookings = [];
      for (const slot of scheduleSlots) {
        if (slot._id && submittedIds.has(String(slot._id))) {
          return res.status(400).json({ success: false, message: 'A time option can be submitted only once.',
            hint: 'Refresh the offering, then add any new options as separate slots.' });
        }
        if (slot._id) submittedIds.add(String(slot._id));
        const old = previousSlots.get(String(slot._id));
        if (old?.enrolledCount > 0 && fields.some(field => String(slot[field] ?? '') !== String(old[field] ?? ''))) {
          return res.status(409).json({ success: false, message: 'An assigned slot cannot be changed. Move its students to another group first.' });
        }
        if (!old || bookingFields.some(field => String(slot[field] ?? '') !== String(old[field] ?? ''))) changedBookings.push(slot);
        slot.enrolledCount = old?.enrolledCount || 0;
        if (old && slot.capacity === undefined) slot.capacity = old.capacity;
      }
      // Validate slot fields
      for (const slot of scheduleSlots) {
        if (!slot.type || !slot.day || !slot.period || !slot.location) {
          return res.status(400).json({
            success: false,
            message: 'Each schedule slot requires type, day, period (1-5), and location.',
          });
        }
        
        // Constraint: Must not reduce capacity below assigned-student count
        if (slot.capacity !== undefined && slot.enrolledCount !== undefined && slot.capacity < slot.enrolledCount) {
           return res.status(400).json({
             success: false,
             message: `Cannot reduce capacity (${slot.capacity}) below assigned-student count (${slot.enrolledCount}) for ${slot.type} ${slot.group}.`,
             hint: 'Increase slot capacity or reassign enrolled students before lowering capacity.'
           });
        }
      }

      // Validate that assigned slot instructor belongs to offering's designated teaching staff
      const hasConfiguredStaff =
        (offering.instructors && offering.instructors.length > 0) ||
        (offering.instructorNames && offering.instructorNames.length > 0) ||
        (offering.teachingAssistants && offering.teachingAssistants.length > 0) ||
        Boolean(offering.coordinator);

      if (hasConfiguredStaff) {
        const assignedUsers = offering.instructors?.length > 0
          ? await User.find({ _id: { $in: offering.instructors } }).select('fullName email')
          : [];
        const coordUser = offering.coordinator
          ? await User.findById(offering.coordinator).select('fullName email')
          : null;

        const validStaffNames = new Set(
          [
            ...assignedUsers.flatMap((u) => [u.fullName, u.email]),
            ...(offering.instructorNames || []),
            ...(offering.teachingAssistants || []),
            coordUser?.fullName,
            coordUser?.email,
          ]
            .filter(Boolean)
            .map((name) => String(name).trim().toLowerCase())
        );

        for (const slot of scheduleSlots) {
          if (slot.instructor && slot.instructor.trim()) {
            const trimmedName = slot.instructor.trim().toLowerCase();
            const old = offering.scheduleSlots.find((s) => String(s._id) === String(slot._id));
            const oldName = old?.instructor?.trim().toLowerCase();

            if (!validStaffNames.has(trimmedName) && trimmedName !== oldName) {
              return res.status(400).json({
                success: false,
                message: `Instructor or TA "${slot.instructor}" is not assigned to this course offering.`,
                hint: 'Please assign this instructor or teaching assistant under Course Offering Details before assigning them to a schedule slot.',
              });
            }
          }
        }
      }

      // Constraint: Total added slots cannot be greater than the course workload
      if (offering.course) {
        const courseDoc = await Course.findById(offering.course).select('code name contactHours');
        if (courseDoc?.contactHours) {
          const ch = courseDoc.contactHours;
          const l = Number(ch.lecture) || 0;
          const t = Number(ch.tutorial) || 0;
          const b = Number(ch.lab) || 0;
          const tot = Number(ch.total) || (l + t + b);
          const hasBreakdown = l > 0 || t > 0 || b > 0;
          const totalMeetings = hasBreakdown
            ? (Math.ceil(l / 2) + Math.ceil(t / 2) + Math.ceil(b / 2))
            : Math.ceil(tot / 2);

          if (totalMeetings > 0) {
            const distinctGroups = new Set(
              scheduleSlots.map((s) => String(s.group || '').trim()).filter((g) => g && g !== 'All')
            );
            const multiplier = Math.max(1, distinctGroups.size);
            const maxAllowed = totalMeetings * multiplier;

            const meetingCounts = { Lecture: Math.ceil(l / 2), Tutorial: Math.ceil(t / 2), Lab: Math.ceil(b / 2) };
            const optionGroups = [...new Set(scheduleSlots.map((slot) => String(slot.group || 'All').trim() || 'All'))];
            const isMeetingOptionSet = scheduleSlots.length > maxAllowed && scheduleSlots.every((slot) =>
              Number.isInteger(Number(slot.meetingNumber)) && Number(slot.meetingNumber) >= 1
              && Number.isInteger(Number(slot.optionNumber)) && Number(slot.optionNumber) >= 1
              && Number(slot.meetingNumber) <= (meetingCounts[slot.type] || 0))
              && new Set(scheduleSlots.map((slot) => `${slot.group || 'All'}:${slot.type}:${slot.meetingNumber}:${slot.optionNumber}`)).size === scheduleSlots.length
              && optionGroups.every((group) => Object.entries(meetingCounts).every(([type, count]) =>
                Array.from({ length: count }, (_, index) => index + 1).every((meetingNumber) =>
                  scheduleSlots.some((slot) => String(slot.group || 'All') === group && slot.type === type && Number(slot.meetingNumber) === meetingNumber))));

            if (scheduleSlots.length > maxAllowed && !isMeetingOptionSet) {
              return res.status(400).json({
                success: false,
                message: `Additional time options need a meeting number and option number for every required meeting.`,
                hint: `${courseDoc.code} needs ${totalMeetings} weekly meeting(s) per group. Label each alternative with its group, meeting number, and option number.`,
              });
            }
          }
        }
      }

      // Constraint: Missing slots that had enrolled students cannot be deleted
      const newSlotIds = scheduleSlots.filter(s => s._id).map(s => s._id.toString());
      const droppedEnrolledSlots = offering.scheduleSlots.filter(s => 
        s.enrolledCount > 0 && (!s._id || !newSlotIds.includes(s._id.toString()))
      );
      if (droppedEnrolledSlots.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot remove slots that have students actively assigned to them.',
          hint: 'Reassign or withdraw students from this slot before deleting it.',
        });
      }

      // Check each added or moved booking against all options, including unchanged
      // ones. Existing overlaps between untouched options cannot be introduced by this edit.
      const termId = offering.academicTerm;
      // We populate course to get the course code for error messages
      const termOfferings = changedBookings.length
        ? await CourseOffering.find({ academicTerm: termId, _id: { $ne: offering._id } }).populate('course')
        : [];
      const bookingLabel = value => String(value ?? '').trim().toLowerCase();
      
      for (const slot of changedBookings) {
        for (const otherOffering of termOfferings) {
          for (const otherSlot of otherOffering.scheduleSlots) {
            if (otherSlot.day === slot.day && Number(otherSlot.period) === Number(slot.period)) {
              if (bookingLabel(otherSlot.location) === bookingLabel(slot.location)) {
                return res.status(400).json({
                  success: false,
                  message: `Timetable conflict: Room ${slot.location} is already booked on ${slot.day} Period ${slot.period} by ${otherOffering.course?.code || 'another course'}.`,
                });
              }
              if (slot.instructor && otherSlot.instructor && bookingLabel(otherSlot.instructor) === bookingLabel(slot.instructor)) {
                return res.status(400).json({
                  success: false,
                  message: `Timetable conflict: Instructor ${slot.instructor} is already teaching on ${slot.day} Period ${slot.period} for ${otherOffering.course?.code || 'another course'}.`,
                });
              }
              
              // Group conflict across courses: if they share the exact same specific group (e.g. T11)
              const g1 = bookingLabel(slot.group) || 'all';
              const g2 = bookingLabel(otherSlot.group) || 'all';
              if (g1 !== 'all' && g1 === g2) {
                return res.status(400).json({
                  success: false,
                  message: `Timetable conflict: Group ${slot.group} already has a slot on ${slot.day} Period ${slot.period} for ${otherOffering.course?.code || 'another course'}.`,
                });
              }
            }
          }
        }

        // Internal conflicts within the new array itself
        for (const s of scheduleSlots) {
          if (s === slot) continue;
          if (s.day !== slot.day || Number(s.period) !== Number(slot.period)) continue;

          // 1. Location conflict
          if (bookingLabel(s.location) === bookingLabel(slot.location)) {
            return res.status(400).json({
              success: false,
              message: `Internal conflict: Room ${slot.location} is double-booked on ${slot.day} Period ${slot.period}.`,
            });
          }

          // 2. Instructor conflict
          if (slot.instructor && s.instructor && bookingLabel(slot.instructor) === bookingLabel(s.instructor)) {
            return res.status(400).json({
              success: false,
              message: `Internal conflict: Instructor ${slot.instructor} is double-booked on ${slot.day} Period ${slot.period}.`,
            });
          }

          // 3. Group conflict
          const g1 = bookingLabel(slot.group) || 'all';
          const g2 = bookingLabel(s.group) || 'all';
          if (g1 === g2 || g1 === 'all' || g2 === 'all') {
            return res.status(400).json({
              success: false,
              message: `Internal conflict: Group ${slot.group || 'All'} has an overlapping slot on ${slot.day} Period ${slot.period}.`,
            });
          }
        }
      }

      offering.scheduleSlots = scheduleSlots;
    }

    if (capacity !== undefined) {
      if (!Number.isInteger(Number(capacity)) || Number(capacity) < Math.max(1, offering.enrolledCount || 0)) {
        return res.status(400).json({
          success: false,
          message: 'Offering capacity must be a whole number and cannot be below its assigned-student count.',
        });
      }
      offering.capacity = Number(capacity);
    }

    await offering.save();

    const populated = await CourseOffering.findById(id)
      .populate('course')
      .populate('academicTerm')
      .populate('coordinator', 'fullName email role')
      .populate('instructors', 'fullName email role');

    res.json({
      success: true,
      message: 'Schedule slots and capacity updated successfully.',
      data: populated,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: 'Failed to update schedule slots.',
      error: error.message,
    });
  }
};

/**
 * FR-27: Update Offering Details / Change Status (Open / Closed / Cancelled)
 * PATCH /api/offerings/:id/status
 */
export const updateOfferingStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, coordinatorId, instructors, instructorNames, teachingAssistants, eligibleMajors, eligibleSemesters, notes, capacity } = req.body;
    if (instructorNames !== undefined && !validInstructorNames(instructorNames)) return invalidInstructorNames(res);

    const offering = await CourseOffering.findById(id);
    if (!offering) {
      return res.status(404).json({
        success: false,
        message: 'Course offering not found.',
      });
    }

    if (status) {
      const allowed = ['Open', 'Closed', 'Cancelled', 'Draft'];
      if (!allowed.includes(status)) {
        return res.status(400).json({
          success: false,
          message: `Status must be one of: ${allowed.join(', ')}`,
        });
      }

      if (['Draft', 'Cancelled'].includes(status)) {
        const invalidation = await checkUnpublishInvalidation(offering);
        if (invalidation.blocked) {
          return res.status(400).json({
            success: false,
            message: `Cannot change status to ${status}: ${invalidation.reason}`,
            hint: invalidation.hint,
          });
        }
      }

      offering.status = status;
    }

    if (coordinatorId !== undefined) offering.coordinator = coordinatorId || null;
    if (instructors !== undefined) offering.instructors = instructors;
    if (instructorNames !== undefined) offering.instructorNames = normalizeInstructorNames(instructorNames);
    if (teachingAssistants !== undefined) offering.teachingAssistants = teachingAssistants;
    if (eligibleMajors !== undefined) offering.eligibleMajors = eligibleMajors;
    if (eligibleSemesters !== undefined) offering.eligibleSemesters = eligibleSemesters;
    if (notes !== undefined) offering.notes = notes;
    if (capacity !== undefined) {
      if (!Number.isInteger(Number(capacity)) || Number(capacity) < Math.max(1, offering.enrolledCount || 0)) {
        return res.status(400).json({ success: false, message: 'Capacity must be a whole number and cannot be below its assigned-student count.' });
      }
      offering.capacity = Number(capacity);
    }

    await offering.save();

    const query = CourseOffering.findById(id);
    const populated = query?.populate ? await query
      .populate('course')
      .populate('academicTerm')
      .populate('coordinator', 'fullName email role')
      .populate('instructors', 'fullName email role') : await query;

    res.json({
      success: true,
      message: `Course offering status updated to ${offering.status}.`,
      data: populated,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: 'Failed to update offering status.',
      error: error.message,
    });
  }
};

/**
 * DELETE /api/offerings/:id
 * Delete or remove an offering
 */
export const deleteOffering = async (req, res) => {
  try {
    const { id } = req.params;
    
    const offeringCheck = await CourseOffering.findById(id);
    if (!offeringCheck) {
      return res.status(404).json({
        success: false,
        message: 'Course offering not found.',
      });
    }

    // Constraint: Cannot delete an offering with assigned students or active schedules
    const invalidation = await checkUnpublishInvalidation(offeringCheck);
    if (invalidation.blocked) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete offering: ${invalidation.reason}`,
        hint: invalidation.hint,
      });
    }

    const deleted = await CourseOffering.deleteOne({ _id: id, __v: offeringCheck.__v,
      enrolledCount: { $in: [0, null] }, scheduleSlots: { $not: { $elemMatch: { enrolledCount: { $gt: 0 } } } } });
    if (!deleted.deletedCount) return res.status(409).json({ success: false, message: 'This offering changed or received an assignment. Refresh before deleting it.' });

    res.json({
      success: true,
      message: 'Course offering deleted successfully.',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete course offering.',
      error: error.message,
    });
  }
};

/**
 * FR-27: Publish all course offerings for an academic term
 * POST /api/offerings/term/:termId/publish
 */
export const publishTermOfferings = async (req, res) => {
  try {
    const { termId } = req.params;

    const term = await AcademicTerm.findById(termId);
    if (!term) {
      return res.status(404).json({
        success: false,
        message: 'Academic term not found.',
        hint: 'Please select a valid academic term to publish.',
      });
    }

    // Find offerings that are not already Open (e.g. Draft)
    const toPublish = await CourseOffering.find({ academicTerm: termId, status: { $ne: 'Open' } });
    if (!toPublish || toPublish.length === 0) {
      return res.json({
        success: true,
        message: `All course offerings for ${term.name} are already published.`,
        modifiedCount: 0,
      });
    }

    const result = await CourseOffering.updateMany(
      { academicTerm: termId, status: { $ne: 'Open' } },
      { $set: { status: 'Open' } }
    );

    res.json({
      success: true,
      message: `Successfully published ${result.modifiedCount} course offering(s) for ${term.name}.`,
      modifiedCount: result.modifiedCount,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to publish course offerings for the term.',
      hint: error.message,
    });
  }
};

/**
 * FR-27: Unpublish all course offerings for an academic term
 * POST /api/offerings/term/:termId/unpublish
 * Blocks unpublishing if any offering is tied to active student enrollments,
 * active/processed student schedules, or published schedule templates.
 */
export const unpublishTermOfferings = async (req, res) => {
  try {
    const { termId } = req.params;

    const term = await AcademicTerm.findById(termId);
    if (!term) {
      return res.status(404).json({
        success: false,
        message: 'Academic term not found.',
        hint: 'Please select a valid academic term to unpublish.',
      });
    }

    const openOfferings = await CourseOffering.find({ academicTerm: termId, status: 'Open' }).populate('course', 'code name');
    if (!openOfferings || openOfferings.length === 0) {
      return res.json({
        success: true,
        message: `No published course offerings found for ${term.name}.`,
        modifiedCount: 0,
      });
    }

    // Validate invalidation across all open offerings
    const conflicts = [];
    for (const offering of openOfferings) {
      const check = await checkUnpublishInvalidation(offering);
      if (check.blocked) {
        conflicts.push({
          offeringId: offering._id,
          courseCode: offering.course?.code || 'Course',
          courseName: offering.course?.name || '',
          reason: check.reason,
          hint: check.hint,
        });
      }
    }

    if (conflicts.length > 0) {
      const summaryList = conflicts
        .slice(0, 3)
        .map((c) => `${c.courseCode}: ${c.reason}`)
        .join('; ');
      const extra = conflicts.length > 3 ? ` (+${conflicts.length - 3} more)` : '';

      return res.status(400).json({
        success: false,
        message: `Cannot unpublish offerings for ${term.name}: ${conflicts.length} offering(s) would invalidate active schedules or enrollments.`,
        conflicts,
        hint: `${summaryList}${extra}. Remove or withdraw affected schedules and unpublish templates before unpublishing the term.`,
      });
    }

    const result = await CourseOffering.updateMany(
      { academicTerm: termId, status: 'Open' },
      { $set: { status: 'Draft' } }
    );

    res.json({
      success: true,
      message: `Successfully unpublished ${result.modifiedCount} course offering(s) for ${term.name}.`,
      modifiedCount: result.modifiedCount,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to unpublish course offerings for the term.',
      hint: error.message,
    });
  }
};

const MAX_SELECTED_OFFERINGS = 1000;
class DuplicationInputError extends Error {
  constructor(status, message, hint, extra = {}) {
    super(message);
    this.status = status;
    this.hint = hint;
    this.extra = extra;
  }
}

/**
 * FR-24: resolve and validate the source term (season + year) and, when given, the target term.
 * The source must be a previous term (it starts before the target). Throws DuplicationInputError.
 */
async function resolveDuplicationTerms({ sourceYear, sourceSeason, targetTermId }, { requireTarget = true } = {}) {
  const year = Number(sourceYear);
  if (sourceYear === undefined || sourceYear === null || String(sourceYear).trim() === '' || !Number.isInteger(year) || year < 1900 || year > 9999) {
    throw new DuplicationInputError(400, 'Select a valid source academic year.', 'Choose the four-digit year of the term you want to copy from, for example 2027.');
  }
  const season = normalizeSeason(sourceSeason);
  if (!season) {
    throw new DuplicationInputError(400, 'Select a valid source season.', `The source season must be one of: ${SEASONS.join(', ')}.`);
  }
  const hasTarget = targetTermId !== undefined && targetTermId !== null && targetTermId !== '';
  if ((requireTarget || hasTarget) && (!hasTarget || !mongoose.isValidObjectId(targetTermId))) {
    throw new DuplicationInputError(400, 'Select a valid target academic term.', 'Choose an existing academic term to copy the offerings into.');
  }

  let targetTerm = null;
  if (hasTarget) {
    targetTerm = await AcademicTerm.findById(targetTermId);
    if (!targetTerm) {
      throw new DuplicationInputError(404, 'The target academic term was not found.', 'Refresh the page and choose an existing target term, or create the term first (FR-16).');
    }
  }

  const allTerms = await AcademicTerm.find();
  const sourceTerms = findTermsBySeasonAndYear(allTerms, season, year);
  if (sourceTerms.length === 0) {
    const ambiguous = findAmbiguousYearTerms(allTerms, season, year);
    if (ambiguous.length) {
      throw new DuplicationInputError(409, `The year of ${ambiguous.map((t) => t.name).join(', ')} is ambiguous: the name lists two years and the start date does not fall in either of them.`,
        'Rename the term with the single year in which it starts (for example "Winter 2026"), or correct its start date, then retry.');
    }
    throw new DuplicationInputError(404, `No ${season} ${year} academic term was found.`, 'Check the source year and season. The source term name must include its season and year, for example "Winter 2027".');
  }
  if (sourceTerms.length > 1) {
    throw new DuplicationInputError(409, `More than one ${season} ${year} academic term exists (${sourceTerms.map((t) => t.name).join(', ')}).`, 'Rename the duplicate terms so only one matches this season and year, then retry.');
  }
  const sourceTerm = sourceTerms[0];
  if (targetTerm) {
    const invalid = checkPreviousTerm(sourceTerm, targetTerm);
    if (invalid) throw new DuplicationInputError(invalid.status, invalid.message, invalid.hint, { code: invalid.code });
  }
  return { season, year, sourceTerm, targetTerm };
}

const loadTermOfferings = (termId) => CourseOffering.find({ academicTerm: termId })
  .populate('course', 'code name').populate('instructors', 'fullName email').populate('coordinator', 'fullName email');

/** Validate the optional list of selected source offering ids (format only; membership is checked later). */
function readSelectedIds(value) {
  if (value === undefined) return null; // not sent: every offering of the source term (original FR-24 behaviour)
  if (!Array.isArray(value)) {
    throw new DuplicationInputError(400, 'sourceOfferingIds must be a list of offering ids.', 'Select the offerings to duplicate from the list.');
  }
  if (value.length === 0) {
    throw new DuplicationInputError(400, 'Select at least one course offering to duplicate.', 'Tick one or more offerings, or use Select All.');
  }
  if (value.length > MAX_SELECTED_OFFERINGS) {
    throw new DuplicationInputError(400, `At most ${MAX_SELECTED_OFFERINGS} offerings can be duplicated at once.`, 'Duplicate the term in smaller batches.');
  }
  const invalid = value.filter((entry) => typeof entry !== 'string' || !mongoose.isValidObjectId(entry) || !/^[a-f\d]{24}$/i.test(entry));
  if (invalid.length) {
    throw new DuplicationInputError(400, `${invalid.length} selected offering id(s) are not valid.`, 'Refresh the list of source offerings and select them again.', { invalidIds: invalid.map(String).slice(0, 20) });
  }
  if (new Set(value.map((entry) => entry.toLowerCase())).size !== value.length) {
    throw new DuplicationInputError(400, 'The same offering was selected more than once.', 'Select each offering only once.');
  }
  return value.map((entry) => entry.toLowerCase());
}

const sendInputError = (res, error) => res.status(error.status).json({
  success: false, message: error.message, hint: error.hint, ...(error.extra && Object.keys(error.extra).length ? error.extra : {}),
});

/**
 * FR-24: List the offerings of a source term so the Administrator can choose which to duplicate.
 * GET /api/offerings/duplicate/source?sourceYear=&sourceSeason=&targetTermId=   (targetTermId optional)
 */
export const getDuplicationSource = async (req, res) => {
  try {
    const { sourceTerm, targetTerm, season, year } = await resolveDuplicationTerms(req.query || {}, { requireTarget: false });
    const sourceOfferings = await loadTermOfferings(sourceTerm._id);
    const targetCourses = targetTerm ? new Set((await CourseOffering.find({ academicTerm: targetTerm._id }).select('course').lean()).map((o) => String(o.course?._id ?? o.course))) : new Set();
    const offerings = (sourceOfferings || []).map((o) => {
      const courseId = String(o.course?._id ?? o.course ?? '');
      const cancelled = o.status === 'Cancelled';
      return {
        _id: String(o._id),
        courseCode: o.course?.code || 'Unknown course',
        courseName: o.course?.name || '',
        status: o.status,
        slotCount: o.scheduleSlots?.length || 0,
        capacity: o.capacity,
        existsInTarget: Boolean(targetTerm) && targetCourses.has(courseId),
        selectable: !cancelled && Boolean(courseId),
        unavailableReason: cancelled ? 'Cancelled offerings are never duplicated.' : !courseId ? 'This offering has no course.' : null,
      };
    }).sort((a, b) => a.courseCode.localeCompare(b.courseCode));
    return res.json({
      success: true,
      data: {
        sourceTerm: { _id: String(sourceTerm._id), name: sourceTerm.name, season, year, termStart: sourceTerm.termStart },
        targetTerm: targetTerm ? { _id: String(targetTerm._id), name: targetTerm.name, termStart: targetTerm.termStart } : null,
        offerings,
      },
    });
  } catch (error) {
    if (error instanceof DuplicationInputError) return sendInputError(res, error);
    return res.status(500).json({ success: false, message: 'Failed to load the source offerings.', hint: 'Check the database connection and try again.' });
  }
};

/**
 * FR-24: Duplicate course offerings from a previous Winter, Spring or Summer term
 * POST /api/offerings/duplicate
 * Body: { sourceYear, sourceSeason, targetTermId, sourceOfferingIds? }
 * sourceOfferingIds limits the copy to the selected offerings of the source term (omitted = all of them).
 * Copies become unpublished Drafts with no student data. Existing target offerings are
 * skipped, never overwritten. Room and instructor clashes are reported, not changed.
 */
export const duplicateTermOfferings = async (req, res) => {
  const fail = (status, message, hint) => res.status(status).json({ success: false, message, hint });
  try {
    const body = req.body || {};
    const selectedIds = readSelectedIds(body.sourceOfferingIds);
    const { sourceTerm, targetTerm, season, year } = await resolveDuplicationTerms(body);

    const allSourceOfferings = await loadTermOfferings(sourceTerm._id);
    if (!allSourceOfferings?.length) {
      return fail(404, `${sourceTerm.name} has no course offerings to duplicate.`, 'Choose a source term that has course offerings, or create offerings first (FR-22).');
    }
    let sourceOfferings = allSourceOfferings;
    if (selectedIds) {
      const inSource = new Set(allSourceOfferings.map((o) => String(o._id).toLowerCase()));
      const foreign = selectedIds.filter((entry) => !inSource.has(entry));
      if (foreign.length) {
        return res.status(422).json({
          success: false,
          message: `${foreign.length} selected offering(s) do not belong to ${sourceTerm.name}.`,
          hint: 'Only offerings of the selected source term can be duplicated. Refresh the list and select them again.',
          invalidIds: foreign.slice(0, 20),
        });
      }
      const wanted = new Set(selectedIds);
      sourceOfferings = allSourceOfferings.filter((o) => wanted.has(String(o._id).toLowerCase()));
    }
    const existingTarget = await loadTermOfferings(targetTerm._id);

    const { toCreate, skipped } = buildDuplicatePlan(sourceOfferings, existingTarget, targetTerm._id);
    const created = [];
    const failed = [];
    for (const item of toCreate) {
      try {
        const offering = await CourseOffering.create(item.doc);
        created.push({
          offeringId: String(offering._id),
          sourceOfferingId: item.sourceOfferingId,
          courseCode: item.courseCode,
          courseName: item.courseName,
          instructors: item.instructorRefs,
          coordinator: item.coordinatorRef,
          status: offering.status,
          capacity: offering.capacity,
          enrolledCount: offering.enrolledCount,
          slotCount: offering.scheduleSlots?.length || 0,
          scheduleSlots: (offering.scheduleSlots || []).map((slot) => ({
            type: slot.type, group: slot.group, day: slot.day, period: slot.period,
            startTime: slot.startTime, endTime: slot.endTime, location: slot.location,
            instructor: slot.instructor, capacity: slot.capacity, enrolledCount: slot.enrolledCount,
            remainingCapacity: Math.max(0, (slot.capacity || 0) - (slot.enrolledCount || 0)),
          })),
        });
      } catch (error) {
        if (error?.code === 11000) {
          // Another request created this course's offering first; never overwrite it.
          skipped.push({ sourceOfferingId: item.sourceOfferingId, courseCode: item.courseCode, courseName: item.courseName,
            reason: 'An offering for this course was created in the target term at the same time. It was left unchanged.' });
        } else {
          failed.push({ sourceOfferingId: item.sourceOfferingId, courseCode: item.courseCode, courseName: item.courseName,
            reason: error?.name === 'ValidationError' ? Object.values(error.errors || {}).map((e) => e.message).join(' ') || error.message : 'The offering could not be saved.' });
        }
      }
    }

    const conflicts = findDuplicationConflicts(created, existingTarget);
    const instructorNotSet = findSlotsWithoutInstructor(created);
    const parts = [`Duplicated ${created.length} of ${sourceOfferings.length} selected offering(s) from ${sourceTerm.name} into ${targetTerm.name} as unpublished drafts`];
    if (skipped.length) parts.push(`skipped ${skipped.length}`);
    if (failed.length) parts.push(`${failed.length} could not be saved`);
    if (conflicts.length) parts.push(`${conflicts.length} timetable conflict warning(s)`);
    if (instructorNotSet.length) parts.push(`${instructorNotSet.length} slot(s) with no instructor set`);

    return res.status(created.length ? 201 : 200).json({
      success: true,
      message: `${parts.join('; ')}.`,
      hint: 'Review the draft offerings and resolve any conflicts, then publish them (FR-27) before scheduling can use them.',
      data: {
        sourceTerm: { _id: String(sourceTerm._id), name: sourceTerm.name, season, year },
        targetTerm: { _id: String(targetTerm._id), name: targetTerm.name },
        selectedCount: sourceOfferings.length,
        sourceOfferingCount: allSourceOfferings.length,
        selectionMode: selectedIds ? 'selected' : 'all',
        createdCount: created.length,
        skippedCount: skipped.length,
        failedCount: failed.length,
        created,
        skipped,
        failed,
        conflicts,
        instructorNotSet,
      },
    });
  } catch (error) {
    if (error instanceof DuplicationInputError) return sendInputError(res, error);
    return res.status(500).json({
      success: false,
      message: 'Failed to duplicate course offerings.',
      hint: 'Check the database connection and try again. No existing offerings were changed.',
    });
  }
};
