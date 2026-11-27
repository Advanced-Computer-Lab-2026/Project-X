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
import CourseOffering from '../models/CourseOffering.js';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import { mandatoryCourseRecords } from '../services/mandatoryRemoval.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import { ROLES, ACCOUNT_STATUS } from '../constants/identity.js';
import { isDeadlinePassed } from '../services/schedulingRules.js';
import { deriveTermWorkflows } from '../services/advisingStatus.js';

const STUDENT_ID_FORMAT = /^\d{2}-\d{4,5}$/;
const ADVISOR_FIELDS = 'fullName email accountStatus';
const MAX_PREFERENCES = 20;
const MAX_PREFERENCE_LENGTH = 200;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalizeCode = (code = '') => String(code).replace(/\s+/g, '').toUpperCase();
const curriculumCreditHours = (course, catalogCourse) => {
    const explicitCredits = Number(course?.creditHours ?? catalogCourse?.creditHours);
    if (Number.isFinite(explicitCredits) && explicitCredits > 0) return explicitCredits;
    const workbookTotalHours = Number(catalogCourse?.contactHours?.total ?? course?.contactHours?.total);
    return Number.isFinite(workbookTotalHours) && workbookTotalHours > 0 ? workbookTotalHours : null;
};
const loadCourseCreditLookup = async (codes) => {
    const searchCodes = [...new Set(codes.flatMap(code => [String(code || ''), normalizeCode(code)]).filter(Boolean).map(code => code.toUpperCase()))];
    if (!searchCodes.length) return new Map();
    const courses = await Course.find({ code: { $in: searchCodes } }).select('code creditHours contactHours').lean();
    return new Map(courses.map(course => [normalizeCode(course.code), course]));
};

// Same error shape as the rest of the API, so the client can show the hint.
const fail = (res, status, code, message, hint) => res.status(status).json({ success: false, error: { code, message, hint } });

const serverError = (res, error, action) => {
    console.error(`Error while trying to ${action}: ${error.message}`);
    fail(res, 500, 'SERVER_ERROR',
        `Something went wrong on the server and we could not ${action}.`,
        'Please try again in a moment. If it keeps happening, check that the server is connected to MongoDB.');
};

