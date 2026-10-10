export function getPasswordResetConfig(env = process.env) {
  const invalid = () => {
    const error = new Error('Password reset is temporarily unavailable. Contact support or try again later.');
    error.name = 'PasswordResetConfigurationError';
    throw error;
  };
  if (!env.OTP_SECRET || env.OTP_SECRET.length < 32) invalid();
  if (!env.SMTP_HOST?.trim() || !env.SMTP_FROM?.trim()) invalid();
  const port = Number(env.SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) invalid();
  if (!['true', 'false'].includes(env.SMTP_SECURE) || !['true', 'false'].includes(env.SMTP_REQUIRE_TLS)) invalid();
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) invalid();
  return {
    secret: env.OTP_SECRET,
    from: env.SMTP_FROM.trim(),
    smtp: {
      host: env.SMTP_HOST.trim(), port, secure: env.SMTP_SECURE === 'true',
      requireTLS: env.SMTP_REQUIRE_TLS === 'true',
      ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } } : {}),
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
      logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
    },
  };
}
