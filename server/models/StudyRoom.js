import mongoose from 'mongoose';

// Dedicated study rooms: rooms that are never used for lectures, tutorials or labs.
// They appear in the Empty Room Finder next to the ordinary empty rooms and are reserved
// the same way, but only for studying (shared seats), never for an exclusive meeting.
const studyRoomSchema = new mongoose.Schema(
  {
    roomCode: {
      type: String,
      required: [true, 'Room code is required.'],
      trim: true,
      uppercase: true,
      unique: true,
    },
    name: { type: String, default: '', trim: true, maxlength: 80 },
    building: {
      type: String,
      enum: ['A', 'B', 'C', 'D'],
      required: [true, 'Building (A, B, C, or D) is required.'],
    },
    branch: {
      type: Number,
      enum: [2, 3, 4, 5, 6, 7],
      required: [true, 'Building branch (2-7) is required.'],
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const StudyRoom = mongoose.model('StudyRoom', studyRoomSchema);

export default StudyRoom;
