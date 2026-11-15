import mongoose from 'mongoose';

const calendarConnectionSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
      unique: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['google', 'outlook'],
      default: 'google',
      required: true,
    },
    connectedEmail: {
      type: String,
      trim: true,
      lowercase: true,
    },
    accessToken: {
      type: String,
      default: null,
    },
    refreshToken: {
      type: String,
      default: null,
    },
    tokenExpiry: {
      type: Date,
      default: null,
    },
    scope: {
      type: String,
      default: 'https://www.googleapis.com/auth/calendar.events',
    },
    calendarId: {
      type: String,
      default: 'primary',
      trim: true,
    },
    lastSyncedAt: {
      type: Date,
      default: null,
    },
    syncedTerm: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      default: null,
    },
    syncedTermName: {
      type: String,
      default: '',
    },
    syncedEventsCount: {
      type: Number,
      default: 0,
    },
    syncStatus: {
      type: String,
      enum: ['idle', 'syncing', 'success', 'failed'],
      default: 'idle',
    },
    lastSyncError: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.accessToken;
        delete ret.refreshToken;
        delete ret.__v;
        return ret;
      },
    },
  }
);

export const CalendarConnection =
  mongoose.models.CalendarConnection ||
  mongoose.model('CalendarConnection', calendarConnectionSchema);

export default CalendarConnection;
