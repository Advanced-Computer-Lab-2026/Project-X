import mongoose from 'mongoose';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import { ROLES, STUDENT_ROLES } from '../constants/identity.js';

const serverError = (res, error, action) => {
    console.error(`Error while trying to ${action}: ${error.message}`);
    res.status(500).json({
        message: `Something went wrong on the server and we could not ${action}.`,
        hint: 'Please try again in a moment. If it keeps happening, check that the server is connected to MongoDB.',
    });
};

// A signed-in student may only read their own record; which staff roles may read is decided by the route.
// An unknown student ID is treated the same way, so a student cannot probe which IDs exist.
const isAnotherStudentsRecord = (req, student) =>
    STUDENT_ROLES.includes(req.user?.role) && (!student || student._id.toString() !== req.user.id);

const notOwnRecord = (res) => res.status(403).json({
    message: 'You can only view your own schedule information.',
    hint: 'Use your own student ID, or ask the scheduling office for help.',
});

// Checks that every offering exists and belongs to the template's academic term.
// Returns the 4xx response to send, or null when all offerings can be used.
const findOfferingsProblem = async (offeringIds, termId) => {
    const found = await CourseOffering.find({ _id: { $in: offeringIds } }).select('academicTerm');
    const foundIds = new Set(found.map(offering => offering._id.toString()));

    const missing = offeringIds.filter(offId => !foundIds.has(offId.toLowerCase()));
    if (missing.length > 0) {
        return {
            status: 404,
            message: `Course offering(s) not found: ${missing.join(', ')}.`,
            hint: 'Please verify the course offering IDs, or create the offerings first.',
        };
    }

    const otherTerm = found
        .filter(offering => !offering.academicTerm || offering.academicTerm.toString() !== termId)
        .map(offering => offering._id.toString());
    if (otherTerm.length > 0) {
        return {
            status: 400,
            message: `Course offering(s) ${otherTerm.join(', ')} do not belong to the template's academic term.`,
            hint: 'A schedule template can only contain course offerings from its own academic term.',
        };
    }

    return null;
};

// Describes why a populated template offering cannot be trusted for the term, or returns null when it is sound.
const templateEntryProblem = (entry, termId) => {
    const offering = entry.courseOffering;
    if (!offering) {
        return `template offering ${entry._id} has a missing CourseOffering reference`;
    }
    if (!offering.academicTerm || offering.academicTerm.toString() !== termId) {
        return `offering ${offering._id} does not belong to academic term ${termId}`;
    }
    if (!offering.course) {
        return `offering ${offering._id} has a missing Course reference`;
    }
    return null;
};

// Loads the template of an assignment with its populated offerings and verifies that all of it belongs
// to the term. Returns a problem description instead when the stored data is inconsistent, so the
// student-facing views never show a partial schedule.
const loadAssignedTemplate = async (assignment, termId) => {
    const template = await ScheduleTemplate.findById(assignment.template);
    if (!template) {
        return { problem: 'Assigned schedule template is missing from the database.' };
    }
    if (!template.academicTerm || template.academicTerm.toString() !== termId) {
        return { problem: `Assigned template ${template._id} does not belong to academic term ${termId} of assignment ${assignment._id}.` };
    }

    const entries = await ScheduleTemplateOffering.find({ template: template._id })
        .sort({ _id: 1 })
        .populate({
            path: 'courseOffering',
            populate: { path: 'course' }
        });

    for (const entry of entries) {
        const problem = templateEntryProblem(entry, termId);
        if (problem) {
            return { problem: `Assigned template ${template._id} cannot be shown: ${problem}.` };
        }
    }

    return { template, entries };
};

