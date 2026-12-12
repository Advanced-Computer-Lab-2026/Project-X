// Official curriculum, transcribed from the course workbook. Nothing here is invented:
// every entry records the worksheet row it came from, and anything the workbook leaves
// open is listed in `flags` instead of being filled in.
//
// The curriculum sheet gives lecture / tutorial / lab / total hours. The catalogue's
// creditHours value is sourced from Total Hours; the sheet gives no offering season or
// official elective codes.
export const SOURCE = {
  workbook: 'University Scheduling System Requirements.xlsx',
  sheet: 'MET and DMET Curriculum',
  note: '2 hours = 1 lecture or 1 tutorial or 1 lab. The 8th semester is the bachelor project.',
};

// scope: 'Common' (both majors), 'CS' ("For CSEN Major") or 'DMET' ("For DMET Major").
const course = (row, code, title, lecture, tutorial, lab, total, prerequisites, semester, scope, extra = {}) => ({
  code, title, type: 'core', hours: { lecture, tutorial, lab, total }, prerequisites,
  placements: [{ semester, scope, row }], flags: [], ...extra,
});

const SPLIT_CODE = 'The workbook splits this course into a practical (p) and a theory (t) row; the code is stored in upper case.';
const ODD_HOURS = 'Lecture hours are not a multiple of 2, so the number of weekly lectures is not defined by the "2 hours = 1 session" note.';
const HUMANITIES = 'Typed as humanities because requirement 60 lists it as a humanities course.';

