// Seeds the data the advising-students module needs: 5 advisors, 10 advising
// students and their course records.
//
//   node seed/seedAdvising.js            adds whatever is missing, never changes existing documents
//   node seed/seedAdvising.js --refresh  also resets the seeded documents to the values below
//
// Safe to rerun: documents are matched by email / student ID / course attempt, so nothing is duplicated.
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Student from '../models/Student.js';
import CourseRecord from '../models/CourseRecord.js';
import { ROLES, ACCOUNT_STATUS } from '../constants/identity.js';
import { hashPassword } from '../utils/password.js';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const refresh = process.argv.includes('--refresh');
const writeOperator = refresh ? '$set' : '$setOnInsert';
const advisors = [
    { fullName: 'Dr. Noura Hassan', email: 'noura.hassan@guc.edu.eg', advisingStatus: 'ACTIVE' },
    { fullName: 'Dr. Salma Adel', email: 'salma.adel@guc.edu.eg', advisingStatus: 'ACTIVE' },
    { fullName: 'Dr. Karim Mansour', email: 'karim.mansour@guc.edu.eg', advisingStatus: 'ACTIVE' },
    { fullName: 'Dr. Mariam Zaki', email: 'mariam.zaki@guc.edu.eg', advisingStatus: 'ACTIVE' },
    { fullName: 'Dr. Ahmed El-Sayed', email: 'ahmed.elsayed@guc.edu.eg', advisingStatus: 'ACTIVE' },
    // Existing staff account that is not yet a member of the advising system.
    // Coordinators can use it to exercise FR-11 without creating accounts in the UI.
    { fullName: 'Dr. Hadeer Sameh', email: 'hadeer.sameh@guc.edu.eg', advisingStatus: 'REMOVED' },
];

// Code: [name, credit hours, curriculum semester]. Taken from the MET and DMET curriculum sheet.
const courses = {
    'CSEN 102': ['Introduction to Computer Science', 6, 1],
    'MATH 103': ['Maths', 8, 1],
    'PHYS 101': ['Physics', 5, 1],
    'MATH 203': ['Mathematics I', 8, 2],
    'PHYS 202': ['Physics II', 5, 2],
    'CSEN 202': ['Introduction to Computer Programming', 6, 2],
    'ELCT 201': ['Digital Logic Design', 4, 2],
    'DE 202': ['German 2', 4, 2],
    'MATH 301': ['Mathematics III', 8, 3],
    'ELCT 301': ['Electric Circuits I', 6, 3],
    'CSEN 301': ['Data Structures and Algorithms', 6, 3],
    'MATH 401': ['Mathematics IV Probability and Statistics', 4, 4],
    'CSEN 403': ['Concepts of Programming Languages', 4, 4],
    'CSIS 402': ['Computer Organization and System Programming', 4, 4],
    'CSEN 401': ['Computer Programming Lab', 4, 4],
    'ELCT 401': ['Electric Circuits II', 6, 4],
    'COMM 401': ['Signal and System Theory', 6, 4],
    'RPW 401': ['Research Paper Writing', 2, 4],
    'MATH 501': ['Mathematics V (Discrete Math)', 4, 5],
    'DMET 501': ['Introduction to Media Engineering', 4, 5],
    'CSEN 501': ['Data Base I', 6, 5],
    'CSEN 503': ['Introduction to Communication Networks', 4, 5],
    'CSEN 502': ['Theory of Computation', 6, 5],
    'DMET 502': ['Computer Graphics', 6, 5],
    'CSEN 601': ['Computer System Architecture', 6, 6],
    'CSEN 602': ['Operating Systems', 4, 6],
    'CSEN 603': ['Software Engineering', 4, 6],
};

