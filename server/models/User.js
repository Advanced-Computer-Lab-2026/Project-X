import mongoose from 'mongoose';

export const USER_ROLES = ['Normal Student', 'Advising Student', 'Advisor', 'Coordinator', 'Administrator'];

const userSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            match: [/^[^\s@]+@(student\.)?guc\.edu\.eg$/, 'Email must be a GUC email address'],
        },
        role: { type: String, enum: USER_ROLES, required: true },
        active: { type: Boolean, default: true },
    },
    { timestamps: true }
);

const User = mongoose.model('User', userSchema);

export default User;
