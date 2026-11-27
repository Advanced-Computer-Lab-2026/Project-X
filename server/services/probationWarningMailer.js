import nodemailer from 'nodemailer';
import { isStudentEmail } from '../config/identityEmail.js';
import { classifySmtpFailure } from './advisorDeadlineMailer.js';

export class ProbationWarningEmailError extends Error {
  constructor(code, outcome, message = 'Probation warning email delivery failed.') {
    super(message);
    this.name = 'ProbationWarningEmailError';
    this.code = code;
    this.outcome = outcome;
  }
}

function smtpConfiguration(env) {
  const host = env.SMTP_HOST?.trim();
  const port = Number(env.SMTP_PORT);
  const from = env.SMTP_FROM?.trim();
  const username = env.SMTP_USER?.trim();
  const rawPassword = env.SMTP_PASSWORD || '';
  const password = host?.toLowerCase() === 'smtp.gmail.com' ? rawPassword.replace(/\s+/g, '') : rawPassword;
  const flagsValid = ['true', 'false'].includes(env.SMTP_SECURE) && ['true', 'false'].includes(env.SMTP_REQUIRE_TLS);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !from || !flagsValid || Boolean(username) !== Boolean(password)) {
    throw new ProbationWarningEmailError('SMTP_NOT_CONFIGURED', 'NOT_ACCEPTED', 'SMTP settings are incomplete or invalid.');
  }
  return {
    host, port, secure: env.SMTP_SECURE === 'true', requireTLS: env.SMTP_REQUIRE_TLS === 'true',
    ...(username ? { auth: { user: username, pass: password } } : {}),
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
    from,
  };
}

const safeStudentName = (value) => String(value || 'Student').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 120) || 'Student';

export async function sendProbationWarningEmail({ to, studentName }, { env = process.env, createTransport = nodemailer.createTransport } = {}) {
  const recipient = typeof to === 'string' ? to.trim().toLowerCase() : '';
  if (!isStudentEmail(recipient)) throw new ProbationWarningEmailError('INVALID_STUDENT_EMAIL', 'NOT_ACCEPTED');
  const { from, ...transportOptions } = smtpConfiguration(env);
  const transport = createTransport(transportOptions);
  const name = safeStudentName(studentName);
  const subject = 'Academic Probation Warning';
  const text = `Dear ${name},\n\nOur academic records indicate that you have remained on academic probation for two consecutive semesters.\n\nPlease be advised that if you do not leave academic probation in the following semester, you may be exposed to termination from the university.\n\nWe encourage you to contact your Academic Advisor for guidance regarding your academic progress.\n\nAcademic Advising`;
  try {
    const result = await transport.sendMail({ from, to: recipient, subject, text });
    if (result.accepted?.some((address) => String(address).toLowerCase() === recipient) && !result.rejected?.length) return { accepted: true };
    throw new ProbationWarningEmailError(result.rejected?.length ? 'SMTP_RECIPIENT_REJECTED' : 'SMTP_ACCEPTANCE_UNCONFIRMED', result.rejected?.length ? 'NOT_ACCEPTED' : 'UNKNOWN');
  } catch (error) {
    if (error instanceof ProbationWarningEmailError) throw error;
    const outcome = classifySmtpFailure(error);
    const code = /^[A-Z0-9_.-]{1,100}$/i.test(error?.code || '') ? String(error.code).toUpperCase() : outcome === 'UNKNOWN' ? 'SMTP_OUTCOME_UNKNOWN' : 'SMTP_SEND_FAILED';
    throw new ProbationWarningEmailError(code, outcome);
  } finally {
    try { transport.close(); } catch { /* Closing cannot establish SMTP acceptance. */ }
  }
}

export { smtpConfiguration as getProbationWarningSmtpConfiguration };
