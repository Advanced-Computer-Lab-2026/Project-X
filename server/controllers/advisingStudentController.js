import mongoose from 'mongoose';
import Student, {
    MAJORS,
    ADVISING_REASONS,
    WORKFLOW_STATUSES,
    PENDING_REQUEST_TYPES,
} from '../models/Student.js';
import User from '../models/User.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';             
import AcademicTerm from '../models/AcademicTerm.js'; 
import { ROLES, ACCOUNT_STATUS } from '../constants/identity.js';

const STUDENT_ID_FORMAT = /^\d{2}-\d{4,5}$/;
const ADVISOR_FIELDS = 'fullName email accountStatus';

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const serverError = (res, error, action) => {
    console.error(`Error while trying to ${action}: ${error.message}`);
    res.status(500).json({
        message: `Something went wrong on the server and we could not ${action}.`,
        hint: 'Please try again in a moment. If it keeps happening, check that the server is connected to MongoDB.',
    });
};

// Accepts either the MongoDB _id or the student ID (for example 64-12345).
const findAdvisingStudent = async (idParam) => {
    const id = String(idParam).trim();
    let filter;
    if (STUDENT_ID_FORMAT.test(id)) filter = { studentId: id };
    else if (mongoose.isValidObjectId(id)) filter = { _id: id };
    else {
        return {
            status: 400,
            body: {
                message: `"${id}" is not a valid student identifier.`,
                hint: 'Use the student ID in the XX-XXXXX format (for example 64-12345) or the record id returned by the list.',
            },
        };
    }

    const student = await Student.findOne({ ...filter, type: 'Advising' }).populate('advisor', ADVISOR_FIELDS).lean();
    if (!student) {
        return {
            status: 404,
            body: {
                message: `No advising student was found for "${id}".`,
                hint: 'Check the student ID, or go back to the advising students list and open the student from there.',
            },
        };
    }
    return { student };
};

// GET /api/advising-students
export const getAdvisingStudents = async (req, res) => {
    try {
        const { q, advisor, major, advisingReason, workflowStatus, pendingRequestType } = req.query;
        const filter = { type: 'Advising' };

        const enumFilters = [
            ['major', major, MAJORS],
            ['advisingReason', advisingReason, ADVISING_REASONS],
            ['workflowStatus', workflowStatus, WORKFLOW_STATUSES],
            ['pendingRequestType', pendingRequestType, PENDING_REQUEST_TYPES],
        ];
        for (const [name, value, allowed] of enumFilters) {
            if (value === undefined || value === '') continue;
            if (typeof value !== 'string' || !allowed.includes(value)) {
                return res.status(400).json({
                    message: `"${value}" is not a valid value for the ${name} filter.`,
                    hint: `Use one of: ${allowed.join(', ')}.`,
                });
            }
            filter[name] = value;
        }

        if (advisor !== undefined && advisor !== '') {
            if (advisor === 'unassigned') filter.advisor = null;
            else if (typeof advisor === 'string' && mongoose.isValidObjectId(advisor)) filter.advisor = advisor;
            else {
                return res.status(400).json({
                    message: `"${advisor}" is not a valid value for the advisor filter.`,
                    hint: 'Use an advisor id from /api/advising-students/filters, or "unassigned".',
                });
            }
        }

        if (q !== undefined && typeof q !== 'string') {
            return res.status(400).json({
                message: 'The search text is not valid.',
                hint: 'Send a single q value containing a student ID, full name or GUC email.',
            });
        }
        const terms = (q || '').trim();
        if (terms) {
            const pattern = new RegExp(escapeRegex(terms), 'i');
            filter.$or = [{ studentId: pattern }, { fullName: pattern }, { email: pattern }];
        }

        const [students, total] = await Promise.all([
            Student.find(filter).populate('advisor', ADVISOR_FIELDS).sort({ updatedAt: -1 }).lean(),
            Student.countDocuments({ type: 'Advising' }),
        ]);

        res.json({ count: students.length, total, students });
    } catch (error) {
        serverError(res, error, 'load the advising students');
    }
};

// GET /api/advising-students/filters
export const getAdvisingStudentFilters = async (req, res) => {
    try {
        const advisors = await User.find({ role: ROLES.ADVISOR, accountStatus: ACCOUNT_STATUS.ACTIVE }).select('fullName email').sort({ fullName: 1 }).lean();
        res.json({
            advisors,
            majors: MAJORS,
            advisingReasons: ADVISING_REASONS,
            workflowStatuses: WORKFLOW_STATUSES,
            pendingRequestTypes: PENDING_REQUEST_TYPES,
        });
    } catch (error) {
        serverError(res, error, 'load the filter options');
    }
};