export const CURRICULUM = [
  // 1st semester
  course(4, 'CSEN 102', 'Introduction to Computer Science', 2, 2, 2, 6, [], 1, 'Common'),
  course(5, 'MATH 103', 'Maths', 4, 4, 0, 8, [], 1, 'Common'),
  course(6, 'CHEMp 102', 'Chemistry', 0, 0, 2, 2, [], 1, 'Common', { flags: [SPLIT_CODE] }),
  course(7, 'CHEMt 102', 'Chemistry', 2, 2, 0, 4, [], 1, 'Common', { flags: [SPLIT_CODE] }),
  course(8, 'PHYS 101', 'Physics', 3, 2, 0, 5, [], 1, 'Common', { flags: [ODD_HOURS] }),
  course(9, 'EDPT 201', 'Production Technology', 1, 2, 0, 3, [], 1, 'Common', { flags: [ODD_HOURS] }),
  // 2nd semester
  course(14, 'MATH 203', 'Mathematics I', 4, 4, 0, 8, ['MATH 103'], 2, 'Common'),
  course(15, 'PHYS 202', 'Physics II', 3, 2, 0, 5, ['PHYS 101'], 2, 'Common', { flags: [ODD_HOURS] }),
  course(16, 'CSEN 202', 'Introduction to Computer Programming', 2, 2, 2, 6, ['CSEN 102'], 2, 'Common'),
  course(17, 'ENGD 301', 'Engineering Drawing & Design', 1, 2, 0, 3, [], 2, 'Common', { flags: [ODD_HOURS] }),
  course(18, 'ELCT 201', 'Digital Logic Design', 2, 2, 0, 4, [], 2, 'Common'),
  // 3rd semester
  course(23, 'MATH 301', 'Mathematics III', 4, 4, 0, 8, ['MATH 103', 'MATH 203'], 3, 'Common'),
  course(24, 'PHYSp 301', 'Physics III (p)', 0, 0, 2, 2, [], 3, 'Common', { flags: [SPLIT_CODE] }),
  course(25, 'PHYSt 301', 'Physics III (t)', 3, 2, 0, 5, ['PHYS 101', 'PHYS 202'], 3, 'Common', { flags: [SPLIT_CODE, ODD_HOURS] }),
  course(26, 'ELCT 301', 'Electric Circuits I', 2, 2, 2, 6, [], 3, 'Common'),
  course(27, 'CSEN 301', 'Data Structures and Algorithms', 2, 2, 2, 6, ['CSEN 102', 'CSEN 202'], 3, 'Common'),
  // 4th semester
  course(32, 'MATH 401', 'Mathematics IV Probability and Statistics', 2, 2, 0, 4, ['MATH 103', 'MATH 203', 'MATH 301'], 4, 'Common'),
  course(33, 'CSEN 403', 'Concepts of Programming Languages', 2, 2, 0, 4, ['CSEN 202'], 4, 'Common'),
  course(34, 'CSIS 402', 'Computer Organization and System Programming', 2, 2, 0, 4, ['ELCT 201'], 4, 'Common'),
  course(35, 'CSEN 401', 'Computer Programming Lab', 2, 0, 2, 4, ['CSEN 202', 'CSEN 301'], 4, 'Common'),
  course(36, 'ELCT 401', 'Electric Circuits II', 2, 2, 2, 6, ['ELCT 301'], 4, 'Common'),
  course(37, 'COMM 401', 'Signal and System Theory', 2, 2, 2, 6, ['MATH 103'], 4, 'Common'),
  // 5th semester
  course(42, 'MATH 501', 'Mathematics V (Discrete Math)', 2, 2, 0, 4, [], 5, 'Common'),
  course(43, 'DMET 501', 'Introduction to Media Engineering', 2, 2, 0, 4, ['CSEN 202'], 5, 'Common'),
  course(44, 'CSEN 501', 'Data Base I', 2, 2, 2, 6, [], 5, 'Common'),
  course(45, 'CSEN 503', 'Introduction to Communication Networks', 2, 2, 0, 4, ['CSEN 301'], 5, 'Common'),
  course(46, 'CSEN 605', 'Digital System Design', 2, 2, 0, 4, [], 5, 'Common'),
  course(48, 'CSEN 502', 'Theory of Computation', 4, 2, 0, 6, ['CSEN 202'], 5, 'CS'),
  {
    code: 'DMET 502', title: 'Computer Graphics', hours: { lecture: 2, tutorial: 2, lab: 2, total: 6 },
    prerequisites: ['CSEN 202', 'CSEN 301'],
    placements: [{ semester: 5, scope: 'DMET', row: 50 }, { semester: 7, scope: 'CS', row: 72 }],
    flags: [
      'Row 50 prints total hours as 0; row 72 prints 6 for the same course. 6 is used because it equals 2 + 2 + 2.',
      'Listed for DMET in semester 5 and for CS in semester 7. The course model stores one major and one recommended semester.',
    ],
  },
  // 6th semester
  course(55, 'CSEN 601', 'Computer System Architecture', 2, 2, 2, 6, ['ELCT 201', 'CSIS 402'], 6, 'Common'),
  course(56, 'CSEN 602', 'Operating Systems', 2, 2, 0, 4, ['CSEN 301'], 6, 'Common'),
  course(57, 'MNGT 601', 'Introduction to Management', 2, 0, 0, 2, [], 6, 'Common', { type: 'huma', flags: [HUMANITIES] }),
  course(58, 'DMET 602', 'Network and Media lab', 2, 0, 2, 4, ['CSEN 503'], 6, 'Common'),
  course(60, 'CSEN 603', 'Software Engineering', 2, 0, 2, 4, [], 6, 'CS'),
  course(61, 'CSEN 604', 'Data Bases II', 2, 0, 2, 4, ['CSEN 501'], 6, 'CS'),
  course(63, 'DMET 601', 'Web Technologies and Usability', 2, 0, 2, 4, ['CSEN 202'], 6, 'DMET'),
  course(64, 'DMET 603', 'Digital Signal Processing', 2, 2, 0, 4, ['COMM 401'], 6, 'DMET'),
  // 7th semester
  course(70, 'CSEN 701', 'Embedded System Architecture', 3, 2, 0, 5, [], 7, 'Common', { flags: [ODD_HOURS] }),
  course(73, 'CSEN 703', 'Analysis and Design of Algorithms', 2, 2, 0, 4, [], 7, 'CS'),
  course(74, 'CSEN 702', 'Microprocessors', 3, 2, 0, 5, ['CSEN 601'], 7, 'CS', { flags: [ODD_HOURS] }),
  course(75, 'CSEN 704', 'Advanced Computer Lab', 0, 0, 4, 4, [], 7, 'CS'),
  course(77, 'DMET 702', 'Visualization and Animation', 3, 2, 2, 7, ['CSEN 202', 'CSEN 301', 'DMET 502'], 7, 'DMET', { flags: [ODD_HOURS] }),
  course(78, 'DMET 703', 'Video and Audio Technology', 2, 2, 0, 4, ['DMET 603'], 7, 'DMET', { flags: ['The workbook writes the prerequisite as "DMET603"; it is read as DMET 603.'] }),
  course(79, 'DMET 704', 'Multimedia & Networking', 2, 2, 0, 4, ['CSEN 503'], 7, 'DMET'),
  course(80, 'DMET 706', 'Advanced Media Lab', 0, 0, 4, 4, [], 7, 'DMET'),
  // 9th semester
  course(86, 'DMET 901', 'Computer Vision', 2, 2, 0, 4, ['DMET 502'], 9, 'Common'),
  course(88, 'CSEN 901', 'Artificial Intelligence', 2, 2, 0, 4, ['CSEN 301'], 9, 'CS'),
  course(89, 'CSEN 903', 'Advanced Computer Lab', 0, 0, 4, 4, [], 9, 'CS'),
  course(93, 'DMET 902', 'Advanced Video Processing', 2, 2, 0, 4, ['DMET 603', 'DMET 703'], 9, 'DMET'),
  course(94, 'DMET 904', 'Advanced Media Lab', 0, 0, 4, 4, [], 9, 'DMET'),
  // 10th semester
  course(102, 'HUMA 1001', 'Project Management', 2, 2, 0, 4, [], 10, 'Common', { type: 'huma', flags: [HUMANITIES] }),
  course(103, null, 'Seminar', 2, 0, 0, 2, [], 10, 'Common', { type: 'huma', flags: ['The workbook gives no course code for the Seminar ("CSEN/ DMET xxxx").'] }),
  course(105, 'CSEN 1001', 'Computer and Network Security', 2, 2, 0, 4, [], 10, 'CS'),
  course(106, 'CSEN 1002', 'Advanced Computer Lab', 0, 0, 4, 4, [], 10, 'CS'),
  course(107, 'CSEN 1003', 'Compiler', 2, 2, 0, 4, ['CSEN 502'], 10, 'CS'),
  course(111, 'DMET 1001', 'Image Processing', 2, 2, 0, 4, ['DMET 603'], 10, 'DMET'),
  course(112, 'DMET 1002', 'Advanced Media Lab', 0, 0, 4, 4, [], 10, 'DMET'),
  course(113, 'DMET 1003', 'Audio and Acoustics', 2, 2, 0, 4, ['DMET 603', 'COMM 401'], 10, 'DMET'),
];

