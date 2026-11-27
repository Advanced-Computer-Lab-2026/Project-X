import nodemailer from 'nodemailer';

export class AdvisorDeadlineEmailError extends Error {
  constructor(code, outcome, message = 'Advising deadline email delivery failed.') {
    super(message);
    this.name = 'AdvisorDeadlineEmailError';
    this.code = code;
    this.outcome = outcome;
  }
}

function smtpSettings(env) {
  const host = env.SMTP_HOST?.trim();
  const port = Number(env.SMTP_PORT);
  const from = env.SMTP_FROM?.trim();
  const username = env.SMTP_USER?.trim();
  const rawPassword = env.SMTP_PASSWORD || '';
  const password = host?.toLowerCase() === 'smtp.gmail.com' ? rawPassword.replace(/\s+/g, '') : rawPassword;
  const validFlags = ['true', 'false'].includes(env.SMTP_SECURE) && ['true', 'false'].includes(env.SMTP_REQUIRE_TLS);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !from || !validFlags || Boolean(username) !== Boolean(password)) {
    throw new AdvisorDeadlineEmailError('SMTP_NOT_CONFIGURED', 'NOT_ACCEPTED', 'SMTP settings are incomplete or invalid.');
  }
  return {
    from,
    host,
    port,
    secure: env.SMTP_SECURE === 'true',
    requireTLS: env.SMTP_REQUIRE_TLS === 'true',
    ...(username ? { auth: { user: username, pass: password } } : {}),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

const definitelyNotAcceptedCommands = new Set(['CONN', 'EHLO', 'STARTTLS', 'AUTH', 'MAIL FROM', 'RCPT TO']);

export function classifySmtpFailure(error) {
  if (Array.isArray(error?.accepted) && error.accepted.length > 0) return 'UNKNOWN';
  if (Array.isArray(error?.rejected) && error.rejected.length > 0) return 'NOT_ACCEPTED';
  const command = String(error?.command || '').toUpperCase();
  if (definitelyNotAcceptedCommands.has(command)) return 'NOT_ACCEPTED';
  if (Number(error?.responseCode) >= 400 && Number(error?.responseCode) < 600) return 'NOT_ACCEPTED';
  return 'UNKNOWN';
}

export async function sendAdvisorDeadlineEmail({ to, termName, deadline, scheduleCount, recipientRole, leadDays = 7 }, {
  env = process.env,
  createTransport = nodemailer.createTransport,
} = {}) {
  const { from, ...smtp } = smtpSettings(env);
  const transport = createTransport(smtp);
  const subject = `Advising deadline in ${leadDays} days — ${termName}`;
  const scheduleLabel = scheduleCount === 1 ? 'schedule' : 'schedules';
  const audience = recipientRole === 'COORDINATOR'
    ? `advising ${scheduleLabel} across the term`
    : `${scheduleLabel} for your assigned advising students`;
  const text = `Hello,\n\nThere ${scheduleCount === 1 ? 'is' : 'are'} ${scheduleCount} open ${audience} for ${termName}. Please review them before the advising deadline on ${deadline}.\n\nThis is the single scheduled reminder for this recipient and academic term.`;

  try {
    const result = await transport.sendMail({ from, to, subject, text });
    if (result.accepted?.length === 1 && !result.rejected?.length) return { accepted: true };
    const outcome = result.rejected?.length ? 'NOT_ACCEPTED' : 'UNKNOWN';
    throw new AdvisorDeadlineEmailError(
      outcome === 'NOT_ACCEPTED' ? 'SMTP_RECIPIENT_REJECTED' : 'SMTP_ACCEPTANCE_UNCONFIRMED',
      outcome,
    );
  } catch (error) {
    if (error instanceof AdvisorDeadlineEmailError) throw error;
    const outcome = classifySmtpFailure(error);
    throw new AdvisorDeadlineEmailError(
      typeof error?.code === 'string' ? error.code : outcome === 'UNKNOWN' ? 'SMTP_OUTCOME_UNKNOWN' : 'SMTP_SEND_FAILED',
      outcome,
    );
  } finally {
    try { transport.close(); } catch { /* A close error cannot establish message acceptance. */ }
  }
}

export { smtpSettings as getAdvisorDeadlineSmtpSettings };