// Accepts the MongoDB _id, the student ID (for example 64-12345), or the GUC email.
export const findAdvisingStudent = async (idParam, normalStudent = false) => {
    const id = String(idParam).trim();
    let filter;
    if (STUDENT_ID_FORMAT.test(id)) filter = { studentId: id };
    else if (id.includes('@')) filter = { email: id.toLowerCase() };
    else if (mongoose.isValidObjectId(id)) filter = { _id: id };
    else {
        return {
            status: 400,
            code: 'INVALID_STUDENT_ID',
            message: `"${id}" is not a valid student identifier.`,
            hint: 'Use the student ID in the XX-XXXXX format (for example 64-12345) or the record id returned by the list.',
        };
    }

    const student = await Student.findOne({ ...filter, type: normalStudent ? 'Normal' : 'Advising' }).populate('advisor', ADVISOR_FIELDS).lean();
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

// Resolves a student's currently enrolled courses from their latest assigned schedule template.
export const fetchCurrentCourses = async (studentId, studentView = false, studentType = 'Advising', termId = '') => {
    const now = new Date();
    const activeTerm = termId ? { _id: termId } : await AcademicTerm.findOne({
        termStart: { $lte: now },
        termEnd: { $gte: now },
    }).sort({ createdAt: -1 }).lean();

    let schedule = null;
    if (activeTerm) {
        schedule = await StudentSchedule.findOne({
            student: studentId,
            academicTerm: activeTerm._id,
        }).lean();
    }
    if (!schedule && !termId) {
        schedule = await StudentSchedule.findOne({ student: studentId }).sort({ createdAt: -1 }).lean();
    }
    if (!schedule) return [];
    if (studentView && (!schedule.complete || schedule.validationIssues?.length || !['Ready for Student Review', 'Processed'].includes(schedule.status))) return [];
    if (studentView && studentType === 'Normal' && schedule.status !== 'Processed') return [];
    if (schedule.courses?.length) {
        const missingCredits = schedule.courses.filter(course => !(Number(course.creditHours) > 0));
        const catalogByCode = await loadCourseCreditLookup(missingCredits.map(course => course.courseCode));
        return schedule.courses.map(course => ({
            _id: course.offeringId,
            courseCode: course.courseCode,
            courseName: course.courseName,
            creditHours: curriculumCreditHours(course, catalogByCode.get(normalizeCode(course.courseCode))),
            academicTerm: schedule.academicTerm,
            slots: course.slots || [],
        })).sort((a, b) => a.courseCode.localeCompare(b.courseCode));
    }
    if (!schedule.template) return [];

    // 1. Check the join model (ScheduleTemplateOffering) for linked CourseOfferings
    const templateLinks = await ScheduleTemplateOffering.find({
        $or: [{ template: schedule.template }, { scheduleTemplate: schedule.template }],
    }).lean();

    const offeringIds = new Set();
    const directCourseIds = new Set();

    for (const link of templateLinks) {
        const offId = link.courseOffering || link.offering;
        if (offId) offeringIds.add(String(offId));
        if (link.course) directCourseIds.add(String(link.course));
    }

    // 2. Fallback: Check if ScheduleTemplate embeds offerings or course references directly
    if (offeringIds.size === 0 && directCourseIds.size === 0) {
        const templateDoc = await ScheduleTemplate.findById(schedule.template).lean();
        if (templateDoc) {
            const embedded = templateDoc.offerings || templateDoc.courseOfferings || templateDoc.slots || [];
            for (const item of embedded) {
                const rawId = item?.courseOffering || item?.offering || item?._id || item;
                if (rawId && mongoose.isValidObjectId(rawId)) offeringIds.add(String(rawId));
                if (item?.course && mongoose.isValidObjectId(item.course)) directCourseIds.add(String(item.course));
            }
        }
    }

    if (offeringIds.size > 0) {
        const offerings = await CourseOffering.find({ _id: { $in: [...offeringIds] } }).select('course scheduleSlots').lean();
        for (const off of offerings) {
            if (off.course) directCourseIds.add(String(off.course));
        }
        schedule.assignedSlots = new Map(offerings.map(off => [String(off.course), (off.scheduleSlots || []).filter(slot => templateLinks.some(link => String(link.courseOffering || link.offering) === String(off._id) && link.slotIds?.some(id => String(id) === String(slot._id))))]));
    }

    if (directCourseIds.size === 0) return [];

    const courses = await Course.find({ _id: { $in: [...directCourseIds] } })
        .select('code name creditHours contactHours')
        .sort({ code: 1 })
        .lean();

    return courses.map((course) => ({
        _id: course._id,
        courseCode: course.code,
        courseName: course.name,
        creditHours: curriculumCreditHours(course, course),
        academicTerm: schedule.academicTerm,
        slots: schedule.assignedSlots?.get(String(course._id)) || [],
    }));
};

// Attaches FR-54 academic history (completedHours and courseRecord) onto a lean student object.
// Normalizes course codes (e.g. "CSEN 702" -> "CSEN702") so CourseRecord and Course always match
// Attaches FR-54 academic history (completedHours and courseRecord) onto a lean student object.
// Attaches FR-54 academic history and FR-57 available tutorial groups onto a lean student object.
// GUC curriculum semesters alternate: odd semesters run in Winter, even ones in Spring.
// Used only when the catalogue has no explicit offeringSeason for the course.
export const placementSeason = (course, major) => {
    const placement = (course.curriculumPlacements || []).find((p) => p.scope === major)
        || (course.curriculumPlacements || []).find((p) => p.scope === 'Common');
    if (!placement?.semester) return null;
    return placement.semester % 2 === 1 ? 'Winter' : 'Spring';
};

const attachAcademicHistory = async (student, studentView = false, termId = '') => {
    const majorPatterns = [student.major, student.faculty]
        .filter(Boolean)
        .map((v) => new RegExp(`^${escapeRegex(v.trim())}$`, 'i'));

    const [completedCourses, currentCourses, catalogCourses, offerings, approvedRemovals] = await Promise.all([
        CourseRecord.find({
            student: student._id,
            status: 'passed',
        }).select('courseCode courseName creditHours grade').sort({ courseCode: 1 }).lean(),
        fetchCurrentCourses(student._id, studentView, student.type, termId),
        // Catalogue courses imported from the curriculum workbook keep their major in
        // curriculumPlacements (Common / CS / DMET) rather than the legacy `major` field.
        Course.find({ $or: [
            { major: { $in: majorPatterns } },
            { 'curriculumPlacements.scope': { $in: ['Common', student.major].filter(Boolean) } },
        ] }).lean(),
        CourseOffering.find({ status: 'Open' }).select('scheduleSlots eligibleMajors').lean(),
        AdvisingRequest.find({ student: student._id, requestType: 'Mandatory Course Removal', status: 'Approved' })
            .select('courseCode reasonCategory responseNote respondedAt academicTerm').populate('academicTerm', 'name').sort({ respondedAt: -1 }).lean(),
    ]);

    const completedHours = completedCourses.reduce((sum, course) => sum + course.creditHours, 0);
    const excludedCodes = new Set([
        ...completedCourses.map((c) => normalizeCode(c.courseCode)),
        ...currentCourses.map((c) => normalizeCode(c.courseCode)),
    ]);

    const remaining = catalogCourses
        .filter((course) => !excludedCodes.has(normalizeCode(course.code)))
        .map((course) => ({
            _id: course._id,
            courseCode: course.code,
            courseName: course.name,
            creditHours: curriculumCreditHours(course),
            prerequisites: course.prerequisites,
            offeringSeason: course.offeringSeason || placementSeason(course, student.major),
            mandatoryRemoval: approvedRemovals.find(item => normalizeCode(item.courseCode) === normalizeCode(course.code)) || null,
        }))
        .sort((a, b) => a.courseCode.localeCompare(b.courseCode));

    // Extract distinct tutorial/lab groups from open course offerings
    const groupSet = new Set();
    for (const off of offerings) {
        for (const slot of off.scheduleSlots || []) {
            if (slot.group && slot.group !== 'All') {
                groupSet.add(slot.group.trim());
            }
        }
    }
    const availableGroups = groupSet.size > 0
        ? [...groupSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        : ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];

    student.completedHours = completedHours;
    student.availableGroups = availableGroups;
    student.registeredCreditHoursKnown = currentCourses.every(course => Number.isFinite(course.creditHours) && course.creditHours > 0);
    student.totalRegisteredCreditHours = student.registeredCreditHoursKnown ? currentCourses.reduce((sum, course) => sum + course.creditHours, 0) : null;
    student.courseRecord = {
        completed: completedCourses,
        current: currentCourses,
        remaining,
    };
    return student;
};

// GET /api/advising-students
export const getAdvisingStudents = async (req, res) => {
    try {
        const { q, advisor, major, advisingReason, workflowStatus, pendingRequestType, academicTermId } = req.query;
        const filter = { type: 'Advising' };

        // Schedules are per term, so the workflow status and blocking step are calculated for the chosen term.
        if (academicTermId === undefined || academicTermId === '') {
            return fail(res, 400, 'ACADEMIC_TERM_REQUIRED', 'Choose an academic term first.',
                'Pick a term in the "Academic term" selector; the schedule status is shown for that term.');
        }
        if (typeof academicTermId !== 'string' || !mongoose.isValidObjectId(academicTermId)) {
            return fail(res, 400, 'INVALID_ACADEMIC_TERM_ID', 'The academic term id is not valid.',
                'Pick a term from the term list instead of typing its id.');
        }
        if (!(await AcademicTerm.exists({ _id: academicTermId }))) {
            return fail(res, 404, 'ACADEMIC_TERM_NOT_FOUND', 'The selected academic term does not exist.',
                'Refresh the page and choose a term from the list.');
        }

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
            // The workflow status is calculated, so it is filtered after the calculation below.
            if (name !== 'workflowStatus') filter[name] = value;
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

        const matching = await Student.find(filter).populate('advisor', ADVISOR_FIELDS).lean();
        const workflows = await deriveTermWorkflows(matching, academicTermId);
        const students = matching
            .map((student) => {
                const derived = workflows.get(String(student._id));
                return {
                    ...student,
                    workflowStatus: derived.workflowStatus,
                    blockingStep: derived.blockingStep,
                    blockingReasons: derived.blockingReasons || [],
                    // Last workflow update in this term; null when the student has no schedule in it.
                    updatedAt: derived.updatedAt || null,
                };
            })
            .filter(student => !workflowStatus || student.workflowStatus === workflowStatus)
            // Latest update first; students without a schedule in the term go last, by name.
            .sort((a, b) => (b.updatedAt ? new Date(b.updatedAt) : 0) - (a.updatedAt ? new Date(a.updatedAt) : 0)
                || a.fullName.localeCompare(b.fullName));

        res.json({ count: students.length, total: students.length, students });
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
        const { student, status, code, message, hint } = await findAdvisingStudent(req.params.id, req.user?.role === 'NORMAL_STUDENT');
        if (!student) return fail(res, status, code, message, hint);

        const termId = req.query?.termId || '';
        if (termId && (!mongoose.isValidObjectId(termId) || !await AcademicTerm.exists({ _id: termId }))) return fail(res, 400, 'INVALID_TERM', 'Choose an available academic term.', 'Refresh the terms and select one from the list.');
        await attachAcademicHistory(student, ['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(req.user?.role), termId);

        res.json({ student });
    } catch (error) {
        serverError(res, error, 'load the advising details');
    }
};

// GET /api/advising-students/:id/mandatory-candidates
export const getMandatoryCandidates = async (req, res) => {
    try {
        const { student, status, code, message, hint } = await findAdvisingStudent(req.params.id, req.user?.role === 'NORMAL_STUDENT');
        if (!student) return fail(res, status, code, message, hint);

        const records = await CourseRecord.find({ student: student._id }).lean();
        const candidates = mandatoryCourseRecords(records).sort((a, b) => (a.semester || 0) - (b.semester || 0) || a.courseCode.localeCompare(b.courseCode));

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
        const { student, status, code, message, hint } = await findAdvisingStudent(req.params.id, req.user?.role === 'NORMAL_STUDENT');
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

// PUT /api/advising-students/:id/preferences and /me/preferences
export const updatePreferences = async (req, res) => {
    try {
        const { student, status, code, message, hint } = await findAdvisingStudent(req.params.id, req.user?.role === 'NORMAL_STUDENT');
        if (!student) return fail(res, status, code, message, hint);

        // FR57: Enforce advising deadline
        const now = new Date();
        const activeTerm = await AcademicTerm.findOne({
            termStart: { $lte: now },
            termEnd: { $gte: now }
        }).sort({ createdAt: -1 });

        // Fallback to the latest term if we are currently outside any active term brackets
        const latestTerm = activeTerm || await AcademicTerm.findOne().sort({ createdAt: -1 });

        if (latestTerm && isDeadlinePassed(latestTerm.advisingDeadline, now)) {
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
        ).populate('advisor', ADVISOR_FIELDS).lean();

        await attachAcademicHistory(updatedStudent, ['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(req.user?.role));

        res.json({
            student: updatedStudent,
            preferences: updatedStudent.preferences,
            preferencesUpdatedAt: updatedStudent.preferencesUpdatedAt,
        });
    } catch (error) {
        serverError(res, error, 'update scheduling preferences');
    }
};
