import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const calendarError = (status, code, message, hint) => Object.assign(new Error(message), { status, code, hint, calendarError: true });
export const simulationEnabled = () => process.env.CALENDAR_DEMO_MODE === 'true';
export function googleConfiguration() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim();
  let validRedirect = false;
  try { const url = new URL(redirectUri); validRedirect = url.pathname.endsWith('/calendar/callback') && !url.search && !url.hash && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))); } catch {}
  return { clientId, clientSecret, redirectUri, configured: Boolean(clientId && clientSecret && validRedirect && !clientId.includes('mock')) };
}
export function requireGoogleConfiguration() {
  const config = googleConfiguration();
  if (!config.configured) throw calendarError(503, 'GOOGLE_NOT_CONFIGURED', 'Google Calendar connection is not available.', 'Ask the Administrator to configure Google Calendar, or download a calendar file.');
  return config;
}
function tokenKey() {
  const secret = process.env.CALENDAR_TOKEN_SECRET || process.env.JWT_SECRET;
  if (!secret) throw calendarError(503, 'CALENDAR_TOKEN_CONFIGURATION', 'Calendar credentials cannot be stored securely.', 'Ask the Administrator to configure the server signing secret.');
  return createHash('sha256').update('projectx-calendar-tokens\0' + secret).digest();
}
export function sealCalendarToken(value) {
  if (!value) return null;
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', tokenKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return ['enc', 'v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join(':');
}
export function openCalendarToken(value) {
  try {
    const [prefix, version, iv, tag, encrypted] = String(value || '').split(':');
    if (prefix !== 'enc' || version !== 'v1' || !encrypted) throw Error('Unverified token');
    const decipher = createDecipheriv('aes-256-gcm', tokenKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
  } catch { throw calendarError(409, 'CALENDAR_RECONNECT_REQUIRED', 'Reconnect your Google Calendar account.', 'Disconnect the current connection, then connect again through Google.'); }
}
export async function googleRequest(url, options = {}) {
  try { return await fetch(url, { ...options, signal: AbortSignal.timeout(15000) }); }
  catch { throw calendarError(502, 'GOOGLE_UNREACHABLE', 'Google Calendar could not be reached.', 'Check your connection and retry. Repeating a sync will not duplicate its events.'); }
}
export function googleFailure(status) {
  if (status === 401) return calendarError(409, 'CALENDAR_RECONNECT_REQUIRED', 'Google Calendar authorization has expired.', 'Reconnect your Google account and try again.');
  if (status === 403) return calendarError(403, 'CALENDAR_PERMISSION_REQUIRED', 'Google Calendar did not allow this action.', 'Reconnect and allow calendar access, or check your Google Calendar permissions.');
  if (status === 429) return calendarError(429, 'CALENDAR_RATE_LIMIT', 'Google Calendar is receiving too many requests.', 'Wait a moment, then retry the sync.');
  return calendarError(502, 'GOOGLE_CALENDAR_ERROR', 'Google Calendar could not complete the action.', 'Retry the sync. If it continues, reconnect your Google account.');
}
export async function exchangeGoogleCode(code) {
  const config = requireGoogleConfiguration();
  const response = await googleRequest('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri, grant_type: 'authorization_code' }) });
  if (!response.ok) throw calendarError(409, 'GOOGLE_AUTHORIZATION_FAILED', 'Google authorization could not be completed.', 'Choose Connect Google Calendar to start again.');
  const tokens = await response.json().catch(() => null);
  if (!tokens?.access_token || !Number.isFinite(Number(tokens.expires_in)) || Number(tokens.expires_in) <= 0 || !tokens.scope?.split(/\s+/).includes('https://www.googleapis.com/auth/calendar.events')) {
    throw calendarError(403, 'CALENDAR_PERMISSION_REQUIRED', 'Calendar permission was not granted.', 'Connect again and allow access to calendar events.');
  }
  const profileResponse = await googleRequest('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + tokens.access_token } });
  if (!profileResponse.ok) throw googleFailure(profileResponse.status);
  const profile = await profileResponse.json().catch(() => null);
  if (!profile?.email || profile.email_verified !== true) throw calendarError(403, 'GOOGLE_IDENTITY_UNVERIFIED', 'Google could not verify the connected email.', 'Use a verified Google account and connect again.');
  return { connectedEmail: profile.email, accessToken: sealCalendarToken(tokens.access_token), refreshToken: sealCalendarToken(tokens.refresh_token), tokenExpiry: new Date(Date.now() + Number(tokens.expires_in) * 1000), scope: tokens.scope };
}
export async function usableGoogleToken(connection) {
  if (!connection.authorizationVerifiedAt || connection.mode !== 'google') throw calendarError(409, 'CALENDAR_RECONNECT_REQUIRED', 'This calendar connection must be verified again.', 'Connect your account through Google before syncing.');
  if (connection.tokenExpiry && new Date(connection.tokenExpiry).getTime() > Date.now() + 60000) return { token: openCalendarToken(connection.accessToken) };
  if (!connection.refreshToken) throw calendarError(409, 'CALENDAR_RECONNECT_REQUIRED', 'Google Calendar authorization has expired.', 'Reconnect your account to grant calendar access again.');
  const config = requireGoogleConfiguration();
  const response = await googleRequest('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: openCalendarToken(connection.refreshToken), grant_type: 'refresh_token' }) });
  if (!response.ok) throw calendarError(409, 'CALENDAR_RECONNECT_REQUIRED', 'Google Calendar authorization could not be renewed.', 'Reconnect your account and try again.');
  const data = await response.json().catch(() => null);
  if (!data?.access_token || !(Number(data.expires_in) > 0)) throw googleFailure(502);
  return { token: data.access_token, update: { accessToken: sealCalendarToken(data.access_token), tokenExpiry: new Date(Date.now() + Number(data.expires_in) * 1000), ...(data.refresh_token ? { refreshToken: sealCalendarToken(data.refresh_token) } : {}) } };
}
