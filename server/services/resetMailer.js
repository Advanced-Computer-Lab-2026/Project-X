import nodemailer from 'nodemailer';

export const resetMailer = {
  async send({ email, otp, config }) {
    const transport = nodemailer.createTransport(config.smtp);
    try {
      const result = await transport.sendMail({
        from: config.from, to: email,
        subject: 'Project-X password reset code',
        text: `Your Project-X password reset code is ${otp}. It expires in 10 minutes and can be used once. If you did not request this, ignore this email.`,
      });
      if (!result.accepted?.length || result.rejected?.length) throw new Error('SMTP recipient rejected');
    } finally { transport.close(); }
  },
};