export const createTemplate = async (req, res) => {
    try {
        const { name, description, academicTerm, offerings } = req.body ?? {};

        // 1. Validation
        if (!name || !academicTerm || !offerings || !Array.isArray(offerings)) {
            return res.status(400).json({
                message: 'Missing required fields: name, academicTerm, and offerings array are required.',
                hint: 'Ensure you are sending a valid JSON body with all required fields.',
            });
        }

        if (typeof name !== 'string' || name.trim().length === 0) {
            return res.status(400).json({
                message: 'The name must be a non-empty text string.',
                hint: 'Please provide a valid name for the schedule template.',
            });
        }

        if (description !== undefined && description !== null && typeof description !== 'string') {
            return res.status(400).json({
                message: 'The description field must be a string.',
                hint: 'Send the template description as text, or leave it out.',
            });
        }

        if (offerings.length === 0) {
            return res.status(400).json({
                message: 'The offerings array cannot be empty.',
                hint: 'Please provide at least one course offering ID.',
            });
        }

        if (!mongoose.isValidObjectId(academicTerm)) {
            return res.status(400).json({
                message: 'The provided academicTerm ID is not a valid MongoDB ObjectId.',
                hint: 'Verify the academic term ID you are using.',
            });
        }

        // Validate every offering ID and normalize them to strings
        const normalizedOfferings = [];
        for (const offId of offerings) {
            if (!mongoose.isValidObjectId(offId)) {
                return res.status(400).json({
                    message: `The offering ID '${offId}' is not a valid MongoDB ObjectId.`,
                    hint: 'Please verify all course offering IDs in the offerings array.',
                });
            }
            normalizedOfferings.push(offId.toString());
        }

        // Check for duplicate ObjectIds in the offerings array
        const uniqueOfferings = [...new Set(normalizedOfferings)];
        if (uniqueOfferings.length !== normalizedOfferings.length) {
            return res.status(400).json({
                message: 'The offerings array contains duplicate course offering IDs.',
                hint: 'Please remove duplicate IDs from the list before submitting.',
            });
        }

        // 2. Resolve Academic Term and Course Offerings
        const term = await AcademicTerm.findById(academicTerm);
        if (!term) {
            return res.status(404).json({
                message: 'Academic term not found.',
                hint: 'Please choose an existing academic term for the template.',
            });
        }

        const offeringsProblem = await findOfferingsProblem(uniqueOfferings, term._id.toString());
        if (offeringsProblem) {
            return res.status(offeringsProblem.status).json({
                message: offeringsProblem.message,
                hint: offeringsProblem.hint,
            });
        }

        // 3. Create Schedule Template
        const template = await ScheduleTemplate.create({
            name,
            description,
            academicTerm: term._id,
        });

        try {
            // 4. Create Template Offerings using insertMany
            const offeringDocs = uniqueOfferings.map(offId => ({
                template: template._id,
                courseOffering: offId
            }));

            await ScheduleTemplateOffering.insertMany(offeringDocs);

            res.status(201).json({
                message: 'Schedule template created successfully.',
                template: {
                    _id: template._id,
                    name: template.name,
                    academicTerm: template.academicTerm,
                    offeringsCount: uniqueOfferings.length
                }
            });
        } catch (offError) {
            // Correction: Manual Rollback Order
            // 1. Delete any offerings that might have been partially created
            await ScheduleTemplateOffering.deleteMany({ template: template._id });
            // 2. Delete the template itself
            await ScheduleTemplate.deleteOne({ _id: template._id });

            if (offError.code === 11000) {
                return res.status(400).json({
                    message: 'One or more of the course offerings are already linked to this template.',
                    hint: 'Check for duplicate course offerings in the request.',
                });
            }
            throw offError;
        }

    } catch (error) {
        // Check for compound index duplicate key error (name + academicTerm)
        if (error.code === 11000) {
            return res.status(400).json({
                message: 'A schedule template with this name already exists for the selected academic term.',
                hint: 'Please provide a different name for the template within this term.',
            });
        }
        serverError(res, error, 'create the schedule template');
    }
};