// The workbook says these are usually assigned from semesters 1-4 and gives only a total
// number of hours. The user rule makes them available in every semester (1-10).
const ALL_SEMESTERS = Array.from({ length: 10 }, (_, index) => index + 1);
const language = (row, code, title, total, category, extra = {}) => ({
  code, title, category, type: category === 'German' ? 'huma' : 'core', hours: { lecture: null, tutorial: null, lab: null, total }, prerequisites: [],
  placements: ALL_SEMESTERS.map((semester) => ({ semester, scope: 'Common', row })), row,
  flags: ['The workbook says usually semesters 1–4; the project rule makes this language course available in semesters 1–10. The workbook gives no lecture/tutorial split. Course progression is supplied by the project owner.'], ...extra,
});
export const LANGUAGE_COURSES = [
  language(119, 'AS 102', 'English for Academic Pruposes', 2, 'English', { titleNote: 'Title spelled as in the workbook.' }),
  language(120, 'SM 101', 'Scientific Methods', 2, 'English', { prerequisites: ['AS 102'] }),
  language(121, 'CPS 402', 'Communication and Presentation Skills', 2, 'English', { prerequisites: ['SM 101'] }),
  language(122, 'RPW 401', 'Research Paper Writing', 2, 'English', { prerequisites: ['CPS 402'] }),
  language(125, 'DE 101', 'German 1', 4, 'German', { type: 'huma' }),
  language(126, 'DE 202', 'German 2', 4, 'German', { type: 'huma', prerequisites: ['DE 101'] }),
  language(127, 'DE 303', 'German 3', 4, 'German', { type: 'huma', prerequisites: ['DE 202'] }),
  language(128, 'DE 404', 'German 4', 4, 'German', { type: 'huma', prerequisites: ['DE 303'] }),
];

// The workbook lists electives only as placeholders ("Elective I", "Elective II", code "xxxx",
// 2 / 2 / 0 = 4 hours, rows 90, 91, 95, 96, 108, 109, 114, 115). Official elective codes and
// names are NOT in any document supplied so far.
export const ELECTIVE_PLACEHOLDER = { hours: { lecture: 2, tutorial: 2, lab: 0, total: 4 }, semesters: [9, 10], rows: [90, 91, 95, 96, 108, 109, 114, 115] };
