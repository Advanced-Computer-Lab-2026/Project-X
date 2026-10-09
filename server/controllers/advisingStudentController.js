import mongoose from 'mongoose';
import Student, {
    MAJORS,
    ADVISING_REASONS,
    WORKFLOW_STATUSES,
    PENDING_REQUEST_TYPES,
    PREFERENCE_CATEGORIES,
} from '../models/Student.js';
import User from '../models/User.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { ROLES, ACCOUNT_STATUS } from '../constants/identity.js';

const STUDENT_ID_FORMAT = /^\d{2}-\d{4,5}$/;
const ADVISOR_FIELDS = 'fullName email accountStatus';
const MAX_PREFERENCES = 20;
const MAX_PREFERENCE_LENGTH = 200;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Same error shape as the rest of the API, so the client can show the hint.
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });

const serverError = (res, error, action) => {
    console.error(`Error while trying to ${action}: ${error.message}`);
    fail(res, 500, 'SERVER_ERROR',
        `Something went wrong on the server and we could not ${action}.`,
        'Please try again in a moment. If it keeps happening, check that the server is connected to MongoDB.');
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
            code: 'INVALID_STUDENT_ID',
            message: `"${id}" is not a valid student identifier.`,
            hint: 'Use the student ID in the XX-XXXXX format (for example 64-12345) or the record id returned by the list.',
        };
    }

    const student = await Student.findOne({ ...filter, type: 'Advising' }).populate('advisor', ADVISOR_FIELDS).lean();
    if (!student) {
        return {
            status: 404,
            code: 'ADVISING_STUDENT_NOT_FOUND',
            message: `No advising student was found for "${id}".`,
            hint: 'Check the student ID, or go back to the advising students list and open the student from there.',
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
                return fail(res, 400, 'INVALID_FILTER',
                    `"${value}" is not a valid value for the ${name} filter.`,
                    `Use one of: ${allowed.join(', ')}.`);
            }
            filter[name] = value;
        }

        if (advisor !== undefined && advisor !== '') {
            if (advisor === 'unassigned') filter.advisor = null;
            else if (typeof advisor === 'string' && mongoose.isValidObjectId(advisor)) filter.advisor = advisor;
            else {
                return fail(res, 400, 'INVALID_FILTER',
                    `"${advisor}" is not a valid value for the advisor filter.`,
                    'Use an advisor id from /api/advising-students/filters, or "unassigned".');
            }
        }

        if (q !== undefined && typeof q !== 'string') {
            return fail(res, 400, 'INVALID_SEARCH',
                'The search text is not valid.',
                'Send a single q value containing a student ID, full name or GUC email.');
        }
        const terms = (q || '').trim();
        if (terms) {
            const pattern = new RegExp(escapeRegex(terms), 'i');
            filter.$or = [{ studentId: pattern }, { fullName: pattern }, { email: pattern }];
        }

        const [students, total] = await Promise.all([
            Student.find(filter).populate('advisor', ADVISOR_FIELDS).sort({ updatedAt: -1 }).lean(),
            Student.countDocuments(filter),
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

// GET /api/advising-students/:id (staff) and /me (the signed-in advising student)
export const getAdvisingStudentById = async (req, res) => {
    try {
        const { student, status, code, message, hint } = await findAdvisingStudent(req.params.id);
        if (!student) return fail(res, status, code, message, hint);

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
        const { student, status, code, message, hint } = await findAdvisingStudent(req.params.id);
        if (!student) return fail(res, status, code, message, hint);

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

// GET /api/advising-students/:id/transcript (staff) and /me/transcript
export const getTranscript = async (req, res) => {
    try {
        const { student, status, code, message, hint } = await findAdvisingStudent(req.params.id);
        if (!student) return fail(res, status, code, message, hint);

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

// PUT /api/advising-students/me/preferences
export const updatePreferences = async (req, res) => {
    try {
        const { student, status, code, message, hint } = await findAdvisingStudent(req.params.id);
        if (!student) return fail(res, status, code, message, hint);

        // FR57: Enforce advising deadline
        const now = new Date();
        const activeTerm = await AcademicTerm.findOne({
            termStart: { $lte: now },
            termEnd: { $gte: now }
        }).sort({ createdAt: -1 });

        // Fallback to the latest term if we are currently outside any active term brackets
        const latestTerm = activeTerm || await AcademicTerm.findOne().sort({ createdAt: -1 });

        if (latestTerm && now > latestTerm.advisingDeadline) {
            return fail(res, 400, 'ADVISING_DEADLINE_PASSED',
                'The advising deadline has passed, so preferences can no longer be changed.',
                `The deadline for ${latestTerm.name} was ${latestTerm.advisingDeadline.toDateString()}. Contact your advisor if you still need a change.`);
        }

        const preferences = req.body?.preferences;
        if (!Array.isArray(preferences)) {
            return fail(res, 400, 'INVALID_PREFERENCES',
                'The preferences could not be read.',
                'Send the preferences as a list, ordered from highest to lowest priority.');
        }
        if (preferences.length > MAX_PREFERENCES) {
            return fail(res, 400, 'TOO_MANY_PREFERENCES',
                `You can save at most ${MAX_PREFERENCES} preferences.`,
                'Remove the preferences that matter least, then save again.');
        }

        // Apply implicit ranking based on array order
        const rankedPreferences = [];
        for (const [index, preference] of preferences.entries()) {
            const category = preference?.category;
            const value = typeof preference?.value === 'string' ? preference.value.trim() : '';
            if (!PREFERENCE_CATEGORIES.includes(category)) {
                return fail(res, 400, 'INVALID_PREFERENCE',
                    `Preference ${index + 1} has a category that is not allowed.`,
                    `Use one of: ${PREFERENCE_CATEGORIES.join(', ')}.`);
            }
            if (!value) {
                return fail(res, 400, 'INVALID_PREFERENCE',
                    `Preference ${index + 1} (${category}) has no detail.`,
                    'Fill in the detail, or remove that preference, then save again.');
            }
            if (value.length > MAX_PREFERENCE_LENGTH) {
                return fail(res, 400, 'INVALID_PREFERENCE',
                    `Preference ${index + 1} (${category}) is too long.`,
                    `Keep each detail to ${MAX_PREFERENCE_LENGTH} characters or fewer.`);
            }
            rankedPreferences.push({ category, value, priority: index + 1 });
        }

        const updatedStudent = await Student.findByIdAndUpdate(
            student._id,
            {
                $set: {
                    preferences: rankedPreferences,
                    preferencesUpdatedAt: new Date()
                }
            },
            { new: true, runValidators: true }
        ).select('preferences preferencesUpdatedAt').lean();

        res.json({ preferences: updatedStudent.preferences, preferencesUpdatedAt: updatedStudent.preferencesUpdatedAt });
    } catch (error) {
        serverError(res, error, 'update scheduling preferences');
    }
};
