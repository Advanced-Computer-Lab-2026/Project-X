import React from 'react';
import { CalendarPlus, Users, Lock, CheckCircle2, Trash2 } from 'lucide-react';
import { DAILY_PERIODS, TEACHING_DAYS } from '../scheduling/timetable.js';

const days = [...TEACHING_DAYS, 'Friday'];

export default function RoomWeeklySchedule({
  room,
  cells = {},
  onReserveSlot,
  onCancelReservation,
  cancellingId = '',
}) {
  return (
    <>
      <p className="room-schedule-note">
        <strong>Schedule guide:</strong> Slots marked <strong>Your class · …</strong> in red clash with your own timetable and cannot be reserved. Red <strong>Meeting</strong> cards are exclusively booked for that slot. All room reservations are <strong>cost-free</strong>.
      </p>

      <div className="schedule-legend" aria-label="Room schedule component colors">
        <span className="legend-lecture">Lecture</span>
        <span className="legend-tutorial">Tutorial</span>
        <span className="legend-lab">Lab</span>
        <span className="legend-study">Study reservation</span>
        <span className="legend-meeting">Meeting (Exclusive)</span>
      </div>

      <div className="student-table-wrap schedule-timetable-wrap">
        <table className="student-table schedule-timetable" aria-label={`Weekly schedule for ${room.roomCode}`}>
          <thead>
            <tr>
              <th scope="col">TIME SLOT</th>
              {days.map((day) => (
                <th scope="col" key={day}>
                  {day}
                  {day === 'Friday' && <small className="table-muted">Day off</small>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAILY_PERIODS.map((period) => (
              <tr key={period.period}>
                <th scope="row">
                  Slot {period.period}
                  <small>{period.start}-{period.end}</small>
                </th>
                {days.map((day) => {
                  if (day === 'Friday') {
                    return (
                      <td key={day} className="room-cell-off" aria-label={`Friday, Slot ${period.period}`}>
                        <span className="table-muted">—</span>
                      </td>
                    );
                  }

                  const cell = cells[`${day}|${period.period}`];
                  const academicSlots = cell?.academicSlots || [];
                  const availability = cell?.availability || {
                    status: 'empty',
                    canReserve: true,
                    canReserveStudy: true,
                    canReserveMeeting: true,
                    usedSeats: 0,
                    remainingSeats: 10,
                  };
                  const clash = cell?.studentClassClash || null;
                  const otherRes = cell?.otherRoomReservation || null;
                  const blockedByStudent = Boolean(clash || otherRes);

                  return (
                    <td key={day} aria-label={`${day}, Slot ${period.period}`}>
                      {/* Occupied by Lecture / Tutorial / Lab */}
                      {academicSlots.map((slot, index) => (
                        <article
                          className={`schedule-slot slot-${String(slot.type).toLowerCase()}`}
                          key={`${slot.slotId || index}-${index}`}
                          title={slot.courseName}
                        >
                          <b>{slot.courseCode}</b>
                          <strong>{slot.startTime}-{slot.endTime}</strong>
                          <span>{slot.type}</span>
                          <span>{slot.location}</span>
                        </article>
                      ))}

                      {/* Exclusive Meeting Reservation */}
                      {academicSlots.length === 0 && availability.status === 'reserved_meeting' && (
                        <article className="schedule-slot slot-meeting">
                          <b><Lock size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />Meeting</b>
                          <strong>{period.start}-{period.end}</strong>
                          <span>{availability.usedSeats} / 10 · Exclusive</span>
                          {availability.alreadyReservedByMe && (
                            <>
                              <span style={{ color: 'var(--teal)', fontWeight: 600 }}>
                                <CheckCircle2 size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                                Reserved by you
                              </span>
                              <button
                                type="button"
                                className="text-button"
                                style={{ marginTop: 4, fontSize: 10, color: 'var(--red)' }}
                                disabled={cancellingId === availability.myReservationId}
                                onClick={() => onCancelReservation(availability.myReservationId)}
                              >
                                <Trash2 size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                                {cancellingId === availability.myReservationId ? 'Cancelling…' : 'Cancel'}
                              </button>
                            </>
                          )}
                        </article>
                      )}

                      {/* Study Reservations (open or full) */}
                      {academicSlots.length === 0 && (availability.status === 'study_open' || availability.status === 'study_full') && (
                        <div className="room-cell-empty">
                          <article className="schedule-slot slot-study">
                            <b><Users size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />Studying</b>
                            <strong>{availability.usedSeats} / 10 seats</strong>
                            <span>{availability.remainingSeats > 0 ? `${availability.remainingSeats} left` : 'Full (10/10)'}</span>
                            {availability.alreadyReservedByMe && (
                              <>
                                <span style={{ color: 'var(--teal)', fontWeight: 600 }}>
                                  <CheckCircle2 size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                                  Reserved by you
                                </span>
                                <button
                                  type="button"
                                  className="text-button"
                                  style={{ marginTop: 4, fontSize: 10, color: 'var(--red)' }}
                                  disabled={cancellingId === availability.myReservationId}
                                  onClick={() => onCancelReservation(availability.myReservationId)}
                                >
                                  <Trash2 size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                                  {cancellingId === availability.myReservationId ? 'Cancelling…' : 'Cancel'}
                                </button>
                              </>
                            )}
                          </article>

                          {availability.canReserve && (
                            blockedByStudent ? (
                              <span
                                className="room-cell-clash"
                                title={
                                  clash
                                    ? `Clashes with your ${clash.courseCode} ${clash.type}`
                                    : `You already reserved ${otherRes.roomCode} during this slot`
                                }
                              >
                                {clash ? `Your class · ${clash.courseCode}` : `Reserved · ${otherRes.roomCode}`}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="reserve-slot-btn"
                                title={`Reserve a study seat in ${room.roomCode}`}
                                onClick={() => onReserveSlot({ day, period: period.period, startTime: period.start, endTime: period.end, availability })}
                              >
                                <CalendarPlus size={13} />
                                Reserve slot
                              </button>
                            )
                          )}
                        </div>
                      )}

                      {/* Completely Empty Slot */}
                      {academicSlots.length === 0 && availability.status === 'empty' && (
                        <div className="room-cell-empty">
                          {blockedByStudent ? (
                            <span
                              className="room-cell-clash"
                              title={
                                clash
                                  ? `Clashes with your ${clash.courseCode} ${clash.type}`
                                  : `You already reserved ${otherRes.roomCode} during this slot`
                              }
                            >
                              {clash ? `Your class · ${clash.courseCode}` : `Reserved · ${otherRes.roomCode}`}
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="reserve-slot-btn"
                              title={`Reserve ${room.roomCode} on ${day}, Slot ${period.period}`}
                              onClick={() => onReserveSlot({ day, period: period.period, startTime: period.start, endTime: period.end, availability })}
                            >
                              <CalendarPlus size={13} />
                              Reserve slot
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
