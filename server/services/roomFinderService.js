export const VALID_BUILDINGS = ['A', 'B', 'C', 'D'];
export const VALID_BRANCHES = [2, 3, 4, 5, 6, 7];
export const TEACHING_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
export const DAILY_PERIODS = [
  { period: 1, start: '08:15', end: '09:45' },
  { period: 2, start: '10:00', end: '11:30' },
  { period: 3, start: '11:45', end: '13:15' },
  { period: 4, start: '13:45', end: '15:15' },
  { period: 5, start: '15:45', end: '17:15' },
];
export const MAX_ROOM_CAPACITY = 10;
export const RESERVATION_REASONS = ['Studying', 'Meeting'];
export const ALLOWED_PROOF_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
];
export const MAX_PROOF_BYTES = 2 * 1024 * 1024; // 2 MB

const ROOM_CODE_PATTERN = /^([A-D])([2-7])\.([A-Za-z0-9-]+)$/i;
const LECTURE_HALL_PATTERN = /(^|\b)(h\d+|hall|auditorium|theater|theatre|amphitheater|lecture\s*hall)(\b|$)/i;

export function isLectureHall(location) {
  const value = String(location || '').trim();
  if (!value) return true;
  if (LECTURE_HALL_PATTERN.test(value)) return true;
  return !ROOM_CODE_PATTERN.test(value);
}

export function parseRoomCode(location) {
  const value = String(location || '').trim();
  if (!value || LECTURE_HALL_PATTERN.test(value)) return null;
  const match = ROOM_CODE_PATTERN.exec(value);
  if (!match) return null;
  const building = match[1].toUpperCase();
  const branch = Number(match[2]);
  const number = match[3].toUpperCase();
  if (!VALID_BUILDINGS.includes(building) || !VALID_BRANCHES.includes(branch)) return null;
  return {
    roomCode: `${building}${branch}.${number}`,
    building,
    branch,
    number,
  };
}

export function getPeriodMeta(periodNumber) {
  const num = Number(periodNumber);
  return DAILY_PERIODS.find((p) => p.period === num) || null;
}

const toMinutes = (timeStr) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(timeStr || '').trim())) return null;
  const [h, m] = String(timeStr).trim().split(':').map(Number);
  return h * 60 + m;
};

export function slotOccupiesPeriod(slot, day, periodMeta) {
  if (!slot || !periodMeta) return false;
  if (String(slot.day || '').trim() !== day) return false;
  const sStart = toMinutes(slot.startTime);
  const sEnd = toMinutes(slot.endTime);
  const pStart = toMinutes(periodMeta.start);
  const pEnd = toMinutes(periodMeta.end);
  if (sStart !== null && sEnd !== null && sEnd > sStart && pStart !== null && pEnd !== null) {
    return sStart < pEnd && sEnd > pStart;
  }
  return Number(slot.period) === periodMeta.period;
}

/**
 * Default campus rooms across buildings A, B, C, D and branches 2..7
 * (all standard tutorial/study rooms — lecture halls H1..H18 are strictly excluded).
 */
export const DEFAULT_CAMPUS_ROOMS = VALID_BUILDINGS.flatMap((building) =>
  VALID_BRANCHES.flatMap((branch) => [
    { roomCode: `${building}${branch}.101`, building, branch },
    { roomCode: `${building}${branch}.201`, building, branch },
  ])
);

export function buildRoomCatalog(offerings = [], studyRooms = []) {
  const map = new Map();
  for (const room of DEFAULT_CAMPUS_ROOMS) {
    map.set(room.roomCode, { ...room, maxCapacity: MAX_ROOM_CAPACITY, isStudyRoom: false });
  }
  for (const offering of offerings) {
    for (const slot of offering.scheduleSlots || []) {
      const parsed = parseRoomCode(slot.location);
      if (!parsed) continue; // automatically excludes lecture halls & non-A..D/2..7 locations
      if (!map.has(parsed.roomCode)) {
        map.set(parsed.roomCode, {
          roomCode: parsed.roomCode,
          building: parsed.building,
          branch: parsed.branch,
          maxCapacity: MAX_ROOM_CAPACITY,
          isStudyRoom: false,
        });
      }
    }
  }
  // Dedicated study rooms come from the database (StudyRoom collection). Inactive ones are left out.
  for (const room of studyRooms) {
    if (room.isActive === false) continue;
    const parsed = parseRoomCode(room.roomCode);
    if (!parsed) continue; // a malformed or lecture-hall code is never offered
    map.set(parsed.roomCode, {
      roomCode: parsed.roomCode,
      building: parsed.building,
      branch: parsed.branch,
      maxCapacity: MAX_ROOM_CAPACITY,
      isStudyRoom: true,
      name: room.name || '',
    });
  }
  return [...map.values()].sort((a, b) => a.roomCode.localeCompare(b.roomCode));
}

