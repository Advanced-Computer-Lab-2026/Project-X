import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isLectureHall,
  parseRoomCode,
  buildRoomCatalog,
  evaluateCellAvailability,
  validateInstructorProof,
  slotOccupiesPeriod,
  getPeriodMeta,
  MAX_ROOM_CAPACITY,
} from '../services/roomFinderService.js';

test('excludes lecture halls and invalid buildings/branches from reservable rooms', () => {
  for (const hall of ['H1', 'H12', 'Hall 3', 'Main Auditorium', 'Lecture Hall B', 'C1.101', 'E3.101', 'C8.201', '']) {
    assert.equal(isLectureHall(hall), true, `Expected ${hall} to be excluded`);
    assert.equal(parseRoomCode(hall), null, `Expected ${hall} to parse as null`);
  }

  for (const valid of ['A2.101', 'b3.204', 'C7.210', 'D6.305']) {
    assert.equal(isLectureHall(valid), false, `Expected ${valid} to be reservable`);
    const parsed = parseRoomCode(valid);
    assert.ok(parsed);
    assert.equal(parsed.roomCode, valid.toUpperCase());
  }
});

test('buildRoomCatalog merges valid CourseOffering rooms and strips lecture halls', () => {
  const offerings = [
    {
      scheduleSlots: [
        { location: 'H10', type: 'Lecture' },
        { location: 'C7.210', type: 'Tutorial' },
        { location: 'B4.302', type: 'Lab' },
        { location: 'Hall 1', type: 'Lecture' },
      ],
    },
  ];
  const catalog = buildRoomCatalog(offerings);
  const codes = new Set(catalog.map((r) => r.roomCode));
  assert.equal(codes.has('C7.210'), true);
  assert.equal(codes.has('B4.302'), true);
  assert.equal(codes.has('H10'), false);
  assert.equal(codes.has('HALL 1'), false);
});

test('evaluateCellAvailability enforces Studying (shared up to 10) vs Meeting (exclusive) and class blocks', () => {
  // 1. Empty cell
  const empty = evaluateCellAvailability([], [], 'student-1');
  assert.equal(empty.status, 'empty');
  assert.equal(empty.canReserveStudy, true);
  assert.equal(empty.canReserveMeeting, true);
  assert.equal(empty.remainingSeats, MAX_ROOM_CAPACITY);

  // 2. Occupied by Lecture/Tutorial/Lab
  const occupied = evaluateCellAvailability([{ courseCode: 'CSEN 102', type: 'Tutorial' }], [], 'student-1');
  assert.equal(occupied.status, 'occupied_class');
  assert.equal(occupied.canReserve, false);

  // 3. Shared studying (3 students reserved)
  const studyRes = [
    { _id: 'r1', student: 'student-1', reason: 'Studying', attendeesCount: 1 },
    { _id: 'r2', student: 'student-2', reason: 'Studying', attendeesCount: 1 },
    { _id: 'r3', student: 'student-3', reason: 'Studying', attendeesCount: 1 },
  ];
  const forOther = evaluateCellAvailability([], studyRes, 'student-4');
  assert.equal(forOther.status, 'study_open');
  assert.equal(forOther.canReserveStudy, true);
  assert.equal(forOther.canReserveMeeting, false);
  assert.equal(forOther.usedSeats, 3);
  assert.equal(forOther.remainingSeats, 7);

  // Already reserved by same student
  const forExisting = evaluateCellAvailability([], studyRes, 'student-1');
  assert.equal(forExisting.canReserve, false);
  assert.equal(forExisting.alreadyReservedByMe, true);

  // 4. Full studying (10/10 students)
  const tenStudents = Array.from({ length: 10 }, (_, i) => ({
    _id: `r${i}`,
    student: `student-${i}`,
    reason: 'Studying',
    attendeesCount: 1,
  }));
  const full = evaluateCellAvailability([], tenStudents, 'student-99');
  assert.equal(full.status, 'study_full');
  assert.equal(full.canReserve, false);
  assert.equal(full.remainingSeats, 0);

  // 5. Exclusive meeting blocks everyone
  const meeting = evaluateCellAvailability(
    [],
    [{ _id: 'm1', student: 'student-1', reason: 'Meeting', attendeesCount: 6, instructorProof: { fileName: 'proof.pdf' } }],
    'student-2'
  );
  assert.equal(meeting.status, 'reserved_meeting');
  assert.equal(meeting.canReserve, false);
  assert.equal(meeting.usedSeats, 6);
  assert.equal(meeting.remainingSeats, 0);
});

test('validateInstructorProof enforces required file, allowed MIME types, and 2 MB limit', () => {
  assert.equal(validateInstructorProof(null).ok, false);
  assert.equal(
    validateInstructorProof({ fileName: 'note.exe', mimeType: 'application/x-msdownload', dataBase64: 'YWJj' }).ok,
    false
  );
  const valid = validateInstructorProof({
    fileName: 'instructor-approval.pdf',
    mimeType: 'application/pdf',
    dataBase64: Buffer.from('%PDF-1.4 test proof').toString('base64'),
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.proof.fileName, 'instructor-approval.pdf');
});

test('slotOccupiesPeriod matches by both time interval and period number', () => {
  const slot2 = getPeriodMeta(2); // 10:00 - 11:30
  assert.equal(slotOccupiesPeriod({ day: 'Sunday', startTime: '10:00', endTime: '11:30' }, 'Sunday', slot2), true);
  assert.equal(slotOccupiesPeriod({ day: 'Sunday', period: 2 }, 'Sunday', slot2), true);
  assert.equal(slotOccupiesPeriod({ day: 'Monday', startTime: '10:00', endTime: '11:30' }, 'Sunday', slot2), false);
  assert.equal(slotOccupiesPeriod({ day: 'Sunday', startTime: '11:45', endTime: '13:15' }, 'Sunday', slot2), false);
});

test('buildRoomCatalog adds active dedicated study rooms and flags them', () => {
  const catalog = buildRoomCatalog([], [
    { roomCode: 'b3.401', name: 'Study Room B3-1', isActive: true },
    { roomCode: 'D4.401', name: 'Closed room', isActive: false },
    { roomCode: 'H5', name: 'Lecture hall', isActive: true },
    { roomCode: 'E2.401', name: 'Wrong building', isActive: true },
  ]);
  const study = catalog.filter((r) => r.isStudyRoom);
  assert.deepEqual(study.map((r) => r.roomCode), ['B3.401']);
  assert.equal(study[0].name, 'Study Room B3-1');
  assert.equal(catalog.find((r) => r.roomCode === 'A2.101').isStudyRoom, false);
  assert.equal(catalog.some((r) => r.roomCode === 'D4.401'), false);
});

test('a dedicated study room is empty with no classes and allows study seats but never a meeting', () => {
  const normal = evaluateCellAvailability([], [], 'stu1');
  assert.equal(normal.canReserveMeeting, true);

  const study = evaluateCellAvailability([], [], 'stu1', { studyOnly: true });
  assert.equal(study.status, 'empty');
  assert.equal(study.canReserveStudy, true);
  assert.equal(study.canReserveMeeting, false);
  assert.equal(study.remainingSeats, MAX_ROOM_CAPACITY);
});