// Course records are [code, status, grade, academic year, term, removalApproved?].
// GPA uses the GUC scale, where probation is 3.70 or above.
const students = [
    {
        studentId: '64-12345', fullName: 'Mira Salim', email: 'mira.salim@student.guc.edu.eg', major: 'CS', semester: 6,
        standing: 'Probation', gpa: 3.82, advisor: 'noura.hassan@guc.edu.eg', advisingReason: 'Probation',
        workflowStatus: 'Draft', blockingStep: 'Advisor review', pendingRequestType: 'None', updatedAt: '2026-10-02T10:42:00',
        records: [
            ['CSEN 102', 'passed', 'C+', '2023-2024', 'Winter'],
            ['CSEN 202', 'passed', 'C', '2023-2024', 'Spring'],
            ['MATH 301', 'failed', 'F', '2024-2025', 'Winter'],
            ['CSEN 301', 'failed', 'F', '2024-2025', 'Winter'],
            ['CSEN 403', 'unattended', null, '2024-2025', 'Spring'],
            ['CSEN 501', 'passed', 'D+', '2025-2026', 'Winter'],
        ],
    },
    {
        studentId: '62-04291', fullName: 'Laila Nabil', email: 'l.nabil@student.guc.edu.eg', major: 'CS', semester: 5,
        standing: 'Probation', gpa: 4.05, active: false, advisor: 'salma.adel@guc.edu.eg', advisingReason: 'Probation',
        workflowStatus: 'Not Started', blockingStep: 'Student preferences', pendingRequestType: 'None', updatedAt: '2026-09-30T09:15:00',
        records: [
            ['MATH 103', 'passed', 'D', '2021-2022', 'Winter'],
            ['MATH 203', 'failed', 'F', '2021-2022', 'Spring'],
            ['PHYS 202', 'failed', 'F', '2021-2022', 'Spring'],
            ['ELCT 301', 'failed', 'F', '2022-2023', 'Winter'],
            ['COMM 401', 'unattended', null, '2022-2023', 'Spring'],
            ['DMET 501', 'unattended', null, '2025-2026', 'Winter'],
        ],
    },
    {
        studentId: '65-09034', fullName: 'Omar Tarek', email: 'omar.tarek@student.guc.edu.eg', major: 'DMET', semester: 4,
        standing: 'Good Academic Standing', gpa: 2.94, advisor: 'noura.hassan@guc.edu.eg', advisingReason: 'Unattended courses',
        workflowStatus: 'Ready for Student Review', blockingStep: 'Student review', pendingRequestType: 'None', updatedAt: '2026-10-02T09:20:00',
        records: [
            ['CSEN 102', 'passed', 'B', '2024-2025', 'Winter'],
            ['MATH 103', 'passed', 'B-', '2024-2025', 'Winter'],
            ['CSEN 202', 'passed', 'C+', '2024-2025', 'Spring'],
            ['ELCT 201', 'unattended', null, '2024-2025', 'Spring'],
            ['DE 202', 'unattended', null, '2024-2025', 'Spring'],
            ['ELCT 301', 'failed', 'F', '2025-2026', 'Winter'],
        ],
    },
    {
        studentId: '64-06741', fullName: 'Karim Samir', email: 'k.samirt@student.guc.edu.eg', major: 'CS', semester: 6,
        standing: 'Good Academic Standing', gpa: 2.47, advisor: 'salma.adel@guc.edu.eg', advisingReason: 'Transfer student',
        workflowStatus: 'Pending Approval', blockingStep: 'Coordinator approval', pendingRequestType: 'Mandatory Course Removal', updatedAt: '2026-09-29T12:02:00',
        records: [
            ['CSEN 202', 'passed', 'B', '2023-2024', 'Spring'],
            ['CSEN 301', 'passed', 'B-', '2024-2025', 'Winter'],
            ['MATH 301', 'unattended', null, '2024-2025', 'Winter'],
            ['CSIS 402', 'unattended', null, '2024-2025', 'Spring'],
            ['DMET 502', 'failed', 'F', '2025-2026', 'Winter'],
        ],
    },
    {
        studentId: '62-03177', fullName: 'Adam Hany', email: 'adam.hany@student.guc.edu.eg', major: 'DMET', semester: 5,
        standing: 'Probation', gpa: 3.91, advisor: 'noura.hassan@guc.edu.eg', advisingReason: 'More than two failed courses',
        workflowStatus: 'Change Request Pending', blockingStep: 'Advisor response', pendingRequestType: 'Slot Change', updatedAt: '2026-09-28T16:39:00',
        records: [
            ['CSEN 102', 'passed', 'C', '2021-2022', 'Winter'],
            ['CSEN 202', 'passed', 'D+', '2021-2022', 'Spring'],
            ['MATH 401', 'failed', 'F', '2024-2025', 'Spring'],
            ['ELCT 401', 'failed', 'F', '2024-2025', 'Spring'],
            ['COMM 401', 'failed', 'F', '2024-2025', 'Spring'],
            ['RPW 401', 'unattended', null, '2024-2025', 'Spring'],
            ['CSEN 503', 'failed', 'F', '2025-2026', 'Winter'],
        ],
    },
    {
        studentId: '61-07420', fullName: 'Tarek Emad', email: 't.emad@student.guc.edu.eg', major: 'DMET', semester: 8,
        standing: 'Good Academic Standing', gpa: 2.33, advisor: 'salma.adel@guc.edu.eg', advisingReason: 'Unattended courses',
        workflowStatus: 'Processed', blockingStep: '', pendingRequestType: 'None', updatedAt: '2026-09-26T08:30:00',
        records: [
            ['CSEN 301', 'passed', 'B+', '2021-2022', 'Winter'],
            ['CSEN 501', 'passed', 'B', '2022-2023', 'Winter'],
            ['CSEN 601', 'passed', 'B-', '2022-2023', 'Spring'],
            ['CSEN 502', 'unattended', null, '2022-2023', 'Winter'],
            ['CSEN 603', 'unattended', null, '2022-2023', 'Spring'],
            ['MATH 501', 'unattended', null, '2022-2023', 'Winter', true],
        ],
    },
    {
        studentId: '64-10988', fullName: 'Hana Mostafa', email: 'hana.mostafa@student.guc.edu.eg', major: 'CS', semester: 6,
        standing: 'Good Academic Standing', gpa: 3.12, advisor: 'karim.mansour@guc.edu.eg', advisingReason: 'More than two failed courses',
        workflowStatus: 'Awaiting Payment Choice', blockingStep: 'Student payment choice', pendingRequestType: 'Extra Hours', updatedAt: '2026-10-03T13:25:00',
        records: [
            ['CSEN 202', 'passed', 'C+', '2023-2024', 'Spring'],
            ['CSEN 301', 'passed', 'C', '2024-2025', 'Winter'],
            ['CSEN 501', 'failed', 'F', '2025-2026', 'Winter'],
            ['CSEN 503', 'failed', 'F', '2025-2026', 'Winter'],
            ['CSEN 502', 'failed', 'F', '2025-2026', 'Winter'],
            ['CSEN 401', 'unattended', null, '2024-2025', 'Spring'],
        ],
    },
    {
        studentId: '65-03321', fullName: 'Ziad Fathy', email: 'ziad.fathy@student.guc.edu.eg', major: 'DMET', semester: 3,
        standing: 'Good Academic Standing', gpa: 2.65, advisor: 'mariam.zaki@guc.edu.eg', advisingReason: 'Undeclared CS/DMET major',
        workflowStatus: 'Not Started', blockingStep: 'Advisor draft', pendingRequestType: 'None', updatedAt: '2026-09-25T11:05:00',
        records: [
            ['CSEN 102', 'passed', 'B+', '2024-2025', 'Winter'],
            ['PHYS 101', 'passed', 'C+', '2024-2025', 'Winter'],
            ['MATH 103', 'failed', 'F', '2024-2025', 'Winter'],
            ['PHYS 202', 'unattended', null, '2024-2025', 'Spring'],
        ],
    },
    {
        studentId: '63-05570', fullName: 'Salma Wael', email: 'salma.wael@student.guc.edu.eg', major: 'CS', semester: 7,
        standing: 'Good Academic Standing', gpa: 2.88, advisor: 'ahmed.elsayed@guc.edu.eg', advisingReason: 'Transfer student',
        workflowStatus: 'Ready to Process', blockingStep: 'Advisor processing', pendingRequestType: 'None', updatedAt: '2026-10-04T15:48:00',
        records: [
            ['CSEN 301', 'passed', 'B', '2023-2024', 'Winter'],
            ['DMET 501', 'passed', 'B+', '2024-2025', 'Winter'],
            ['ELCT 201', 'unattended', null, '2022-2023', 'Spring'],
            ['CSIS 402', 'unattended', null, '2023-2024', 'Spring'],
            ['CSEN 602', 'failed', 'F', '2024-2025', 'Spring'],
        ],
    },
    {
        studentId: '62-09914', fullName: 'Youssef Adel', email: 'youssef.adel@student.guc.edu.eg', major: 'DMET', semester: 7,
        standing: 'Probation', gpa: 3.76, advisor: 'mariam.zaki@guc.edu.eg', advisingReason: 'Probation',
        workflowStatus: 'Reopened', blockingStep: 'Advisor review', pendingRequestType: 'Graduation Plan', updatedAt: '2026-10-05T09:12:00',
        records: [
            ['CSEN 301', 'passed', 'D+', '2022-2023', 'Winter'],
            ['CSEN 501', 'passed', 'D', '2023-2024', 'Winter'],
            ['CSEN 403', 'failed', 'F', '2022-2023', 'Spring'],
            ['CSEN 601', 'failed', 'F', '2023-2024', 'Spring'],
            ['CSEN 602', 'unattended', null, '2023-2024', 'Spring'],
        ],
    },
    {
        studentId: '63-20101', fullName: 'Nour Ashraf', email: 'nour.ashraf@student.guc.edu.eg', major: 'CS', semester: 5,
        standing: 'Good Academic Standing', gpa: 2.1, advisor: 'noura.hassan@guc.edu.eg', advisingReason: 'Unattended courses',
        workflowStatus: 'Not Started', blockingStep: 'Advisor review', pendingRequestType: 'None', updatedAt: '2026-11-27T10:00:00',
        preferences: [
            { category: 'Preferred Day', value: 'Sunday', priority: 1 },
            { category: 'Avoided Day', value: 'Saturday', priority: 2 },
            { category: 'Preferred Time Range', value: '10:00-13:15', priority: 3 },
        ],
        preferencesUpdatedAt: '2026-11-27T10:00:00',
        records: [
            ['CSEN 102', 'passed', 'B', '2024-2025', 'Winter'],
            ['MATH 103', 'passed', 'B-', '2024-2025', 'Winter'],
            ['PHYS 101', 'passed', 'C+', '2024-2025', 'Winter'],
            ['MATH 203', 'passed', 'C', '2024-2025', 'Spring'],
            ['PHYS 202', 'passed', 'A-', '2024-2025', 'Spring'],
            ['CSEN 202', 'passed', 'B', '2024-2025', 'Spring'],
            ['ELCT 201', 'passed', 'B-', '2024-2025', 'Spring'],
            ['DE 202', 'passed', 'C+', '2024-2025', 'Spring'],
            ['MATH 301', 'passed', 'C', '2025-2026', 'Winter'],
            ['ELCT 301', 'passed', 'A-', '2025-2026', 'Winter'],
            ['CSEN 301', 'passed', 'B', '2025-2026', 'Winter'],
            ['MATH 401', 'passed', 'B-', '2025-2026', 'Spring'],
            ['CSEN 403', 'unattended', null, '2025-2026', 'Spring'],
            ['CSIS 402', 'passed', 'C', '2025-2026', 'Spring'],
            ['CSEN 401', 'passed', 'A-', '2025-2026', 'Spring'],
            ['ELCT 401', 'passed', 'B', '2025-2026', 'Spring'],
            ['COMM 401', 'passed', 'B-', '2025-2026', 'Spring'],
            ['RPW 401', 'passed', 'C+', '2025-2026', 'Spring'],
        ],
    },
    {
        studentId: '64-20102', fullName: 'Salma Fouad', email: 'salma.fouad@student.guc.edu.eg', major: 'CS', semester: 6,
        standing: 'Good Academic Standing', gpa: 2.55, advisor: 'salma.adel@guc.edu.eg', advisingReason: 'Unattended courses',
        workflowStatus: 'Not Started', blockingStep: 'Advisor review', pendingRequestType: 'None', updatedAt: '2026-11-27T10:00:00',
        records: [
            ['CSEN 102', 'passed', 'B', '2023-2024', 'Winter'],
            ['MATH 103', 'passed', 'B-', '2023-2024', 'Winter'],
            ['PHYS 101', 'passed', 'C+', '2023-2024', 'Winter'],
            ['MATH 203', 'passed', 'C', '2024-2025', 'Spring'],
            ['PHYS 202', 'passed', 'A-', '2024-2025', 'Spring'],
            ['CSEN 202', 'passed', 'B', '2024-2025', 'Spring'],
            ['ELCT 201', 'passed', 'B-', '2024-2025', 'Spring'],
            ['DE 202', 'passed', 'C+', '2024-2025', 'Spring'],
            ['MATH 301', 'failed', 'F', '2024-2025', 'Winter'],
            ['ELCT 301', 'passed', 'C', '2024-2025', 'Winter'],
            ['CSEN 301', 'failed', 'F', '2024-2025', 'Winter'],
            ['MATH 401', 'passed', 'A-', '2025-2026', 'Spring'],
            ['CSEN 403', 'unattended', null, '2025-2026', 'Spring'],
            ['CSIS 402', 'passed', 'B', '2025-2026', 'Spring'],
            ['CSEN 401', 'passed', 'B-', '2025-2026', 'Spring'],
            ['ELCT 401', 'passed', 'C+', '2025-2026', 'Spring'],
            ['COMM 401', 'passed', 'C', '2025-2026', 'Spring'],
            ['RPW 401', 'passed', 'A-', '2025-2026', 'Spring'],
            ['MATH 501', 'passed', 'B', '2025-2026', 'Winter'],
            ['DMET 501', 'passed', 'B-', '2025-2026', 'Winter'],
            ['CSEN 501', 'passed', 'C+', '2025-2026', 'Winter'],
            ['CSEN 503', 'passed', 'C', '2025-2026', 'Winter'],
            ['CSEN 502', 'passed', 'A-', '2025-2026', 'Winter'],
        ],
    },
    {
        studentId: '65-20103', fullName: 'Rania Adel', email: 'rania.adel@student.guc.edu.eg', major: 'DMET', semester: 5,
        standing: 'Probation', gpa: 3.88, advisor: 'karim.mansour@guc.edu.eg', advisingReason: 'Probation',
        workflowStatus: 'Not Started', blockingStep: 'Advisor review', pendingRequestType: 'None', updatedAt: '2026-11-27T10:00:00',
        records: [
            ['CSEN 102', 'passed', 'B', '2024-2025', 'Winter'],
            ['MATH 103', 'passed', 'B-', '2024-2025', 'Winter'],
            ['PHYS 101', 'passed', 'C+', '2024-2025', 'Winter'],
            ['MATH 203', 'passed', 'C', '2024-2025', 'Spring'],
            ['PHYS 202', 'passed', 'A-', '2024-2025', 'Spring'],
            ['CSEN 202', 'passed', 'B', '2024-2025', 'Spring'],
            ['ELCT 201', 'passed', 'B-', '2024-2025', 'Spring'],
            ['DE 202', 'passed', 'C+', '2024-2025', 'Spring'],
            ['MATH 301', 'passed', 'C', '2025-2026', 'Winter'],
            ['ELCT 301', 'passed', 'A-', '2025-2026', 'Winter'],
            ['CSEN 301', 'failed', 'F', '2025-2026', 'Winter'],
            ['MATH 401', 'passed', 'B-', '2025-2026', 'Spring'],
            ['CSEN 403', 'unattended', null, '2025-2026', 'Spring'],
            ['CSIS 402', 'passed', 'C+', '2025-2026', 'Spring'],
            ['CSEN 401', 'passed', 'C', '2025-2026', 'Spring'],
            ['ELCT 401', 'passed', 'A-', '2025-2026', 'Spring'],
            ['COMM 401', 'passed', 'B', '2025-2026', 'Spring'],
            ['RPW 401', 'passed', 'B-', '2025-2026', 'Spring'],
        ],
    },
];