export const updateTemplate = async (req, res) => {
    const { id } = req.params;
    const { name, description, offerings } = req.body ?? {};

    try {
        // 1. Initial Validation
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                message: 'The provided template ID is not a valid MongoDB ObjectId.',
                hint: 'Please verify the ID of the template you are trying to update.',
            });
        }

        if (name === undefined && description === undefined && offerings === undefined) {
            return res.status(400).json({
                message: 'No update fields provided.',
                hint: 'Please provide at least one field to update: name, description, or offerings.',
            });
        }

        // Validate name if provided
        if (name !== undefined) {
            if (typeof name !== 'string') {
                return res.status(400).json({
                    message: 'The name field must be a string.',
                    hint: 'Ensure you are sending the template name as a text string.',
                });
            }
            if (name.trim().length === 0) {
                return res.status(400).json({
                    message: 'The name cannot be empty or consist only of whitespace.',
                    hint: 'Please provide a valid name for the schedule template.',
                });
            }
        }

        if (description !== undefined && description !== null && typeof description !== 'string') {
            return res.status(400).json({
                message: 'The description field must be a string.',
                hint: 'Send the template description as text, or leave it out.',
            });
        }

        // Validate offerings if provided
        let normalizedOfferings = [];
        if (offerings !== undefined) {
            if (!Array.isArray(offerings)) {
                return res.status(400).json({
                    message: 'The offerings field must be an array.',
                    hint: 'Ensure you are sending a valid array of course offering IDs.',
                });
            }
            if (offerings.length === 0) {
                return res.status(400).json({
                    message: 'The offerings array cannot be empty.',
                    hint: 'A schedule template must contain at least one course offering.',
                });
            }

            for (const offId of offerings) {
                if (!mongoose.isValidObjectId(offId)) {
                    return res.status(400).json({
                        message: `The offering ID '${offId}' is not a valid MongoDB ObjectId.`,
                        hint: 'Please verify all course offering IDs in the offerings array.',
                    });
                }
                normalizedOfferings.push(offId.toString());
            }

            const uniqueOfferings = [...new Set(normalizedOfferings)];
            if (uniqueOfferings.length !== normalizedOfferings.length) {
                return res.status(400).json({
                    message: 'The offerings array contains duplicate course offering IDs.',
                    hint: 'Please remove duplicate IDs from the list before submitting.',
                });
            }
            normalizedOfferings = uniqueOfferings;
        }

        // 2. Snapshot State
        const originalTemplate = await ScheduleTemplate.findById(id);
        if (!originalTemplate) {
            return res.status(404).json({
                message: 'Schedule template not found.',
                hint: 'Verify that the template ID is correct and has not been deleted.',
            });
        }

        // The new offerings must exist and belong to the template's own academic term
        if (offerings !== undefined) {
            const offeringsProblem = await findOfferingsProblem(normalizedOfferings, originalTemplate.academicTerm.toString());
            if (offeringsProblem) {
                return res.status(offeringsProblem.status).json({
                    message: offeringsProblem.message,
                    hint: offeringsProblem.hint,
                });
            }
        }

        const originalName = originalTemplate.name;
        const originalDescription = originalTemplate.description;
        const originalOfferings = await ScheduleTemplateOffering.find({ template: id });

        try {
            // 3. Execution
            const updateFields = {};
            if (name !== undefined) updateFields.name = name;
            if (description !== undefined) updateFields.description = description;

            // Update metadata if necessary
            if (Object.keys(updateFields).length > 0) {
                await ScheduleTemplate.findByIdAndUpdate(id, updateFields, { runValidators: true });
            }

            // Update offerings if provided
            if (offerings !== undefined) {
                await ScheduleTemplateOffering.deleteMany({ template: id });
                const offeringDocs = normalizedOfferings.map(offId => ({
                    template: id,
                    courseOffering: offId
                }));
                await ScheduleTemplateOffering.insertMany(offeringDocs);
            }

            const updatedTemplate = await ScheduleTemplate.findById(id);
            const currentOfferingsCount = await ScheduleTemplateOffering.countDocuments({ template: id });

            res.status(200).json({
                message: 'Schedule template updated successfully.',
                template: {
                    _id: updatedTemplate._id,
                    name: updatedTemplate.name,
                    academicTerm: updatedTemplate.academicTerm,
                    offeringsCount: currentOfferingsCount
                }
            });

        } catch (error) {
            // 4. Rollback
            console.error(`Update failed for template ${id}. Starting rollback...`);
            try {
                // Restore Metadata
                await ScheduleTemplate.findByIdAndUpdate(id, {
                    name: originalName,
                    description: originalDescription
                });

                // Restore Offerings if they were being modified
                if (offerings !== undefined) {
                    await ScheduleTemplateOffering.deleteMany({ template: id });
                    if (originalOfferings.length > 0) {
                        const restoreDocs = originalOfferings.map(off => ({
                            template: off.template,
                            courseOffering: off.courseOffering
                        }));
                        await ScheduleTemplateOffering.insertMany(restoreDocs);
                    }
                }
            } catch (rollbackError) {
                console.error(`CRITICAL: Rollback failed for template ${id}. Original Error: ${error.message}. Rollback Error: ${rollbackError.message}`);
            }

            // Handle duplicate name error
            if (error.code === 11000) {
                return res.status(400).json({
                    message: 'A schedule template with this name already exists for the selected academic term.',
                    hint: 'Please provide a different name for the template within this term.',
                });
            }
            throw error;
        }

    } catch (error) {
        serverError(res, error, 'update the schedule template');
    }
};

export const assignStudent = async (req, res) => {
    try {
        let { studentId, templateId, academicTermId } = req.body ?? {};

        // 1. Validation
        if (typeof studentId !== 'string' || studentId.trim().length === 0) {
            return res.status(400).json({
                message: 'A valid student ID is required.',
                hint: 'Please provide the student ID as a non-empty string (e.g., XX-XXXXX).',
            });
        }
        studentId = studentId.trim();

        if (!mongoose.isValidObjectId(templateId)) {
            return res.status(400).json({
                message: 'The provided template ID is not a valid MongoDB ObjectId.',
                hint: 'Please verify the schedule template ID.',
            });
        }

        if (!mongoose.isValidObjectId(academicTermId)) {
            return res.status(400).json({
                message: 'The provided academic term ID is not a valid MongoDB ObjectId.',
                hint: 'Please verify the academic term ID.',
            });
        }

        // 2. Resolve Student
        const student = await Student.findOne({ studentId });
        if (!student) {
            return res.status(404).json({
                message: 'Student not found.',
                hint: 'Please verify the student ID provided.',
            });
        }

        if (student.type !== 'Normal') {
            return res.status(400).json({
                message: 'Only normal students can be assigned to schedule templates.',
                hint: 'Verify the student type before attempting assignment.',
            });
        }

        // 3. Resolve Schedule Template
        const template = await ScheduleTemplate.findById(templateId);
        if (!template) {
            return res.status(404).json({
                message: 'Schedule template not found.',
                hint: 'Verify that the template ID is correct.',
            });
        }

        // 4. Resolve Academic Term
        const term = await AcademicTerm.findById(academicTermId);
        if (!term) {
            return res.status(404).json({
                message: 'Academic term not found.',
                hint: 'Please verify the academic term ID.',
            });
        }

        // 5. Term Consistency Check
        if (template.academicTerm.toString() !== term._id.toString()) {
            return res.status(400).json({
                message: 'The selected template does not belong to the provided academic term.',
                hint: 'Ensure the template and academic term ID match.',
            });
        }

        // 6. Store Assignment
        await StudentSchedule.create({
            student: student._id,
            template: template._id,
            academicTerm: term._id,
        });

        res.status(201).json({
            message: 'Student assigned to schedule template successfully.',
            assignment: {
                studentId: student.studentId,
                templateId: template._id,
                academicTermId: academicTermId,
            }
        });

    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({
                message: 'Student is already assigned to a schedule for this academic term.',
                hint: 'Use the reassign endpoint to change a student\'s schedule.',
            });
        }
        serverError(res, error, 'assign the student to a schedule');
    }
};

