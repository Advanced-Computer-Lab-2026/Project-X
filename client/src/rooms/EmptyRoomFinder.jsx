import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  FileCheck2,
  LoaderCircle,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { getAcademicTerms } from '../api.js';
import { defaultTermId } from '../scheduling/ProcessedSchedule.jsx';
import { DAILY_PERIODS, TEACHING_DAYS } from '../scheduling/timetable.js';
import {
  getEmptyRooms,
  getRoomWeeklySchedule,
  getMyRoomReservations,
  cancelRoomReservation,
} from './api.js';
import RoomWeeklySchedule from './RoomWeeklySchedule.jsx';
import ReserveRoomModal from './ReserveRoomModal.jsx';
import '../scheduling/schedule.css';
import './roomFinder.css';

const BUILDINGS = ['A', 'B', 'C', 'D'];
const BRANCHES = [2, 3, 4, 5, 6, 7];

export default function EmptyRoomFinder() {
  const [terms, setTerms] = useState([]);
  const [termId, setTermId] = useState('');
  const [termsError, setTermsError] = useState('');

  const [tab, setTab] = useState('finder'); // 'finder' | 'mine'
  const [searchInput, setSearchInput] = useState('');
  const [building, setBuilding] = useState('');
  const [branch, setBranch] = useState('');
  const [day, setDay] = useState('');
  const [period, setPeriod] = useState('');
  const [roomType, setRoomType] = useState(''); // '' = all rooms, 'study' = dedicated study rooms only

  const [rooms, setRooms] = useState([]);
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [roomsError, setRoomsError] = useState('');

  const [myReservations, setMyReservations] = useState([]);
  const [myLoading, setMyLoading] = useState(false);

  const [selectedRoomCode, setSelectedRoomCode] = useState('');
  const [roomSchedule, setRoomSchedule] = useState(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState('');

  const [reserveTarget, setReserveTarget] = useState(null); // { room, slot }
  const [cancellingId, setCancellingId] = useState('');
  const [feedback, setFeedback] = useState('');

  // Load academic terms
  useEffect(() => {
    let active = true;
    getAcademicTerms()
      .then((list) => {
        if (!active) return;
        const arr = Array.isArray(list) ? list : [];
        setTerms(arr);
        setTermId((current) => current || defaultTermId(arr));
      })
      .catch((err) => {
        if (active) setTermsError([err.message, err.hint].filter(Boolean).join(' '));
      });
    return () => { active = false; };
  }, []);

  const loadRooms = useCallback(async (signal) => {
    if (!termId) return;
    setRoomsLoading(true);
    setRoomsError('');
    try {
      const data = await getEmptyRooms(
        { termId, building, branch, day, period, type: roomType, q: searchInput, page, limit: pageSize },
        signal
      );
      setRooms(data?.rooms || []);
      setPagination(
        data?.pagination || {
          page,
          limit: pageSize,
          total: (data?.rooms || []).length,
          totalPages: 1,
        }
      );
    } catch (err) {
      if (err.name !== 'AbortError') {
        setRoomsError([err.message, err.hint].filter(Boolean).join(' '));
      }
    } finally {
      if (!signal?.aborted) setRoomsLoading(false);
    }
  }, [termId, building, branch, day, period, roomType, searchInput, page, pageSize]);

  const loadMyReservations = useCallback(async (signal) => {
    if (!termId) return;
    setMyLoading(true);
    try {
      const data = await getMyRoomReservations(termId, signal);
      setMyReservations(data?.reservations || []);
    } catch {
      // Non-blocking
    } finally {
      if (!signal?.aborted) setMyLoading(false);
    }
  }, [termId]);

  const loadRoomSchedule = useCallback(async (roomCode, signal) => {
    if (!termId || !roomCode) return;
    setScheduleLoading(true);
    setScheduleError('');
    try {
      const data = await getRoomWeeklySchedule(roomCode, termId, signal);
      setRoomSchedule(data);
    } catch (err) {
      if (err.name !== 'AbortError') {
        setScheduleError([err.message, err.hint].filter(Boolean).join(' '));
      }
    } finally {
      if (!signal?.aborted) setScheduleLoading(false);
    }
  }, [termId]);

  useEffect(() => {
    const controller = new AbortController();
    loadRooms(controller.signal);
    return () => controller.abort();
  }, [loadRooms]);

  useEffect(() => {
    const controller = new AbortController();
    loadMyReservations(controller.signal);
    return () => controller.abort();
  }, [loadMyReservations]);

  useEffect(() => {
    if (!selectedRoomCode) {
      setRoomSchedule(null);
      return undefined;
    }
    const controller = new AbortController();
    loadRoomSchedule(selectedRoomCode, controller.signal);
    return () => controller.abort();
  }, [selectedRoomCode, loadRoomSchedule]);

  const clearFilters = () => {
    setSearchInput('');
    setBuilding('');
    setBranch('');
    setDay('');
    setPeriod('');
    setRoomType('');
    setPage(1);
  };

  const handleReserved = (data) => {
    setReserveTarget(null);
    setFeedback(data?.message || 'Room slot reserved successfully (free).');
    loadRooms();
    loadMyReservations();
    if (selectedRoomCode) loadRoomSchedule(selectedRoomCode);
  };

  const handleCancelReservation = async (reservationId) => {
    if (!reservationId) return;
    setCancellingId(reservationId);
    setFeedback('');
    try {
      const data = await cancelRoomReservation(reservationId);
      setFeedback(data?.message || 'Reservation cancelled.');
      loadRooms();
      loadMyReservations();
      if (selectedRoomCode) loadRoomSchedule(selectedRoomCode);
    } catch (err) {
      setRoomsError([err.message, err.hint].filter(Boolean).join(' '));
    } finally {
      setCancellingId('');
    }
  };

  const hasActiveFilters = Boolean(searchInput || building || branch || day || period || roomType);

  return (
    <main className="room-finder-page scheduling-workspace">
      <div className="room-finder-head">
        <div>
          <div className="eyebrow">CAMPUS SPACES · EMPTY ROOM FINDER</div>
          <h2 style={{ margin: '4px 0 6px' }}>
            Empty room finder<span className="title-period">.</span>
          </h2>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
            Browse empty campus rooms across buildings A–D (branches 2–7) and reserve a slot for studying or a meeting at no cost. Lecture halls are excluded.
          </p>
        </div>

        <label className="schedule-term-picker">
          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)', alignSelf: 'center', marginRight: 10 }}>
            ACADEMIC TERM
          </span>
          <select
            className="filter-select"
            aria-label="Academic term"
            value={termId}
            onChange={(e) => {
              setTermId(e.target.value);
              setSelectedRoomCode('');
              setPage(1);
            }}
            disabled={!terms.length}
          >
            {!terms.length && <option value="">Loading terms…</option>}
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {termsError && (
        <div className="api-error" role="alert" style={{ marginBottom: 16 }}>
          <b>Could not load academic terms.</b>
          <span>{termsError}</span>
        </div>
      )}

      {feedback && (
        <div className="room-success-banner" role="status">
          <CheckCircle2 size={18} style={{ flex: 'none' }} />
          <span style={{ flex: 1 }}>{feedback}</span>
          <button
            type="button"
            className="text-button"
            aria-label="Dismiss message"
            onClick={() => setFeedback('')}
          >
            <X size={15} />
          </button>
        </div>
      )}

      <div className="room-finder-tabs" role="tablist" aria-label="Empty room finder views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'finder'}
          className={`room-finder-tab ${tab === 'finder' ? 'active' : ''}`}
          onClick={() => setTab('finder')}
        >
          <DoorOpen size={15} />
          Find empty rooms
          <span className="tab-pill">{pagination.total}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'mine'}
          className={`room-finder-tab ${tab === 'mine' ? 'active' : ''}`}
          onClick={() => {
            setTab('mine');
            setSelectedRoomCode('');
          }}
        >
          <CalendarDays size={15} />
          My reservations
          <span className="tab-pill">{myReservations.length}</span>
        </button>
      </div>

      {/* TAB 1: FINDER & WEEKLY ROOM SCHEDULE */}
      {tab === 'finder' && !selectedRoomCode && (
        <div className="directory-panel">
          <div className="room-filters-bar">
            <label className="room-filter-field">
              Search room
              <div className="room-search-input">
                <Search size={14} />
                <input
                  type="text"
                  placeholder="e.g. C7.201, B3..."
                  value={searchInput}
                  onChange={(e) => { setSearchInput(e.target.value); setPage(1); }}
                />
              </div>
            </label>

            <label className="room-filter-field">
              Room type
              <select value={roomType} onChange={(e) => { setRoomType(e.target.value); setPage(1); }}>
                <option value="">All rooms</option>
                <option value="study">Study rooms only</option>
              </select>
            </label>

            <label className="room-filter-field">
              Building
              <select value={building} onChange={(e) => { setBuilding(e.target.value); setPage(1); }}>
                <option value="">All buildings (A–D)</option>
                {BUILDINGS.map((b) => (
                  <option key={b} value={b}>
                    Building {b}
                  </option>
                ))}
              </select>
            </label>

            <label className="room-filter-field">
              Building branch
              <select value={branch} onChange={(e) => { setBranch(e.target.value); setPage(1); }}>
                <option value="">All branches (2–7)</option>
                {BRANCHES.map((br) => (
                  <option key={br} value={br}>
                    Branch {br}
                  </option>
                ))}
              </select>
            </label>

            <label className="room-filter-field">
              Day
              <select value={day} onChange={(e) => { setDay(e.target.value); setPage(1); }}>
                <option value="">Any teaching day</option>
                {TEACHING_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>

            <label className="room-filter-field">
              Time slot
              <select value={period} onChange={(e) => { setPeriod(e.target.value); setPage(1); }}>
                <option value="">Any time slot</option>
                {DAILY_PERIODS.map((p) => (
                  <option key={p.period} value={p.period}>
                    Slot {p.period} ({p.start}–{p.end})
                  </option>
                ))}
              </select>
            </label>

            <div style={{ display: 'flex', gap: 8 }}>
              {hasActiveFilters && (
                <button type="button" className="subtle-button" onClick={clearFilters}>
                  Clear
                </button>
              )}
              <button
                type="button"
                className="subtle-button"
                aria-label="Refresh rooms"
                onClick={() => loadRooms()}
                disabled={roomsLoading}
              >
                <RefreshCw size={14} />
              </button>
            </div>
          </div>

          <div className="room-info-strip">
            <span>
              <strong>All room reservations are cost-free</strong> · Max 10 students per room · Studying allows shared seats; Meetings lock the room exclusively (instructor proof required).
            </span>
            <span>{pagination.total} room{pagination.total === 1 ? '' : 's'} available</span>
          </div>

          {roomsError && (
            <div className="api-error" role="alert">
              <b>Could not load rooms.</b>
              <span>{roomsError}</span>
              <button type="button" className="text-button" onClick={() => loadRooms()}>
                Retry
              </button>
            </div>
          )}

          {roomsLoading && rooms.length === 0 && (
            <div className="empty-state" role="status">
              <LoaderCircle size={22} />
              <b>Checking room availability…</b>
              <span>Cross-referencing course offerings and active student reservations.</span>
            </div>
          )}

          {!roomsLoading && !roomsError && rooms.length === 0 && (
            <div className="empty-state">
              <Building2 size={22} />
              <b>No empty rooms match these filters</b>
              <span>Try choosing a different building, branch, day, or time slot.</span>
              {hasActiveFilters && (
                <button type="button" className="text-button" onClick={clearFilters}>
                  Clear filters
                </button>
              )}
            </div>
          )}

          {rooms.length > 0 && (
            <div className="student-table-wrap">
              <table className="student-table" aria-label="Available campus rooms">
                <thead>
                  <tr>
                    <th scope="col">ROOM</th>
                    <th scope="col">BUILDING &amp; BRANCH</th>
                    <th scope="col">AVAILABILITY</th>
                    <th scope="col" style={{ textAlign: 'center' }}>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {rooms.map((room) => {
                    const mSlot = room.matchingSlot;
                    const quickReserveBlocked = Boolean(
                      !mSlot || !mSlot.canReserve || mSlot.studentClash
                    );
                    return (
                      <tr key={room.roomCode}>
                        <td>
                          <div className="room-badge-row">
                            <b>{room.roomCode}</b>
                            {room.isStudyRoom && <span className="room-badge study">Study room</span>}
                          </div>
                        </td>
                        <td>
                          Building {room.building} <span className="table-muted">·</span> Branch {room.branch}
                        </td>
                        <td>
                          {mSlot ? (
                            mSlot.status === 'empty' ? (
                              <span className="room-badge free">
                                Empty · {mSlot.remainingSeats}/10 seats free
                              </span>
                            ) : (
                              <span className="room-badge study">
                                Studying · {mSlot.usedSeats}/10 seats ({mSlot.remainingSeats} left)
                              </span>
                            )
                          ) : (
                            <span className="room-badge free">
                              {room.availableSlotsCount} / {room.totalCheckedSlots} slots open
                            </span>
                          )}
                          {mSlot?.studentClash && (
                            <div style={{ color: 'var(--red)', fontSize: 11, marginTop: 4 }}>
                              Clashes with your {mSlot.studentClash.courseCode} {mSlot.studentClash.type}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="room-row-actions">
                            <button
                              type="button"
                              className="subtle-button"
                              title={`View weekly schedule for ${room.roomCode}`}
                              onClick={() => setSelectedRoomCode(room.roomCode)}
                            >
                              <CalendarDays size={14} />
                              Weekly schedule
                            </button>
                            {mSlot && (
                              <button
                                type="button"
                                className="btn-primary room-reserve-btn"
                                disabled={quickReserveBlocked}
                                title={
                                  mSlot.studentClash
                                    ? `Clashes with your ${mSlot.studentClash.courseCode} ${mSlot.studentClash.type}`
                                    : !mSlot.canReserve
                                      ? 'You already reserved this slot or it is full'
                                      : `Reserve ${room.roomCode} for ${mSlot.day}, Slot ${mSlot.period}`
                                }
                                onClick={() =>
                                  setReserveTarget({
                                    room,
                                    slot: {
                                      day: mSlot.day,
                                      period: mSlot.period,
                                      startTime: mSlot.startTime,
                                      endTime: mSlot.endTime,
                                      availability: mSlot,
                                    },
                                  })
                                }
                              >
                                <CalendarPlus size={14} />
                                Reserve slot
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {pagination.total > 0 && (
            <div className="table-footer" style={{ padding: '12px 18px', marginTop: 0 }}>
              <span>
                Showing {(pagination.page - 1) * pagination.limit + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} rooms
              </span>
              <div className="pagination">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={pagination.page <= 1 || roomsLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={15} />
                </button>
                <span>
                  {pagination.page} <i>/</i> {pagination.totalPages}
                </span>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={pagination.page >= pagination.totalPages || roomsLoading}
                  onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* WEEKLY SCHEDULE VIEW FOR SELECTED ROOM */}
      {tab === 'finder' && selectedRoomCode && (
        <div className="directory-panel schedule-block">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button
                type="button"
                className="subtle-button"
                onClick={() => setSelectedRoomCode('')}
              >
                <ArrowLeft size={15} />
                Back to rooms
              </button>
              <div>
                <h3 style={{ margin: 0 }}>
                  {selectedRoomCode} — Weekly room schedule
                </h3>
                {roomSchedule?.room && (
                  <p className="schedule-help">
                    Building {roomSchedule.room.building} · Branch {roomSchedule.room.branch} · Max {roomSchedule.room.maxCapacity} students · Free reservation
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              className="subtle-button"
              onClick={() => loadRoomSchedule(selectedRoomCode)}
              disabled={scheduleLoading}
            >
              <RefreshCw size={14} />
              Refresh schedule
            </button>
          </div>

          {scheduleError && (
            <div className="api-error" role="alert">
              <b>Could not load room schedule.</b>
              <span>{scheduleError}</span>
              <button type="button" className="text-button" onClick={() => loadRoomSchedule(selectedRoomCode)}>
                Retry
              </button>
            </div>
          )}

          {scheduleLoading && !roomSchedule && (
            <div className="empty-state" role="status">
              <LoaderCircle size={22} />
              <b>Loading weekly schedule for {selectedRoomCode}…</b>
              <span>Checking lectures, tutorials, labs, and active room reservations.</span>
            </div>
          )}

          {roomSchedule && (
            <RoomWeeklySchedule
              room={roomSchedule.room}
              cells={roomSchedule.cells}
              cancellingId={cancellingId}
              onCancelReservation={handleCancelReservation}
              onReserveSlot={(slot) => setReserveTarget({ room: roomSchedule.room, slot })}
            />
          )}
        </div>
      )}

      {/* TAB 2: MY RESERVATIONS */}
      {tab === 'mine' && (
        <div className="directory-panel">
          <div className="room-info-strip">
            <span>
              <strong>Your active reservations</strong> for the selected academic term. <strong>All room reservations are cost-free.</strong>
            </span>
            <button
              type="button"
              className="subtle-button"
              onClick={() => loadMyReservations()}
              disabled={myLoading}
            >
              <RefreshCw size={14} />
              Refresh
            </button>
          </div>

          {myLoading && myReservations.length === 0 && (
            <div className="empty-state" role="status">
              <LoaderCircle size={22} />
              <b>Loading your reservations…</b>
            </div>
          )}

          {!myLoading && myReservations.length === 0 && (
            <div className="empty-state">
              <DoorOpen size={22} />
              <b>No active room reservations</b>
              <span>Browse empty rooms and click Reserve slot on any available time slot.</span>
              <button type="button" className="btn-primary" onClick={() => setTab('finder')}>
                Browse empty rooms
              </button>
            </div>
          )}

          {myReservations.length > 0 && (
            <div className="student-table-wrap">
              <table className="student-table" aria-label="My room reservations">
                <thead>
                  <tr>
                    <th scope="col">ROOM</th>
                    <th scope="col">DAY &amp; TIME SLOT</th>
                    <th scope="col">REASON</th>
                    <th scope="col">ATTENDEES</th>
                    <th scope="col">INSTRUCTOR PROOF</th>
                    <th scope="col" style={{ textAlign: 'center' }}>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {myReservations.map((res) => (
                    <tr key={res.id}>
                      <td>
                        <b>{res.roomCode}</b>
                        <div className="table-muted" style={{ fontSize: 11 }}>
                          Building {res.building} · Branch {res.branch}
                        </div>
                      </td>
                      <td>
                        <b>{res.day}</b>
                        <div className="table-muted" style={{ fontSize: 11 }}>
                          Slot {res.period} ({res.startTime}–{res.endTime})
                        </div>
                      </td>
                      <td>
                        <span className={`room-badge ${res.reason === 'Meeting' ? 'meeting' : 'study'}`}>
                          {res.reason}
                        </span>
                      </td>
                      <td>{res.attendeesCount} / 10</td>
                      <td>
                        {res.hasInstructorProof ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                            <FileCheck2 size={14} style={{ color: 'var(--teal)' }} />
                            {res.proofFileName}
                          </span>
                        ) : (
                          <span className="table-muted">Not required</span>
                        )}
                      </td>
                      <td>
                        <div className="room-row-actions">
                          <button
                            type="button"
                            className="subtle-button"
                            onClick={() => {
                              setTab('finder');
                              setSelectedRoomCode(res.roomCode);
                            }}
                          >
                            View room
                          </button>
                          <button
                            type="button"
                            className="danger-button"
                            disabled={cancellingId === res.id}
                            onClick={() => handleCancelReservation(res.id)}
                          >
                            <Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                            {cancellingId === res.id ? 'Cancelling…' : 'Cancel'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {reserveTarget && (
        <ReserveRoomModal
          termId={termId}
          room={reserveTarget.room}
          slot={reserveTarget.slot}
          onClose={() => setReserveTarget(null)}
          onReserved={handleReserved}
        />
      )}
    </main>
  );
}