// GET /api/advising-students/:id
// GET /api/advising-students/:id
export const getAdvisingStudentById = async (req, res) => {
    try {
        const { student, status, body } = await findAdvisingStudent(req.params.id);
        if (!student) return res.status(status).json(body);

        // Fetch completed courses
        const completedCourses = await CourseRecord.find({
            student: student._id,
            status: 'passed'
        }).select('courseCode courseName creditHours grade').sort({ courseCode: 1 }).lean();

        const completedHours = completedCourses.reduce((sum, course) => sum + course.creditHours, 0);
        const completedCodes = completedCourses.map(c => c.courseCode);

        // FR54: Fetch Remaining Courses from the Course Catalogue
        // We find courses belonging to the student's major that they haven't passed yet
        const catalogCourses = await Course.find({ major: student.major }).lean();
        
        const remaining = catalogCourses
            .filter(course => !completedCodes.includes(course.code))
            .map(course => ({
                courseCode: course.code,
                courseName: course.name,
                creditHours: course.creditHours,
                prerequisites: course.prerequisites,
                offeringSeason: course.offeringSeason
            }))
            .sort((a, b) => a.courseCode.localeCompare(b.courseCode));

        student.completedHours = completedHours;
        student.courseRecord = {
            completed: completedCourses,
            current: [], // Requires a future Enrollment/Schedule model to track active slots
            remaining: remaining 
        };

        res.json({ student });
    } catch (error) {
        serverError(res, error, 'load the advising details');
    }
};

// GET /api/advising-students/:id/mandatory-candidates
export const getMandatoryCandidates = async (req, res) => {
    try {
        const { student, status, body } = await findAdvisingStudent(req.params.id);
        if (!student) return res.status(status).json(body);

        const candidates = await CourseRecord.find({
            student: student._id,
            status: { $in: ['failed', 'unattended'] },
            removalApproved: { $ne: true },
        })
            .select('courseCode courseName creditHours semester academicYear term status grade')
            .sort({ semester: 1, courseCode: 1 })
            .lean();

        res.json({
            student: { _id: student._id, studentId: student.studentId, fullName: student.fullName },
            count: candidates.length,
            totalCreditHours: candidates.reduce((sum, course) => sum + course.creditHours, 0),
            candidates,
        });
    } catch (error) {
        serverError(res, error, 'load the mandatory course candidates');
    }
};
export const getTranscript = async (req, res) => {
    try {
        const { student, status, body } = await findAdvisingStudent(req.params.id);
        if (!student) return res.status(status).json(body);

        // Fetch all course records for the student and sort by latest academic year
        const records = await CourseRecord.find({ student: student._id })
            .select('courseCode courseName creditHours semester academicYear term status grade')
            .sort({ academicYear: -1, term: 1, courseCode: 1 })
            .lean();

        // Extract unique attended years, preserving the descending order
        const years = [...new Set(records.map(r => r.academicYear))];

        res.json({
            student: { _id: student._id, studentId: student.studentId, fullName: student.fullName },
            years,
            records,
        });
    } catch (error) {
        serverError(res, error, 'load the student transcript');
    }
};
// PUT /api/advising-students/:id/preferences
export const updatePreferences = async (req, res) => {
    try {
        const { student, status, body } = await findAdvisingStudent(req.params.id);
        if (!student) return res.status(status).json(body);

        // FR57: Enforce advising deadline
        const now = new Date();
        const activeTerm = await AcademicTerm.findOne({
            termStart: { $lte: now },
            termEnd: { $gte: now }
        }).sort({ createdAt: -1 });

        // Fallback to the latest term if we are currently outside any active term brackets
        const latestTerm = activeTerm || await AcademicTerm.findOne().sort({ createdAt: -1 });

        if (latestTerm && now > latestTerm.advisingDeadline) {
            return res.status(400).json({
                message: "The advising deadline has passed.",
                hint: `The deadline for this term was ${latestTerm.advisingDeadline.toDateString()}.`
            });
        }

        const { preferences } = req.body;
        if (!Array.isArray(preferences)) {
            return res.status(400).json({ message: "Preferences must be an array." });
        }

        // Apply implicit ranking based on array order
        const rankedPreferences = preferences.map((p, index) => ({
            category: p.category,
            value: p.value,
            priority: index + 1
        }));

        const updatedStudent = await Student.findByIdAndUpdate(
            student._id,
            {
                $set: {
                    preferences: rankedPreferences,
                    preferencesUpdatedAt: new Date()
                }
            },
            { new: true }
        ).populate('advisor', ADVISOR_FIELDS).lean();

        res.json({ student: updatedStudent });
    } catch (error) {
        serverError(res, error, 'update scheduling preferences');
    }
};