export const reassignStudent = async (req, res) => {
    try {
        let { studentId, templateId, academicTermId } = req.body ?? {};

        // 1. Validation
        if (typeof studentId !== 'string' || studentId.trim().length === 0) {
            return res.status(400).json({
                message: 'A valid student ID is required.',
                hint: 'Please provide the student ID as a non-empty string (e.g., XX-XXXXX).',
            });
        }
        studentId = studentId.trim();

        if (!mongoose.isValidObjectId(templateId)) {
            return res.status(400).json({
                message: 'The provided template ID is not a valid MongoDB ObjectId.',
                hint: 'Please verify the schedule template ID.',
            });
        }

        if (!mongoose.isValidObjectId(academicTermId)) {
            return res.status(400).json({
                message: 'The provided academic term ID is not a valid MongoDB ObjectId.',
                hint: 'Please verify the academic term ID.',
            });
        }

        // 2. Resolve Student
        const student = await Student.findOne({ studentId });
        if (!student) {
            return res.status(404).json({
                message: 'Student not found.',
                hint: 'Please verify the student ID provided.',
            });
        }

        if (student.type !== 'Normal') {
            return res.status(400).json({
                message: 'Only normal students can be reassigned to schedule templates.',
                hint: 'Verify the student type before attempting reassignment.',
            });
        }

        // 3. Resolve New Schedule Template
        const template = await ScheduleTemplate.findById(templateId);
        if (!template) {
            return res.status(404).json({
                message: 'Schedule template not found.',
                hint: 'Verify that the template ID is correct.',
            });
        }

        // 4. Resolve Academic Term
        const term = await AcademicTerm.findById(academicTermId);
        if (!term) {
            return res.status(404).json({
                message: 'Academic term not found.',
                hint: 'Please verify the academic term ID.',
            });
        }

        // 5. Term Consistency Check
        if (template.academicTerm.toString() !== term._id.toString()) {
            return res.status(400).json({
                message: 'The selected template does not belong to the provided academic term.',
                hint: 'Ensure the template and academic term ID match.',
            });
        }

        // 6. Find existing assignment
        const existingAssignment = await StudentSchedule.findOne({
            student: student._id,
            academicTerm: term._id,
        });

        if (!existingAssignment) {
            return res.status(404).json({
                message: 'No existing assignment found for this student in the specified term.',
                hint: 'Use the assign endpoint to create a new assignment first.',
            });
        }

        // 7. Update Template
        existingAssignment.template = template._id;
        await existingAssignment.save();

        res.status(200).json({
            message: 'Student reassigned to schedule template successfully.',
            assignment: {
                studentId: student.studentId,
                templateId: template._id,
                academicTermId: academicTermId,
            }
        });

    } catch (error) {
        serverError(res, error, 'reassign the student to a schedule');
    }
};

