import mongoose from 'mongoose';
import { passwordResetFields } from './passwordResetFields.js';
import {
  ACCOUNT_STATUS,
  ROLES,
  STAFF_ROLES,
} from '../constants/identity.js';

const userSchema = new mongoose.Schema(
  {
    ...passwordResetFields,
    fullName: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
    },

    // Optional delivery address, kept separate from the staff account email
    // used for authentication and advisor membership operations.
    notificationEmail: {
      type: String,
      trim: true,
      lowercase: true,
      validate: {
        validator(value) {
          return !value || /^[^\s@]+@(?:student\.)?guc\.edu\.eg$/i.test(value);
        },
        message: 'Use a GUC address for advisor notifications.',
      },
    },

    passwordHash: {
      type: String,
      required: true,
      select: false,
    },

    role: {
      type: String,
      required: true,
      enum: STAFF_ROLES,
    },

    accountStatus: {
      type: String,
      required: true,
      enum: Object.values(ACCOUNT_STATUS),
      default: ACCOUNT_STATUS.ACTIVE,
    },
    advisingStatus: { type: String, enum: ['ACTIVE', 'REMOVED'], default: 'REMOVED' },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_document, result) {
        delete result.passwordHash;
        delete result.passwordReset;
        delete result.authVersion;
        delete result.notificationEmail;
        delete result.__v;
        return result;
      },
    },
  },
);

userSchema.pre('validate', function () {
  if (!this.email || !this.role) return;

  // Advisors may use their student GUC address as their account/membership
  // email. Other staff roles continue to require the staff GUC domain.
  const validEmail = this.role === ROLES.ADVISOR
    ? /^[^\s@]+@(?:student\.)?guc\.edu\.eg$/i.test(this.email)
    : /^[^\s@]+@guc\.edu\.eg$/i.test(this.email);

  if (!validEmail) {
    this.invalidate(
      'email',
      this.role === ROLES.ADVISOR
        ? 'Advisor accounts require a GUC email ending in @guc.edu.eg or @student.guc.edu.eg'
        : 'This role requires an email ending in @guc.edu.eg',
    );
  }
});

export const User =
  mongoose.models.User || mongoose.model('User', userSchema);

export default User;
