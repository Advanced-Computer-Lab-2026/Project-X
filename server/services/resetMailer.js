import nodemailer from 'nodemailer';
import { buildPasswordResetEmail } from './passwordResetEmail.js';

export const resetMailer = {
  async send({ email, otp, config }) {
    const message = buildPasswordResetEmail(otp);
    const transport = nodemailer.createTransport(config.smtp);
    try {
      const result = await transport.sendMail({
        from: config.from, to: email,
        ...message,
      });
      if (!result.accepted?.length || result.rejected?.length) throw new Error('SMTP recipient rejected');
    } finally { transport.close(); }
  },
};