export const getStudentWeeklySchedule = async (req, res) => {
    try {
        let { studentId } = req.params;
        const { termId } = req.query;

        // 1. Validation
        if (!studentId || typeof studentId !== 'string' || studentId.trim().length === 0) {
            return res.status(400).json({
                message: 'A valid student ID is required in the path.',
                hint: 'Please provide the student ID (e.g., XX-XXXXX).',
            });
        }
        studentId = studentId.trim();

        if (!termId || !mongoose.isValidObjectId(termId)) {
            return res.status(400).json({
                message: 'A valid academic term ID is required as a query parameter.',
                hint: 'Please provide a valid MongoDB ObjectId for the term.',
            });
        }

        // 2. Resolve Student
        const student = await Student.findOne({ studentId });
        if (isAnotherStudentsRecord(req, student)) {
            return notOwnRecord(res);
        }

        if (!student) {
            return res.status(404).json({
                message: 'Student not found.',
                hint: 'Please verify the student ID provided.',
            });
        }

        if (student.type !== 'Normal') {
            return res.status(400).json({
                message: 'Weekly schedule is only available for normal students.',
                hint: 'Students under advising must follow a different process.',
            });
        }

        // 3. Resolve Academic Term
        const term = await AcademicTerm.findById(termId);
        if (!term) {
            return res.status(404).json({
                message: 'Academic term not found.',
                hint: 'Please verify the term ID provided.',
            });
        }

        // 4. Resolve Student's Schedule Assignment
        const assignment = await StudentSchedule.findOne({
            student: student._id,
            academicTerm: term._id,
        });

        if (!assignment) {
            return res.status(404).json({
                message: 'No schedule assigned for this student in the requested term.',
                hint: 'Please contact the scheduling office to have a template assigned.',
            });
        }

        // 5. Resolve Template and its Offerings
        const assigned = await loadAssignedTemplate(assignment, term._id.toString());
        if (assigned.problem) {
            return serverError(res, new Error(assigned.problem), 'verify the weekly schedule');
        }

        // 6. Flatten and Build Weekly Schedule
        const schedule = [];
        for (const entry of assigned.entries) {
            const offering = entry.courseOffering;
            const course = offering.course;

            if (offering.scheduleSlots && Array.isArray(offering.scheduleSlots)) {
                for (const slot of offering.scheduleSlots) {
                    schedule.push({
                        courseCode: course.code,
                        courseName: course.name,
                        offeringId: offering._id,
                        day: slot.day,
                        period: slot.period,
                        startTime: slot.startTime,
                        endTime: slot.endTime,
                        location: slot.location,
                        type: slot.type,
                    });
                }
            }
        }

        // 7. Deterministic Sorting
        const dayOrder = {
            'Saturday': 1,
            'Sunday': 2,
            'Monday': 3,
            'Tuesday': 4,
            'Wednesday': 5,
            'Thursday': 6
        };

        schedule.sort((a, b) => {
            const dayDiff = (dayOrder[a.day] || 99) - (dayOrder[b.day] || 99);
            if (dayDiff !== 0) return dayDiff;

            const periodDiff = a.period - b.period;
            if (periodDiff !== 0) return periodDiff;

            return a.courseCode.localeCompare(b.courseCode);
        });

        res.json({
            success: true,
            data: {
                student: {
                    studentId: student.studentId,
                    fullName: student.fullName,
                },
                academicTerm: {
                    termId: term._id,
                    name: term.name,
                },
                schedule: schedule,
            }
        });

    } catch (error) {
        serverError(res, error, 'get the student weekly schedule');
    }
};

