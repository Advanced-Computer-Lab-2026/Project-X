import React, { useState } from 'react';
import { X, Upload, FileCheck2, AlertCircle, Trash2 } from 'lucide-react';
import { createRoomReservation } from './api.js';

const ALLOWED_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 2 * 1024 * 1024;
const ATTENDEE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export default function ReserveRoomModal({ termId, room, slot, onClose, onReserved }) {
  const canMeeting = Boolean(slot?.availability?.canReserveMeeting);
  const [reason, setReason] = useState('Studying');
  const [attendeesCount, setAttendeesCount] = useState(2);
  const [proof, setProof] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleFileChange = (event) => {
    setError('');
    const file = event.target.files?.[0];
    if (!file) {
      setProof(null);
      return;
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      setProof(null);
      setError('Unsupported file format. Please upload a PDF, PNG, JPEG, or WebP proof from your course instructor.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setProof(null);
      setError('Instructor proof file must be 2 MB or smaller.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',').pop() : result;
      setProof({
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        dataBase64: base64,
      });
    };
    reader.onerror = () => {
      setProof(null);
      setError('Could not read the selected file. Please try another file.');
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');

    if (reason === 'Meeting' && !proof) {
      setError('Please upload proof from a course instructor confirming this room will be used for a meeting.');
      return;
    }

    try {
      setSubmitting(true);
      const data = await createRoomReservation({
        termId,
        roomCode: room.roomCode,
        day: slot.day,
        period: slot.period,
        reason,
        attendeesCount: reason === 'Meeting' ? Number(attendeesCount) : 1,
        instructorProof: reason === 'Meeting' ? proof : null,
      });
      onReserved(data);
    } catch (err) {
      setError([err.message, err.hint].filter(Boolean).join(' '));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="room-modal-backdrop" onClick={() => !submitting && onClose()}>
      <div
        className="room-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reserve-room-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="room-modal-head">
          <div>
            <div className="eyebrow">EMPTY ROOM FINDER · RESERVATION</div>
            <h3 id="reserve-room-title">Reserve {room.roomCode}</h3>
          </div>
          <button
            type="button"
            className="room-modal-close"
            aria-label="Close reservation dialog"
            disabled={submitting}
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="room-modal-body">
            <div className="room-modal-summary">
              <div>
                <small>ROOM</small>
                <strong>{room.roomCode} (Bldg {room.building}{room.branch})</strong>
              </div>
              <div>
                <small>TIME SLOT</small>
                <strong>{slot.day} · Slot {slot.period} ({slot.startTime}–{slot.endTime})</strong>
              </div>
              <div>
                <small>COST & CAPACITY</small>
                <strong>Free · Max 10 students</strong>
              </div>
            </div>

            <fieldset className="room-radio-group">
              <legend>Reason for reservation</legend>

              <label className={`room-radio-card ${reason === 'Studying' ? 'selected' : ''}`}>
                <input
                  type="radio"
                  name="reservationReason"
                  value="Studying"
                  checked={reason === 'Studying'}
                  onChange={() => {
                    setReason('Studying');
                    setError('');
                  }}
                />
                <div>
                  <b>Studying (Shared — up to 10 students)</b>
                  <span>
                    Reserve 1 study seat in this room. Multiple students can reserve this slot up to 10 seats total
                    {slot?.availability?.usedSeats > 0
                      ? ` (${slot.availability.remainingSeats} seat(s) remaining).`
                      : '.'}
                  </span>
                </div>
              </label>

              <label className={`room-radio-card ${reason === 'Meeting' ? 'selected' : ''} ${!canMeeting ? 'disabled' : ''}`}>
                <input
                  type="radio"
                  name="reservationReason"
                  value="Meeting"
                  disabled={!canMeeting}
                  checked={reason === 'Meeting'}
                  onChange={() => {
                    setReason('Meeting');
                    setError('');
                  }}
                />
                <div>
                  <b>Meeting (Exclusive — max 10 students)</b>
                  <span>
                    {canMeeting
                      ? 'Locks the room exclusively so no other student can reserve this slot. Requires instructor proof.'
                      : room.isStudyRoom
                        ? 'Unavailable because this is a dedicated study room. Study rooms are for studying only.'
                        : 'Unavailable for this slot because other students have already reserved it for studying.'}
                  </span>
                </div>
              </label>
            </fieldset>

            {reason === 'Meeting' && (
              <>
                <label className="room-modal-field">
                  Number of students present (max 10)
                  <select
                    value={attendeesCount}
                    onChange={(e) => setAttendeesCount(Number(e.target.value))}
                    required
                  >
                    {ATTENDEE_OPTIONS.map((num) => (
                      <option key={num} value={num}>
                        {num} {num === 1 ? 'student' : 'students'}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="room-modal-field">
                  <span>Course instructor proof (required for meetings)</span>
                  <div className="room-proof-upload">
                    <span className="schedule-help">
                      Upload a letter, email screenshot, or signed note from a course instructor confirming this room will be used for a meeting (PDF, PNG, JPEG, or WebP, max 2 MB).
                    </span>
                    <label className="subtle-button" style={{ width: 'fit-content', cursor: 'pointer', display: 'inline-flex', flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <Upload size={14} />
                      {proof ? 'Change proof file' : 'Upload instructor proof'}
                      <input
                        type="file"
                        accept=".pdf,image/png,image/jpeg,image/webp"
                        style={{ display: 'none' }}
                        onChange={handleFileChange}
                      />
                    </label>
                    {proof && (
                      <div className="room-proof-file">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <FileCheck2 size={15} style={{ color: 'var(--teal)' }} />
                          <b>{proof.fileName}</b>
                          <small className="table-muted">({Math.max(1, Math.round(proof.sizeBytes / 1024))} KB)</small>
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          style={{ color: 'var(--red)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          onClick={() => setProof(null)}
                        >
                          <Trash2 size={13} /> Remove
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="form-error" role="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 0, fontSize: 12 }}>
                <AlertCircle size={15} style={{ flex: 'none' }} />
                <span>{error}</span>
              </div>
            )}
          </div>

          <div className="room-modal-footer">
            <button type="button" className="subtle-button" disabled={submitting} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={submitting}>
              {submitting ? 'Reserving…' : 'Confirm free reservation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
