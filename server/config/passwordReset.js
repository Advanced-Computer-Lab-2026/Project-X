export function getPasswordResetConfig(env = process.env) {
  const invalid = () => {
    const error = new Error('Password reset is temporarily unavailable. Contact support or try again later.');
    error.name = 'PasswordResetConfigurationError';
    throw error;
  };
  if (!env.OTP_SECRET || env.OTP_SECRET.length < 32) invalid();
  const host = env.SMTP_HOST?.trim();
  if (!host || !env.SMTP_FROM?.trim()) invalid();
  const port = Number(env.SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) invalid();
  if (!['true', 'false'].includes(env.SMTP_SECURE) || !['true', 'false'].includes(env.SMTP_REQUIRE_TLS)) invalid();
  const username = env.SMTP_USER?.trim();
  const rawPassword = env.SMTP_PASSWORD || '';
  // Google displays app passwords in four-character groups; SMTP expects the spaces removed.
  const password = host.toLowerCase() === 'smtp.gmail.com' ? rawPassword.replace(/\s+/g, '') : rawPassword;
  if (Boolean(username) !== Boolean(password)) invalid();
  return {
    secret: env.OTP_SECRET,
    from: env.SMTP_FROM.trim(),
    smtp: {
      host, port, secure: env.SMTP_SECURE === 'true',
      requireTLS: env.SMTP_REQUIRE_TLS === 'true',
      ...(username ? { auth: { user: username, pass: password } } : {}),
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
      logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
    },
  };
}