export const getRegisteredCourses = async (req, res) => {
    try {
        let { studentId } = req.params;
        const { termId } = req.query;

        // 1. Validation
        if (!studentId || typeof studentId !== 'string' || studentId.trim().length === 0) {
            return res.status(400).json({
                message: 'A valid student ID is required in the path.',
                hint: 'Please provide the student ID (e.g., XX-XXXXX).',
            });
        }
        studentId = studentId.trim();

        if (!termId || !mongoose.isValidObjectId(termId)) {
            return res.status(400).json({
                message: 'A valid academic term ID is required as a query parameter.',
                hint: 'Please provide a valid MongoDB ObjectId for the term.',
            });
        }

        // 2. Resolve Student
        const student = await Student.findOne({ studentId });
        if (isAnotherStudentsRecord(req, student)) {
            return notOwnRecord(res);
        }

        if (!student) {
            return res.status(404).json({
                message: 'Student not found.',
                hint: 'Please verify the student ID provided.',
            });
        }

        if (student.type !== 'Normal') {
            return res.status(400).json({
                message: 'Registered courses view is only available for normal students.',
                hint: 'Students under advising must follow a different process.',
            });
        }

        // 3. Resolve Academic Term
        const term = await AcademicTerm.findById(termId);
        if (!term) {
            return res.status(404).json({
                message: 'Academic term not found.',
                hint: 'Please verify the term ID provided.',
            });
        }

        // 4. Resolve Student's Schedule Assignment
        const assignment = await StudentSchedule.findOne({
            student: student._id,
            academicTerm: term._id,
        });

        if (!assignment) {
            return res.status(404).json({
                message: 'No schedule assigned for this student in the requested term.',
                hint: 'Please contact the scheduling office to have a template assigned.',
            });
        }

        // 5. Resolve Template Offerings
        const assigned = await loadAssignedTemplate(assignment, term._id.toString());
        if (assigned.problem) {
            return serverError(res, new Error(assigned.problem), 'verify the registered courses');
        }

        // 6. Map Registered Courses (once per course, as in the processed schedule) and Calculate Credits
        const coursesByCode = new Map();
        for (const entry of assigned.entries) {
            const course = entry.courseOffering.course;
            if (!coursesByCode.has(course.code)) {
                coursesByCode.set(course.code, {
                    courseCode: course.code,
                    courseName: course.name,
                    creditHours: course.creditHours,
                });
            }
        }

        const registeredCourses = [...coursesByCode.values()]
            .sort((a, b) => a.courseCode.localeCompare(b.courseCode));
        const totalCreditHours = registeredCourses
            .reduce((total, course) => total + (course.creditHours || 0), 0);

        res.json({
            success: true,
            data: {
                student: {
                    studentId: student.studentId,
                    fullName: student.fullName,
                },
                academicTerm: {
                    termId: term._id,
                    name: term.name,
                },
                registeredCourses: registeredCourses,
                totalCreditHours: totalCreditHours,
            }
        });

    } catch (error) {
        serverError(res, error, 'get registered courses');
    }
};
export const getCourseDetails = async (req, res) => {
    try {
        let { studentId, courseCode } = req.params;
        const { termId } = req.query;

        // 1. Validation
        if (!studentId || typeof studentId !== 'string' || studentId.trim().length === 0) {
            return res.status(400).json({
                message: 'A valid student ID is required in the path.',
                hint: 'Please provide the student ID (e.g., XX-XXXXX).',
            });
        }
        studentId = studentId.trim();

        if (!courseCode || typeof courseCode !== 'string' || courseCode.trim().length === 0) {
            return res.status(400).json({
                message: 'A valid course code is required in the path.',
                hint: 'Please provide the course code (e.g., CS101).',
            });
        }
        courseCode = courseCode.trim().toUpperCase();

        if (!termId || !mongoose.isValidObjectId(termId)) {
            return res.status(400).json({
                message: 'A valid academic term ID is required as a query parameter.',
                hint: 'Please provide a valid MongoDB ObjectId for the term.',
            });
        }

        // 2. Resolve Student
        const student = await Student.findOne({ studentId });
        if (isAnotherStudentsRecord(req, student)) {
            return notOwnRecord(res);
        }

        if (!student) {
            return res.status(404).json({
                message: 'Student not found.',
                hint: 'Please verify the student ID provided.',
            });
        }

        if (student.type !== 'Normal') {
            return res.status(400).json({
                message: 'Course details view is only available for normal students.',
                hint: 'Students under advising must follow a different process.',
            });
        }

        // 3. Resolve Academic Term
        const term = await AcademicTerm.findById(termId);
        if (!term) {
            return res.status(404).json({
                message: 'Academic term not found.',
                hint: 'Please verify the term ID provided.',
            });
        }

        // 4. Resolve Student's Schedule Assignment
        const assignment = await StudentSchedule.findOne({
            student: student._id,
            academicTerm: term._id,
        });

        if (!assignment) {
            return res.status(404).json({
                message: 'No schedule assigned for this student in the requested term.',
                hint: 'Please contact the scheduling office to have a template assigned.',
            });
        }

        // 5. Verify Registration & Find Course
        const assigned = await loadAssignedTemplate(assignment, term._id.toString());
        if (assigned.problem) {
            return serverError(res, new Error(assigned.problem), 'verify the course details');
        }

        let matchedOffering = null;
        let matchedCourse = null;

        for (const entry of assigned.entries) {
            const offering = entry.courseOffering;
            const course = offering.course;

            if (course.code.toUpperCase() === courseCode) {
                matchedOffering = offering;
                matchedCourse = course;
                break; // Select the first registered offering deterministically
            }
        }

        if (!matchedCourse) {
            return res.status(404).json({
                message: `Course ${courseCode} is not registered for this student in the requested term.`,
                hint: 'Please verify the course code and academic term.',
            });
        }

        // 6. Build Response
        res.json({
            success: true,
            data: {
                course: {
                    code: matchedCourse.code,
                    name: matchedCourse.name,
                    creditHours: matchedCourse.creditHours,
                    type: matchedCourse.type,
                    major: matchedCourse.major,
                    recommendedSemester: matchedCourse.recommendedSemester,
                    offeringSeason: matchedCourse.offeringSeason,
                    prerequisites: matchedCourse.prerequisites,
                },
                offering: {
                    scheduleSlots: matchedOffering.scheduleSlots,
                }
            }
        });

    } catch (error) {
        serverError(res, error, 'get course details');
    }
};

// Builds the unique course-code set of a template from its populated offerings.
// Returns a problem description instead when any entry cannot be trusted, so the
// caller never compares against an incomplete set.
const collectTemplateCourseCodes = (entries, termId) => {
    const codes = new Set();

    for (const entry of entries) {
        const offering = entry.courseOffering;
        if (!offering) {
            return { problem: `template offering ${entry._id} has a missing CourseOffering reference` };
        }

        if (!offering.academicTerm || offering.academicTerm.toString() !== termId) {
            return { problem: `offering ${offering._id} does not belong to academic term ${termId}` };
        }

        const course = offering.course;
        if (!course) {
            return { problem: `offering ${offering._id} has a missing Course reference` };
        }

        codes.add(course.code.trim().toUpperCase());
    }

    return { codes };
};

