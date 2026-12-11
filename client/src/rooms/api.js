import { request } from '../api.js';

const toQuery = (params = {}) => {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      qs.set(key, String(value).trim());
    }
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
};

export const getEmptyRooms = (params = {}, signal) =>
  request(`/room-reservations/rooms${toQuery(params)}`, { signal });

export const getRoomWeeklySchedule = (roomCode, termId, signal) =>
  request(`/room-reservations/rooms/${encodeURIComponent(roomCode)}/schedule${toQuery({ termId })}`, { signal });

export const getMyRoomReservations = (termId, signal) =>
  request(`/room-reservations/me${toQuery({ termId })}`, { signal });

export const createRoomReservation = (payload) =>
  request('/room-reservations', { method: 'POST', body: payload });

export const cancelRoomReservation = (reservationId) =>
  request(`/room-reservations/${encodeURIComponent(reservationId)}`, { method: 'DELETE' });
