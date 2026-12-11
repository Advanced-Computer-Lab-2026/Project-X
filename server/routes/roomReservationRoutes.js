import express from 'express';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { ROLES } from '../constants/identity.js';
import {
  getEmptyRooms,
  getRoomWeeklySchedule,
  createRoomReservation,
  getMyRoomReservations,
  cancelRoomReservation,
} from '../controllers/roomReservationController.js';

const router = express.Router();
const studentOnly = [requireAuth, requireRoles(ROLES.NORMAL_STUDENT, ROLES.ADVISING_STUDENT)];

router.get('/rooms', studentOnly, getEmptyRooms);
router.get('/rooms/:roomCode/schedule', studentOnly, getRoomWeeklySchedule);
router.get('/me', studentOnly, getMyRoomReservations);
router.post('/', studentOnly, createRoomReservation);
router.delete('/:reservationId', studentOnly, cancelRoomReservation);

export default router;
