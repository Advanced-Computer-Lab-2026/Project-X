import jwt from 'jsonwebtoken';

export function getAuthConfig(env = process.env) {
  const secret = env.JWT_SECRET?.trim();
  const expiresIn = env.JWT_EXPIRES_IN?.trim();

  function invalid(message) {
    const error = new Error(message);
    error.name = 'JWTConfigurationError';
    throw error;
  }

  if (!secret) {
    invalid('Set JWT_SECRET in server/.env to a private, randomly generated signing secret.');
  }
  if (!expiresIn) {
    invalid('Set JWT_EXPIRES_IN in server/.env to a token lifetime with units, for example 7d or 1h.');
  }
  // Require units: jsonwebtoken interprets bare numeric strings as milliseconds.
  if (/^\d+(?:\.\d+)?$/.test(expiresIn)) {
    invalid('JWT_EXPIRES_IN needs time units, for example 7d or 1h; bare numbers are ambiguous.');
  }
  try {
    // Check the installed library accepts the lifetime; this token is never used.
    const token = jwt.sign({}, secret, { expiresIn });
    const payload = jwt.decode(token);
    if (payload.exp <= payload.iat) throw new Error('Non-positive lifetime');
  } catch {
    invalid('JWT_EXPIRES_IN must be a positive token lifetime, for example 7d or 1h.');
  }
  return { secret, expiresIn };
}