export const getSwapDestinationGroups = async (req, res) => {
    try {
        let { studentId } = req.params;
        const { termId } = req.query;

        // 1. Validation
        if (!studentId || typeof studentId !== 'string' || studentId.trim().length === 0) {
            return res.status(400).json({
                message: 'A valid student ID is required in the path.',
                hint: 'Please provide the student ID (e.g., XX-XXXXX).',
            });
        }
        studentId = studentId.trim();

        if (!termId || !mongoose.isValidObjectId(termId)) {
            return res.status(400).json({
                message: 'A valid academic term ID is required as a query parameter.',
                hint: 'Please provide a valid MongoDB ObjectId for the term.',
            });
        }

        // 2. Resolve Student
        const student = await Student.findOne({ studentId });
        if (isAnotherStudentsRecord(req, student)) {
            return notOwnRecord(res);
        }

        if (!student) {
            return res.status(404).json({
                message: 'Student not found.',
                hint: 'Please verify the student ID provided.',
            });
        }

        if (student.type !== 'Normal') {
            return res.status(400).json({
                message: 'Whole-schedule swap destinations are only available for normal students.',
                hint: 'Students under advising must follow a different process.',
            });
        }

        // 3. Resolve Academic Term
        const term = await AcademicTerm.findById(termId);
        if (!term) {
            return res.status(404).json({
                message: 'Academic term not found.',
                hint: 'Please verify the term ID provided.',
            });
        }
        const resolvedTermId = term._id.toString();

        // 4. Resolve Student's Schedule Assignment
        const assignment = await StudentSchedule.findOne({
            student: student._id,
            academicTerm: term._id,
        });

        if (!assignment) {
            return res.status(404).json({
                message: 'No schedule assigned for this student in the requested term.',
                hint: 'Please contact the scheduling office to have a template assigned.',
            });
        }

        // 5. Resolve Current Template
        const currentTemplate = await ScheduleTemplate.findById(assignment.template);
        if (!currentTemplate) {
            return serverError(res, new Error('Assigned schedule template is missing from the database.'), 'resolve the schedule template');
        }

        if (!currentTemplate.academicTerm || currentTemplate.academicTerm.toString() !== resolvedTermId) {
            return serverError(
                res,
                new Error(`Assigned template ${currentTemplate._id} does not belong to academic term ${resolvedTermId} of assignment ${assignment._id}.`),
                'verify the current schedule'
            );
        }

        const offeringPopulation = {
            path: 'courseOffering',
            populate: { path: 'course' }
        };

        // 6. Build Current Course-Code Set
        const currentEntries = await ScheduleTemplateOffering.find({ template: currentTemplate._id })
            .sort({ _id: 1 })
            .populate(offeringPopulation);

        const current = collectTemplateCourseCodes(currentEntries, resolvedTermId);
        if (current.problem) {
            return serverError(
                res,
                new Error(`Assigned template ${currentTemplate._id} cannot be used as a swap baseline: ${current.problem}.`),
                'verify the current schedule'
            );
        }
        const currentCodes = current.codes;

        // 7. Resolve Candidate Templates (same term, excluding the current one)
        const candidates = await ScheduleTemplate.find({
            academicTerm: term._id,
            _id: { $ne: currentTemplate._id },
        }).sort({ name: 1, _id: 1 });

        const entriesByTemplate = new Map();
        if (currentCodes.size > 0 && candidates.length > 0) {
            const candidateEntries = await ScheduleTemplateOffering.find({
                template: { $in: candidates.map(candidate => candidate._id) },
            })
                .sort({ _id: 1 })
                .populate(offeringPopulation);

            for (const entry of candidateEntries) {
                const key = entry.template.toString();
                if (!entriesByTemplate.has(key)) {
                    entriesByTemplate.set(key, []);
                }
                entriesByTemplate.get(key).push(entry);
            }
        }

        // 8. Keep Only Candidates With Exactly the Same Course-Code Set
        const eligibleDestinationGroups = [];
        if (currentCodes.size > 0) {
            for (const candidate of candidates) {
                const entries = entriesByTemplate.get(candidate._id.toString()) || [];
                const result = collectTemplateCourseCodes(entries, resolvedTermId);
                if (result.problem) {
                    console.warn(`Excluding template ${candidate._id} from swap destinations: ${result.problem}`);
                    continue;
                }

                const candidateCodes = result.codes;
                if (candidateCodes.size !== currentCodes.size) {
                    continue;
                }
                if (![...candidateCodes].every(code => currentCodes.has(code))) {
                    continue;
                }

                eligibleDestinationGroups.push({
                    templateId: candidate._id,
                    name: candidate.name,
                    description: candidate.description || '',
                    courseCodes: [...candidateCodes].sort(),
                });
            }
        }

        // 9. Build Response
        res.json({
            success: true,
            data: {
                student: {
                    studentId: student.studentId,
                    fullName: student.fullName,
                },
                academicTerm: {
                    termId: term._id,
                    name: term.name,
                },
                currentGroup: {
                    templateId: currentTemplate._id,
                    name: currentTemplate.name,
                    courseCodes: [...currentCodes].sort(),
                },
                eligibleDestinationGroups: eligibleDestinationGroups,
                count: eligibleDestinationGroups.length,
            }
        });

    } catch (error) {
        serverError(res, error, 'get swap destination groups');
    }
};