// Dedicated study rooms are shared study space only: nobody can lock one for an exclusive meeting.
export function evaluateCellAvailability(academicSlots = [], activeReservations = [], currentStudentId = null, options = {}) {
  const result = evaluateRoomCell(academicSlots, activeReservations, currentStudentId);
  return options.studyOnly ? { ...result, canReserveMeeting: false } : result;
}

function evaluateRoomCell(academicSlots = [], activeReservations = [], currentStudentId = null) {
  if (academicSlots.length > 0) {
    return {
      status: 'occupied_class',
      canReserve: false,
      canReserveStudy: false,
      canReserveMeeting: false,
      usedSeats: MAX_ROOM_CAPACITY,
      remainingSeats: 0,
      studyCount: 0,
      meetingReservation: null,
      alreadyReservedByMe: false,
      myReservationId: null,
    };
  }

  const meeting = activeReservations.find((r) => r.reason === 'Meeting');
  if (meeting) {
    const isMine = currentStudentId && String(meeting.student) === String(currentStudentId);
    return {
      status: 'reserved_meeting',
      canReserve: false,
      canReserveStudy: false,
      canReserveMeeting: false,
      usedSeats: Number(meeting.attendeesCount) || MAX_ROOM_CAPACITY,
      remainingSeats: 0,
      studyCount: 0,
      meetingReservation: {
        id: String(meeting._id),
        attendeesCount: Number(meeting.attendeesCount) || 1,
        isMine: Boolean(isMine),
        hasProof: Boolean(meeting.instructorProof?.fileName),
      },
      alreadyReservedByMe: Boolean(isMine),
      myReservationId: isMine ? String(meeting._id) : null,
    };
  }

  const studyReservations = activeReservations.filter((r) => r.reason === 'Studying');
  const myStudy = currentStudentId
    ? studyReservations.find((r) => String(r.student) === String(currentStudentId))
    : null;
  const usedSeats = studyReservations.reduce((sum, r) => sum + (Number(r.attendeesCount) || 1), 0);
  const remainingSeats = Math.max(0, MAX_ROOM_CAPACITY - usedSeats);

  if (studyReservations.length > 0) {
    const canReserveStudy = remainingSeats > 0 && !myStudy;
    return {
      status: remainingSeats > 0 ? 'study_open' : 'study_full',
      canReserve: canReserveStudy,
      canReserveStudy,
      canReserveMeeting: false,
      usedSeats,
      remainingSeats,
      studyCount: studyReservations.length,
      meetingReservation: null,
      alreadyReservedByMe: Boolean(myStudy),
      myReservationId: myStudy ? String(myStudy._id) : null,
    };
  }

  return {
    status: 'empty',
    canReserve: true,
    canReserveStudy: true,
    canReserveMeeting: true,
    usedSeats: 0,
    remainingSeats: MAX_ROOM_CAPACITY,
    studyCount: 0,
    meetingReservation: null,
    alreadyReservedByMe: false,
    myReservationId: null,
  };
}

export function validateInstructorProof(proof) {
  if (!proof || typeof proof !== 'object') {
    return {
      ok: false,
      code: 'INSTRUCTOR_PROOF_REQUIRED',
      message: 'Instructor proof is required when reserving a room for a meeting.',
      hint: 'Upload a PDF or image (PNG, JPEG, WebP) from your course instructor confirming the meeting.',
    };
  }

  const fileName = String(proof.fileName || '').trim();
  const mimeType = String(proof.mimeType || '').trim().toLowerCase();
  const rawBase64 = String(proof.dataBase64 || '').trim();

  if (!fileName || fileName.length > 200) {
    return {
      ok: false,
      code: 'INVALID_PROOF_FILE',
      message: 'The uploaded instructor proof must have a valid file name.',
      hint: 'Rename the file and upload it again.',
    };
  }

  if (!ALLOWED_PROOF_MIME_TYPES.includes(mimeType)) {
    return {
      ok: false,
      code: 'INVALID_PROOF_TYPE',
      message: 'Unsupported instructor proof file format.',
      hint: 'Upload a PDF, PNG, JPEG, or WebP document.',
    };
  }

  const base64Clean = rawBase64.includes(',') ? rawBase64.split(',').pop().trim() : rawBase64;
  if (!base64Clean || !/^[A-Za-z0-9+/=]+$/.test(base64Clean)) {
    return {
      ok: false,
      code: 'INVALID_PROOF_DATA',
      message: 'The uploaded instructor proof file could not be read.',
      hint: 'Choose a valid file and try uploading again.',
    };
  }

  const decodedBytes = Buffer.from(base64Clean, 'base64').length;
  if (decodedBytes <= 0 || decodedBytes > MAX_PROOF_BYTES) {
    return {
      ok: false,
      code: 'PROOF_TOO_LARGE',
      message: 'Instructor proof file must be between 1 byte and 2 MB.',
      hint: 'Compress the image or PDF to 2 MB or smaller and try again.',
    };
  }

  return {
    ok: true,
    proof: {
      fileName,
      mimeType,
      sizeBytes: decodedBytes,
      dataBase64: base64Clean,
    },
  };
}
