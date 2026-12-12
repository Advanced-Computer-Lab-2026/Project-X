import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import RoomReservation from '../models/RoomReservation.js';
import StudyRoom from '../models/StudyRoom.js';
import { Student } from '../models/Student.js';
import {
  VALID_BUILDINGS,
  VALID_BRANCHES,
  TEACHING_DAYS,
  DAILY_PERIODS,
  MAX_ROOM_CAPACITY,
  RESERVATION_REASONS,
  parseRoomCode,
  isLectureHall,
  getPeriodMeta,
  slotOccupiesPeriod,
  buildRoomCatalog,
  evaluateCellAvailability,
  validateInstructorProof,
} from '../services/roomFinderService.js';

const fail = (res, status, code, message, hint) =>
  res.status(status).json({ success: false, error: { code, message, hint } });

const isObjectId = (val) => typeof val === 'string' && mongoose.isObjectIdOrHexString(val);

async function resolveTerm(termId) {
  if (termId) {
    if (!isObjectId(termId)) {
      return {
        error: {
          status: 400,
          code: 'INVALID_TERM_ID',
          message: 'The selected academic term identifier is invalid.',
          hint: 'Select an academic term from the dropdown and try again.',
        },
      };
    }
    const found = await AcademicTerm.findById(termId).select('name termStart termEnd').lean();
    if (!found) {
      return {
        error: {
          status: 404,
          code: 'TERM_NOT_FOUND',
          message: 'Academic term not found.',
          hint: 'Refresh the page and choose an available academic term.',
        },
      };
    }
    return { term: found };
  }

  const terms = await AcademicTerm.find().select('name termStart termEnd').sort({ termStart: -1 }).lean();
  if (!terms.length) {
    return {
      error: {
        status: 404,
        code: 'NO_TERMS_AVAILABLE',
        message: 'No academic terms are configured yet.',
        hint: 'Contact an Administrator to configure an academic term before reserving rooms.',
      },
    };
  }
  const now = new Date();
  const active = terms.find((t) => new Date(t.termStart) <= now && now <= new Date(t.termEnd)) || terms[0];
  return { term: active };
}

function collectRoomAcademicSlots(offerings, roomCode, day, periodMeta) {
  const matches = [];
  for (const offering of offerings) {
    const courseCode = offering.course?.code || 'COURSE';
    const courseName = offering.course?.name || '';
    for (const slot of offering.scheduleSlots || []) {
      const parsed = parseRoomCode(slot.location);
      if (!parsed || parsed.roomCode !== roomCode) continue;
      if (slotOccupiesPeriod(slot, day, periodMeta)) {
        matches.push({
          slotId: String(slot._id),
          offeringId: String(offering._id),
          courseCode,
          courseName,
          type: slot.type,
          day: slot.day,
          period: Number(slot.period) || periodMeta.period,
          startTime: slot.startTime || periodMeta.start,
          endTime: slot.endTime || periodMeta.end,
          location: parsed.roomCode,
          group: slot.group || 'All',
          instructor: slot.instructor || '',
        });
      }
    }
  }
  return matches;
}

function findStudentScheduleConflict(schedule, day, periodMeta) {
  if (!schedule || !Array.isArray(schedule.courses)) return null;
  for (const course of schedule.courses) {
    for (const slot of course.slots || []) {
      if (slotOccupiesPeriod(slot, day, periodMeta)) {
        return {
          courseCode: course.courseCode,
          courseName: course.courseName,
          type: slot.type,
          location: slot.location || '',
          startTime: slot.startTime || periodMeta.start,
          endTime: slot.endTime || periodMeta.end,
        };
      }
    }
  }
  return null;
}

function serializeReservation(doc, currentStudentId) {
  return {
    id: String(doc._id),
    academicTerm: String(doc.academicTerm),
    roomCode: doc.roomCode,
    building: doc.building,
    branch: doc.branch,
    day: doc.day,
    period: doc.period,
    startTime: doc.startTime,
    endTime: doc.endTime,
    reason: doc.reason,
    attendeesCount: doc.attendeesCount,
    cost: 0,
    status: doc.status,
    isMine: Boolean(currentStudentId && String(doc.student) === String(currentStudentId)),
    hasInstructorProof: Boolean(doc.instructorProof?.fileName),
    proofFileName: doc.instructorProof?.fileName || null,
    createdAt: doc.createdAt,
  };
}

