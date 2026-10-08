import CourseOffering from '../models/CourseOffering.js';
import Course from '../models/Course.js';
import AcademicTerm from '../models/AcademicTerm.js';
import User from '../models/User.js';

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
    const { courseId, academicTermId, capacity, status, coordinatorId, instructorIds, scheduleSlots, notes, eligibleMajors, eligibleSemesters } = req.body;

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
      instructors: instructorIds || [],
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
      // Validate slot fields
      for (const slot of scheduleSlots) {
        if (!slot.type || !slot.day || !slot.period || !slot.location) {
          return res.status(400).json({
            success: false,
            message: 'Each schedule slot requires type, day, period (1-5), and location.',
          });
        }
      }
      offering.scheduleSlots = scheduleSlots;
    }

    if (capacity !== undefined) {
      if (Number(capacity) < 1) {
        return res.status(400).json({
          success: false,
          message: 'Offering capacity must be at least 1.',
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
    const { status, coordinatorId, instructorIds, notes, capacity } = req.body;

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
      offering.status = status;
    }

    if (coordinatorId !== undefined) offering.coordinator = coordinatorId || null;
    if (instructorIds !== undefined) offering.instructors = instructorIds;
    if (notes !== undefined) offering.notes = notes;
    if (capacity !== undefined) offering.capacity = Number(capacity);

    await offering.save();

    const populated = await CourseOffering.findById(id)
      .populate('course')
      .populate('academicTerm')
      .populate('coordinator', 'fullName email role')
      .populate('instructors', 'fullName email role');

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
    const offering = await CourseOffering.findByIdAndDelete(id);

    if (!offering) {
      return res.status(404).json({
        success: false,
        message: 'Course offering not found.',
      });
    }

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