const assertValid = async (documents) => {
    for (const document of documents) await document.validate();
};

const seed = async () => {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing. Add it to server/.env first.');
    if (!process.env.SEED_INITIAL_PASSWORD) throw new Error('SEED_INITIAL_PASSWORD is missing. Add it to server/.env first (same variable as scripts/populateIdentity.js).');
    await mongoose.connect(process.env.MONGO_URI);
    console.log(`Connected to database "${mongoose.connection.name}"${refresh ? ' (refresh mode)' : ''}`);

    // Only new accounts get the initial password; an existing account keeps its own, even with --refresh.
    const passwordHash = await hashPassword(process.env.SEED_INITIAL_PASSWORD);
    const accountUpdate = (fields) => (refresh
        ? { $set: fields, $setOnInsert: { passwordHash } }
        : { $setOnInsert: { ...fields, passwordHash } });

    const advisorDocs = advisors.map((advisor) => ({ ...advisor, role: ROLES.ADVISOR, accountStatus: ACCOUNT_STATUS.ACTIVE }));
    await assertValid(advisorDocs.map((advisor) => new User({ ...advisor, passwordHash })));
    const advisorResult = await User.bulkWrite(advisorDocs.map(({ email, ...fields }) => ({
        updateOne: { filter: { email }, update: accountUpdate(fields), upsert: true },
    })));

    const savedAdvisors = await User.find({ email: { $in: advisors.map((advisor) => advisor.email) } }).select('email').lean();
    const advisorIds = Object.fromEntries(savedAdvisors.map((advisor) => [advisor.email, advisor._id]));

    const studentDocs = students.map(({ records, advisor, updatedAt, ...fields }) => ({
        ...fields,
        type: 'Advising',
        role: ROLES.ADVISING_STUDENT,
        faculty: 'MET',
        active: fields.active ?? true,
        accountStatus: fields.active === false ? ACCOUNT_STATUS.INACTIVE : ACCOUNT_STATUS.ACTIVE,
        advisor: advisorIds[advisor],
        createdAt: new Date(updatedAt),
        updatedAt: new Date(updatedAt),
    }));
    await assertValid(studentDocs.map((student) => new Student({ ...student, passwordHash })));
    const studentResult = await Student.bulkWrite(studentDocs.map(({ studentId, ...fields }) => ({
        updateOne: { filter: { studentId }, update: accountUpdate(fields), upsert: true, timestamps: false },
    })));

    const savedStudents = await Student.find({ studentId: { $in: students.map((student) => student.studentId) } }).select('studentId').lean();
    const studentIds = Object.fromEntries(savedStudents.map((student) => [student.studentId, student._id]));

    const recordDocs = students.flatMap((student) => student.records.map(([courseCode, status, grade, academicYear, term, removalApproved = false]) => {
        if (!courses[courseCode]) throw new Error(`Course ${courseCode} is not in the seed course list.`);
        const [courseName, creditHours, semester] = courses[courseCode];
        return { student: studentIds[student.studentId], courseCode, courseName, creditHours, semester, academicYear, term, status, grade, removalApproved };
    }));
    await assertValid(recordDocs.map((record) => new CourseRecord(record)));
    const recordResult = await CourseRecord.bulkWrite(recordDocs.map(({ student, courseCode, academicYear, term, ...fields }) => ({
        updateOne: { filter: { student, courseCode, academicYear, term }, update: { [writeOperator]: fields }, upsert: true },
    })));

    console.log(`Advisor users:  ${advisorResult.upsertedCount} added, ${advisorDocs.length - advisorResult.upsertedCount} already there`);
    console.log(`Students:       ${studentResult.upsertedCount} added, ${studentDocs.length - studentResult.upsertedCount} already there`);
    console.log(`Course records: ${recordResult.upsertedCount} added, ${recordDocs.length - recordResult.upsertedCount} already there`);
};

seed()
    .catch((error) => {
        console.error(`Seeding failed: ${error.message}`);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