export const getMyProcessedSchedule = async (req, res) => {
    try {
        const { termId } = req.query;

        // 1. Authorization (the student always comes from the verified token, never from the request)
        if (!req.user || req.user.role !== ROLES.NORMAL_STUDENT) {
            return res.status(403).json({
                message: 'Only normal students can view and print a processed schedule.',
                hint: 'Sign in with your normal student account to open your schedule.',
            });
        }

        // 2. Validation
        if (!termId || !mongoose.isValidObjectId(termId)) {
            return res.status(400).json({
                message: 'A valid academic term ID is required as a query parameter.',
                hint: 'Please choose an academic term from the list and try again.',
            });
        }

        // 3. Resolve Student from the authenticated identity
        const student = await Student.findById(req.user.id);
        if (!student || student.type !== 'Normal') {
            return res.status(403).json({
                message: 'Your account is not linked to a normal student record.',
                hint: 'Please contact the scheduling office to have your student record corrected.',
            });
        }

        // 4. Resolve Academic Term
        const term = await AcademicTerm.findById(termId);
        if (!term) {
            return res.status(404).json({
                message: 'Academic term not found.',
                hint: 'Please choose an academic term from the list and try again.',
            });
        }
        const resolvedTermId = term._id.toString();

        // 5. Resolve Student's Schedule Assignment
        const assignment = await StudentSchedule.findOne({
            student: student._id,
            academicTerm: term._id,
        });

        if (!assignment) {
            return res.status(404).json({
                message: 'No schedule is assigned to you for the selected term.',
                hint: 'Please contact the scheduling office to have a template assigned.',
            });
        }

        // 6. Resolve Assigned Template
        const template = await ScheduleTemplate.findById(assignment.template);
        if (!template) {
            return serverError(res, new Error('Assigned schedule template is missing from the database.'), 'resolve the schedule template');
        }

        if (!template.academicTerm || template.academicTerm.toString() !== resolvedTermId) {
            return serverError(
                res,
                new Error(`Assigned template ${template._id} does not belong to academic term ${resolvedTermId} of assignment ${assignment._id}.`),
                'verify the processed schedule'
            );
        }

        // 7. Resolve Template Offerings
        const templateOfferings = await ScheduleTemplateOffering.find({ template: template._id })
            .sort({ _id: 1 })
            .populate({
                path: 'courseOffering',
                populate: { path: 'course' }
            });

        // 8. Build Registered Courses (once per course) and Flatten Schedule Slots
        const coursesByCode = new Map();
        const schedule = [];

        for (const entry of templateOfferings) {
            const offering = entry.courseOffering;
            let problem = null;
            if (!offering) {
                problem = `template offering ${entry._id} has a missing CourseOffering reference`;
            } else if (!offering.academicTerm || offering.academicTerm.toString() !== resolvedTermId) {
                problem = `offering ${offering._id} does not belong to academic term ${resolvedTermId}`;
            } else if (!offering.course) {
                problem = `offering ${offering._id} has a missing Course reference`;
            }

            if (problem) {
                return serverError(
                    res,
                    new Error(`Assigned template ${template._id} cannot be printed: ${problem}.`),
                    'verify the processed schedule'
                );
            }

            const course = offering.course;
            if (!coursesByCode.has(course.code)) {
                coursesByCode.set(course.code, {
                    courseCode: course.code,
                    courseName: course.name,
                    creditHours: course.creditHours,
                });
            }

            if (offering.scheduleSlots && Array.isArray(offering.scheduleSlots)) {
                for (const slot of offering.scheduleSlots) {
                    schedule.push({
                        courseCode: course.code,
                        courseName: course.name,
                        offeringId: offering._id,
                        day: slot.day,
                        period: slot.period,
                        startTime: slot.startTime,
                        endTime: slot.endTime,
                        location: slot.location,
                        type: slot.type,
                    });
                }
            }
        }

        const registeredCourses = [...coursesByCode.values()]
            .sort((a, b) => a.courseCode.localeCompare(b.courseCode));
        const totalCreditHours = registeredCourses
            .reduce((total, course) => total + (course.creditHours || 0), 0);

        // 9. Deterministic Sorting (same order as the weekly schedule view)
        const dayOrder = {
            'Saturday': 1,
            'Sunday': 2,
            'Monday': 3,
            'Tuesday': 4,
            'Wednesday': 5,
            'Thursday': 6
        };

        schedule.sort((a, b) => {
            const dayDiff = (dayOrder[a.day] || 99) - (dayOrder[b.day] || 99);
            if (dayDiff !== 0) return dayDiff;

            const periodDiff = a.period - b.period;
            if (periodDiff !== 0) return periodDiff;

            return a.courseCode.localeCompare(b.courseCode);
        });

        // 10. Build Response
        res.json({
            success: true,
            data: {
                student: {
                    studentId: student.studentId,
                    fullName: student.fullName,
                    major: student.major,
                    semester: student.semester,
                },
                academicTerm: {
                    termId: term._id,
                    name: term.name,
                },
                group: {
                    templateId: template._id,
                    name: template.name,
                },
                registeredCourses: registeredCourses,
                totalCreditHours: totalCreditHours,
                schedule: schedule,
            }
        });

    } catch (error) {
        serverError(res, error, 'get your processed schedule');
    }
};
