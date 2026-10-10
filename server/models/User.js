import mongoose from 'mongoose';
import { passwordResetFields } from './passwordResetFields.js';
import {
  ACCOUNT_STATUS,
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
        delete result.__v;
        return result;
      },
    },
  },
);

userSchema.pre('validate', function () {
  if (!this.email || !this.role) return;

  const expectedDomain = 'guc.edu.eg';

  const parts = this.email.split('@');

  if (
    parts.length !== 2 ||
    !/^[^\s@]+$/.test(parts[0]) ||
    parts[1] !== expectedDomain
  ) {
    this.invalidate(
      'email',
      `This role requires an email ending in @${expectedDomain}`,
    );
  }
});

export const User =
  mongoose.models.User || mongoose.model('User', userSchema);

export default User;
