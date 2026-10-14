import nodemailer from 'nodemailer';
import { Notification } from '../models/Notification.js';

export async function notifyAdvisorMembership(advisor, eventType) {
  const recipientEmail = advisor.notificationEmail || advisor.email;
  const notification = await Notification.create({
    recipientId: advisor._id,
    recipientEmail,
    eventType,
    status: 'PENDING',
  });
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT);
  const username = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM?.trim() || process.env.EMAIL_FROM?.trim() || username;
  const hasPartialAuth = Boolean(username) !== Boolean(password);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !from || hasPartialAuth) {
    notification.status = 'FAILED';
    notification.errorCode = 'SMTP_NOT_CONFIGURED';
    try { await notification.save(); } catch { /* Keep the original configuration failure as the response. */ }
    return { sent: false, message: 'The advising change was saved, but email is not configured correctly. Set SMTP_HOST, SMTP_PORT, and SMTP_FROM in server/.env; set SMTP_USER and SMTP_PASSWORD together only if the mail provider requires authentication.' };
  }
  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      requireTLS: process.env.SMTP_REQUIRE_TLS === 'true',
      ...(username ? { auth: { user: username, pass: password } } : {}),
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      logger: false,
      debug: false,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    const added = eventType === 'ADVISOR_ADDED';
    try {
      const result = await transporter.sendMail({
        from,
        to: recipientEmail,
        subject: added ? 'You were added to GUC advising' : 'Your GUC advising membership changed',
        text: added
          ? `Hello ${advisor.fullName},\n\nYou have been added to the Project-X advising system. Sign in with your GUC account to continue.`
          : `Hello ${advisor.fullName},\n\nYou have been removed from the Project-X advising roster. Your previous schedule activity remains in the system. Contact the Coordinator if you think this is a mistake.`,
      });
      if (!result.accepted?.length || result.rejected?.length) {
        const error = new Error('SMTP recipient rejected');
        error.code = 'SMTP_RECIPIENT_REJECTED';
        throw error;
      }
    } finally { transporter.close(); }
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