/**
 * GET /api/room-reservations/rooms
 * Query: termId, building (A-D), branch (2-7), day, period (1-5), q
 */
export async function getEmptyRooms(req, res, next) {
  try {
    const { termId, building, branch, day, period, q, page, limit, type } = req.query;

    const roomType = type ? String(type).trim().toLowerCase() : '';
    if (roomType && roomType !== 'study') {
      return fail(
        res,
        400,
        'INVALID_ROOM_TYPE',
        `Room type "${type}" is not valid.`,
        'Leave the room type empty to see every room, or use "study" to see dedicated study rooms only.'
      );
    }

    const parsedPage = page !== undefined && String(page).trim() !== '' ? Number(page) : 1;
    const parsedLimit = limit !== undefined && String(limit).trim() !== '' ? Number(limit) : 10;
    if (!Number.isInteger(parsedPage) || parsedPage < 1) {
      return fail(
        res,
        400,
        'INVALID_PAGE',
        'Page number must be a positive integer.',
        'Request page 1 or higher.'
      );
    }
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
      return fail(
        res,
        400,
        'INVALID_LIMIT',
        'Page size must be between 1 and 50.',
        'Use the default of 10 rooms per page.'
      );
    }

    const normalizedBuilding = building ? String(building).trim().toUpperCase() : '';
    if (normalizedBuilding && !VALID_BUILDINGS.includes(normalizedBuilding)) {
      return fail(
        res,
        400,
        'INVALID_BUILDING',
        `Building "${building}" is not valid.`,
        'Choose a building from A, B, C, or D.'
      );
    }

    const normalizedBranch = branch !== undefined && String(branch).trim() !== '' ? Number(branch) : null;
    if (normalizedBranch !== null && !VALID_BRANCHES.includes(normalizedBranch)) {
      return fail(
        res,
        400,
        'INVALID_BRANCH',
        `Building branch "${branch}" is not valid.`,
        'Choose a building branch between 2 and 7.'
      );
    }

    const normalizedDay = day ? String(day).trim() : '';
    if (normalizedDay && !TEACHING_DAYS.includes(normalizedDay)) {
      return fail(
        res,
        400,
        'INVALID_DAY',
        `Day "${day}" is not a valid campus teaching day.`,
        'Choose a day from Saturday through Thursday.'
      );
    }

    const normalizedPeriod = period !== undefined && String(period).trim() !== '' ? Number(period) : null;
    if (normalizedPeriod !== null && !getPeriodMeta(normalizedPeriod)) {
      return fail(
        res,
        400,
        'INVALID_PERIOD',
        `Time slot "${period}" is not valid.`,
        'Choose a time slot between 1 and 5.'
      );
    }

    const { term, error: termError } = await resolveTerm(termId);
    if (termError) return fail(res, termError.status, termError.code, termError.message, termError.hint);

    const [offerings, reservations, studentSchedule, studyRooms] = await Promise.all([
      CourseOffering.find({ academicTerm: term._id, status: { $ne: 'Cancelled' } })
        .populate('course', 'code name')
        .select('course scheduleSlots')
        .lean(),
      RoomReservation.find({ academicTerm: term._id, status: 'Active' }).lean(),
      StudentSchedule.findOne({ student: req.user.id, academicTerm: term._id }).lean(),
      StudyRoom.find({ isActive: true }).lean(),
    ]);

    const catalog = buildRoomCatalog(offerings, studyRooms);
    const searchQuery = String(q || '').trim().toUpperCase();

    // Index reservations by roomCode -> `${day}:${period}`
    const resByRoomSlot = new Map();
    for (const r of reservations) {
      const key = `${r.roomCode}|${r.day}|${r.period}`;
      if (!resByRoomSlot.has(key)) resByRoomSlot.set(key, []);
      resByRoomSlot.get(key).push(r);
    }

    // Index academic slots by roomCode -> `${day}:${period}`
    const acadByRoomSlot = new Map();
    for (const offering of offerings) {
      const courseCode = offering.course?.code || 'COURSE';
      const courseName = offering.course?.name || '';
      for (const slot of offering.scheduleSlots || []) {
        const parsed = parseRoomCode(slot.location);
        if (!parsed) continue;
        for (const p of DAILY_PERIODS) {
          if (slotOccupiesPeriod(slot, slot.day, p)) {
            const key = `${parsed.roomCode}|${slot.day}|${p.period}`;
            if (!acadByRoomSlot.has(key)) acadByRoomSlot.set(key, []);
            acadByRoomSlot.get(key).push({ courseCode, courseName, type: slot.type });
          }
        }
      }
    }

    const targetDays = normalizedDay ? [normalizedDay] : TEACHING_DAYS;
    const targetPeriods = normalizedPeriod ? [getPeriodMeta(normalizedPeriod)] : DAILY_PERIODS;

    const results = [];
    for (const room of catalog) {
      if (roomType === 'study' && !room.isStudyRoom) continue;
      if (normalizedBuilding && room.building !== normalizedBuilding) continue;
      if (normalizedBranch !== null && room.branch !== normalizedBranch) continue;
      if (searchQuery) {
        const haystack = `${room.roomCode} ${room.name || ''} BUILDING ${room.building} ${room.building}${room.branch}`.toUpperCase();
        if (!haystack.includes(searchQuery)) continue;
      }

      let emptySlotsCount = 0;
      let studyOpenSlotsCount = 0;
      let occupiedSlotsCount = 0;
      let matchingSlot = null;

      for (const d of targetDays) {
        for (const p of targetPeriods) {
          const key = `${room.roomCode}|${d}|${p.period}`;
          const acad = acadByRoomSlot.get(key) || [];
          const activeRes = resByRoomSlot.get(key) || [];
          const evalResult = evaluateCellAvailability(acad, activeRes, req.user.id, { studyOnly: room.isStudyRoom });

          if (evalResult.status === 'empty') emptySlotsCount += 1;
          else if (evalResult.status === 'study_open') studyOpenSlotsCount += 1;
          else occupiedSlotsCount += 1;

          if (normalizedDay && normalizedPeriod) {
            const myClassConflict = findStudentScheduleConflict(studentSchedule, d, p);
            matchingSlot = {
              day: d,
              period: p.period,
              startTime: p.start,
              endTime: p.end,
              ...evalResult,
              studentClash: myClassConflict,
            };
          }
        }
      }

      const availableCount = emptySlotsCount + studyOpenSlotsCount;
      // When filtering by a specific day/period (or browsing empty rooms), only show rooms with at least one reservable slot
      if (availableCount === 0) continue;

      results.push({
        roomCode: room.roomCode,
        building: room.building,
        branch: room.branch,
        maxCapacity: MAX_ROOM_CAPACITY,
        cost: 0,
        isStudyRoom: Boolean(room.isStudyRoom),
        name: room.name || '',
        emptySlotsCount,
        studyOpenSlotsCount,
        availableSlotsCount: availableCount,
        occupiedSlotsCount,
        totalCheckedSlots: targetDays.length * targetPeriods.length,
        matchingSlot,
      });
    }

    const total = results.length;
    const totalPages = Math.max(1, Math.ceil(total / parsedLimit));
    const safePage = Math.min(parsedPage, totalPages);
    const startIndex = (safePage - 1) * parsedLimit;
    const paginatedRooms = results.slice(startIndex, startIndex + parsedLimit);

    return res.json({
      success: true,
      data: {
        term: { id: String(term._id), name: term.name },
        filters: {
          building: normalizedBuilding,
          branch: normalizedBranch,
          day: normalizedDay,
          period: normalizedPeriod,
          q: q ? String(q).trim() : '',
          type: roomType,
        },
        pagination: {
          page: safePage,
          limit: parsedLimit,
          total,
          totalPages,
        },
        rooms: paginatedRooms,
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/room-reservations/rooms/:roomCode/schedule
 * Query: termId
 */
export async function getRoomWeeklySchedule(req, res, next) {
  try {
    const rawCode = String(req.params.roomCode || '').trim();
    if (isLectureHall(rawCode)) {
      return fail(
        res,
        400,
        'LECTURE_HALL_NOT_RESERVABLE',
        'Lecture halls are excluded from the Empty Room Finder and cannot be reserved.',
        'Select a standard room in buildings A, B, C, or D (branches 2–7).'
      );
    }

    const parsed = parseRoomCode(rawCode);
    if (!parsed) {
      return fail(
        res,
        400,
        'INVALID_ROOM_CODE',
        `Room "${rawCode}" is not a valid reservable campus room.`,
        'Use a valid room code in buildings A–D, branches 2–7 (for example, C7.201).'
      );
    }

    const { term, error: termError } = await resolveTerm(req.query.termId);
    if (termError) return fail(res, termError.status, termError.code, termError.message, termError.hint);

    const [offerings, roomReservations, myAllReservations, studentSchedule, studyRoom] = await Promise.all([
      CourseOffering.find({ academicTerm: term._id, status: { $ne: 'Cancelled' } })
        .populate('course', 'code name')
        .select('course scheduleSlots')
        .lean(),
      RoomReservation.find({
        academicTerm: term._id,
        roomCode: parsed.roomCode,
        status: 'Active',
      }).lean(),
      RoomReservation.find({
        academicTerm: term._id,
        student: req.user.id,
        status: 'Active',
      }).lean(),
      StudentSchedule.findOne({ student: req.user.id, academicTerm: term._id }).lean(),
      StudyRoom.findOne({ roomCode: parsed.roomCode, isActive: true }).lean(),
    ]);

    const cells = {};
    for (const day of TEACHING_DAYS) {
      for (const periodMeta of DAILY_PERIODS) {
        const key = `${day}|${periodMeta.period}`;
        const academicSlots = collectRoomAcademicSlots(offerings, parsed.roomCode, day, periodMeta);
        const activeRes = roomReservations.filter((r) => r.day === day && Number(r.period) === periodMeta.period);
        const availability = evaluateCellAvailability(academicSlots, activeRes, req.user.id, { studyOnly: Boolean(studyRoom) });
        const studentClassClash = findStudentScheduleConflict(studentSchedule, day, periodMeta);
        const otherRoomReservation = myAllReservations.find(
          (r) => r.day === day && Number(r.period) === periodMeta.period && r.roomCode !== parsed.roomCode
        );

        cells[key] = {
          day,
          period: periodMeta.period,
          startTime: periodMeta.start,
          endTime: periodMeta.end,
          academicSlots,
          reservations: activeRes.map((r) => serializeReservation(r, req.user.id)),
          availability,
          studentClassClash,
          otherRoomReservation: otherRoomReservation
            ? { id: String(otherRoomReservation._id), roomCode: otherRoomReservation.roomCode, reason: otherRoomReservation.reason }
            : null,
        };
      }
    }

    return res.json({
      success: true,
      data: {
        term: { id: String(term._id), name: term.name },
        room: {
          roomCode: parsed.roomCode,
          building: parsed.building,
          branch: parsed.branch,
          maxCapacity: MAX_ROOM_CAPACITY,
          cost: 0,
          isStudyRoom: Boolean(studyRoom),
          name: studyRoom?.name || '',
        },
        cells,
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/room-reservations
 * Body: { termId, roomCode, day, period, reason, attendeesCount, instructorProof }
 */
export async function createRoomReservation(req, res, next) {
  try {
    const { termId, roomCode, day, period, reason, attendeesCount, instructorProof } = req.body || {};

    const rawCode = String(roomCode || '').trim();
    if (isLectureHall(rawCode)) {
      return fail(
        res,
        400,
        'LECTURE_HALL_NOT_RESERVABLE',
        'Lecture halls cannot be reserved through the Empty Room Finder.',
        'Select a standard room in buildings A, B, C, or D (branches 2–7).'
      );
    }

    const parsed = parseRoomCode(rawCode);
    if (!parsed) {
      return fail(
        res,
        400,
        'INVALID_ROOM_CODE',
        'A valid room code in buildings A–D (branches 2–7) is required.',
        'Choose an available room from the Empty Room Finder list.'
      );
    }

    const normalizedDay = String(day || '').trim();
    if (!TEACHING_DAYS.includes(normalizedDay)) {
      return fail(
        res,
        400,
        'INVALID_DAY',
        'Please select a valid teaching day (Saturday through Thursday).',
        'Friday is a campus day off and cannot be reserved.'
      );
    }

    const periodMeta = getPeriodMeta(period);
    if (!periodMeta) {
      return fail(
        res,
        400,
        'INVALID_PERIOD',
        'Please select a valid time slot (Slot 1 to Slot 5).',
        'Choose one of the 5 standard daily periods.'
      );
    }

    const normalizedReason = String(reason || '').trim();
    if (!RESERVATION_REASONS.includes(normalizedReason)) {
      return fail(
        res,
        400,
        'INVALID_REASON',
        'Reservation reason must be either "Studying" or "Meeting".',
        'Select Studying or Meeting in the reservation form.'
      );
    }

    // Dedicated study rooms: closed ones cannot be booked, and none can be locked for a meeting.
    const studyRoom = await StudyRoom.findOne({ roomCode: parsed.roomCode }).lean();
    if (studyRoom && !studyRoom.isActive) {
      return fail(
        res,
        409,
        'STUDY_ROOM_CLOSED',
        `${parsed.roomCode} is currently closed and cannot be reserved.`,
        'Pick another study room from the Empty Room Finder.'
      );
    }
    if (studyRoom && normalizedReason === 'Meeting') {
      return fail(
        res,
        409,
        'STUDY_ROOM_STUDY_ONLY',
        `${parsed.roomCode} is a dedicated study room and cannot be reserved for a meeting.`,
        'Reserve a study seat instead, or pick an ordinary empty room for a meeting.'
      );
    }

    let finalAttendees = 1;
    let validatedProof = null;

    if (normalizedReason === 'Meeting') {
      const count = Number(attendeesCount);
      if (!Number.isInteger(count) || count < 1 || count > MAX_ROOM_CAPACITY) {
        return fail(
          res,
          400,
          'INVALID_ATTENDEES_COUNT',
          `For a meeting reservation, the number of students present must be between 1 and ${MAX_ROOM_CAPACITY}.`,
          'Select the number of students attending (1 to 10).'
        );
      }
      finalAttendees = count;

      const proofCheck = validateInstructorProof(instructorProof);
      if (!proofCheck.ok) {
        return fail(res, 400, proofCheck.code, proofCheck.message, proofCheck.hint);
      }
      validatedProof = proofCheck.proof;
    }

    const { term, error: termError } = await resolveTerm(termId);
    if (termError) return fail(res, termError.status, termError.code, termError.message, termError.hint);

    const [offerings, studentSchedule, existingRoomRes, mySameSlotRes, studentDoc] = await Promise.all([
      CourseOffering.find({ academicTerm: term._id, status: { $ne: 'Cancelled' } })
        .populate('course', 'code name')
        .select('course scheduleSlots')
        .lean(),
      StudentSchedule.findOne({ student: req.user.id, academicTerm: term._id }).lean(),
      RoomReservation.find({
        academicTerm: term._id,
        roomCode: parsed.roomCode,
        day: normalizedDay,
        period: periodMeta.period,
        status: 'Active',
      }).lean(),
      RoomReservation.findOne({
        academicTerm: term._id,
        student: req.user.id,
        day: normalizedDay,
        period: periodMeta.period,
        status: 'Active',
      }).lean(),
      Student.findById(req.user.id).select('studentId fullName').lean(),
    ]);

    // 1. Check if the room has any Lecture, Tutorial, or Lab scheduled in this slot
    const roomClassConflicts = collectRoomAcademicSlots(offerings, parsed.roomCode, normalizedDay, periodMeta);
    if (roomClassConflicts.length > 0) {
      const first = roomClassConflicts[0];
      return fail(
        res,
        409,
        'ROOM_CLASS_CONFLICT',
        `${parsed.roomCode} is occupied by ${first.courseCode} (${first.type}) on ${normalizedDay}, Slot ${periodMeta.period}.`,
        'Choose another empty slot or a different room.'
      );
    }

    // 2. Check if the student's own schedule has a Lecture, Tutorial, or Lab during this slot
    const studentConflict = findStudentScheduleConflict(studentSchedule, normalizedDay, periodMeta);
    if (studentConflict) {
      return fail(
        res,
        409,
        'STUDENT_SCHEDULE_CONFLICT',
        `This slot clashes with your ${studentConflict.courseCode} ${studentConflict.type} on ${normalizedDay} (${studentConflict.startTime}–${studentConflict.endTime}).`,
        'Pick a time slot where you do not have a scheduled lecture, tutorial, or lab.'
      );
    }

    // 3. Check if the student already has a reservation during this exact day & period
    if (mySameSlotRes) {
      return fail(
        res,
        409,
        'STUDENT_ALREADY_RESERVED',
        mySameSlotRes.roomCode === parsed.roomCode
          ? `You already have an active reservation in ${parsed.roomCode} for ${normalizedDay}, Slot ${periodMeta.period}.`
          : `You already have an active room reservation in ${mySameSlotRes.roomCode} on ${normalizedDay}, Slot ${periodMeta.period}.`,
        'Cancel your existing reservation for that time slot first if you want to switch rooms.'
      );
    }

    // 4. Check room exclusivity & max capacity (10)
    const existingMeeting = existingRoomRes.find((r) => r.reason === 'Meeting');
    if (existingMeeting) {
      return fail(
        res,
        409,
        'ROOM_RESERVED_MEETING',
        `${parsed.roomCode} is already exclusively reserved for a meeting on ${normalizedDay}, Slot ${periodMeta.period}.`,
        'Choose another empty room or time slot.'
      );
    }

    if (normalizedReason === 'Meeting' && existingRoomRes.length > 0) {
      return fail(
        res,
        409,
        'ROOM_NOT_EMPTY_FOR_MEETING',
        `${parsed.roomCode} already has ${existingRoomRes.length} student(s) reserved for studying during this slot, so it cannot be booked exclusively for a meeting.`,
        'Select a completely empty slot for a meeting, or reserve this slot for Studying instead.'
      );
    }

    if (normalizedReason === 'Studying') {
      const usedSeats = existingRoomRes.reduce((sum, r) => sum + (Number(r.attendeesCount) || 1), 0);
      if (usedSeats >= MAX_ROOM_CAPACITY) {
        return fail(
          res,
          409,
          'ROOM_CAPACITY_FULL',
          `${parsed.roomCode} has reached its maximum study capacity of ${MAX_ROOM_CAPACITY} students for ${normalizedDay}, Slot ${periodMeta.period}.`,
          'Pick another room or time slot with available seats.'
        );
      }
    }

    const created = await RoomReservation.create({
      academicTerm: term._id,
      roomCode: parsed.roomCode,
      building: parsed.building,
      branch: parsed.branch,
      day: normalizedDay,
      period: periodMeta.period,
      startTime: periodMeta.start,
      endTime: periodMeta.end,
      student: req.user.id,
      studentName: studentDoc?.fullName || req.user.fullName || '',
      studentId: studentDoc?.studentId || '',
      reason: normalizedReason,
      attendeesCount: finalAttendees,
      cost: 0,
      instructorProof: validatedProof,
      status: 'Active',
    });

    return res.status(201).json({
      success: true,
      data: {
        reservation: serializeReservation(created, req.user.id),
        message:
          normalizedReason === 'Meeting'
            ? `${parsed.roomCode} reserved exclusively for a meeting (${finalAttendees} student${finalAttendees > 1 ? 's' : ''}) on ${normalizedDay}, Slot ${periodMeta.period}.`
            : `Study seat reserved in ${parsed.roomCode} on ${normalizedDay}, Slot ${periodMeta.period} (free).`,
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/room-reservations/me
 * Query: termId
 */
export async function getMyRoomReservations(req, res, next) {
  try {
    const { term, error: termError } = await resolveTerm(req.query.termId);
    if (termError) return fail(res, termError.status, termError.code, termError.message, termError.hint);

    const reservations = await RoomReservation.find({
      academicTerm: term._id,
      student: req.user.id,
      status: 'Active',
    })
      .sort({ day: 1, period: 1, createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      data: {
        term: { id: String(term._id), name: term.name },
        reservations: reservations.map((r) => serializeReservation(r, req.user.id)),
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * DELETE /api/room-reservations/:reservationId
 */
export async function cancelRoomReservation(req, res, next) {
  try {
    const { reservationId } = req.params;
    if (!isObjectId(reservationId)) {
      return fail(
        res,
        400,
        'INVALID_RESERVATION_ID',
        'The reservation identifier is invalid.',
        'Refresh your reservations list and try again.'
      );
    }

    const reservation = await RoomReservation.findOneAndUpdate(
      { _id: reservationId, student: req.user.id, status: 'Active' },
      { $set: { status: 'Cancelled', cancelledAt: new Date() } },
      { new: true }
    ).lean();

    if (!reservation) {
      return fail(
        res,
        404,
        'RESERVATION_NOT_FOUND',
        'Active reservation not found.',
        'It may have already been cancelled.'
      );
    }

    return res.json({
      success: true,
      data: {
        reservation: serializeReservation(reservation, req.user.id),
        message: `Reservation for ${reservation.roomCode} (${reservation.day}, Slot ${reservation.period}) has been cancelled.`,
      },
    });
  } catch (error) {
    return next(error);
  }
}
