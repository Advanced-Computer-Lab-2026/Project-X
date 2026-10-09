import nodemailer from 'nodemailer';
import { Notification } from '../models/Notification.js';

export async function notifyAdvisorMembership(advisor, eventType) {
  const notification = await Notification.create({
    recipientId: advisor._id,
    recipientEmail: advisor.email,
    eventType,
    status: 'PENDING',
  });
  const required = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD'];
  if (required.some((key) => !process.env[key])) {
    notification.status = 'FAILED';
    notification.errorCode = 'SMTP_NOT_CONFIGURED';
    await notification.save();
    return { sent: false, message: 'The advising change was saved, but email is not configured. Add SMTP settings to server/.env to send advisor notices.' };
  }
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT),
      secure: process.env.SMTP_SECURE === 'true' || Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    });
    const added = eventType === 'ADVISOR_ADDED';
    await transporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.SMTP_USER,
      to: advisor.email,
      subject: added ? 'You were added to GUC advising' : 'Your GUC advising membership changed',
      text: added
        ? `Hello ${advisor.fullName},\n\nYou have been added to the Project-X advising system. Sign in with your GUC account to continue.`
        : `Hello ${advisor.fullName},\n\nYou have been removed from the Project-X advising roster. Your previous schedule activity remains in the system. Contact the Coordinator if you think this is a mistake.`,
    });
    notification.status = 'SENT';
    notification.sentAt = new Date();
    await notification.save();
    return { sent: true, message: 'Email notification sent.' };
  } catch (error) {
    notification.status = 'FAILED';
    notification.errorCode = error.code || 'SMTP_SEND_FAILED';
    await notification.save();
    return { sent: false, message: 'The advising change was saved, but the email could not be sent. Check SMTP settings and retry the notice.' };
  }
}