import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import CalendarConnection from '../models/CalendarConnection.js';
import StudentSchedule from '../models/StudentSchedule.js';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { getAuthConfig } from '../config/jwt.js';
import { buildScheduleEvents, calendarScope, generateICalendarString, syncEventsToGoogleCalendar } from '../services/calendarService.js';
import { calendarError, exchangeGoogleCode, googleConfiguration, requireGoogleConfiguration, simulationEnabled, usableGoogleToken } from '../services/calendarGoogle.js';

const leaseAvailable = () => ({ $or: [{ 'syncLease.expiresAt': { $exists: false } }, { 'syncLease.expiresAt': null }, { 'syncLease.expiresAt': { $lte: new Date() } }] });
const busy = () => calendarError(409, 'CALENDAR_BUSY', 'A calendar sync is already running.', 'Wait for the current sync to finish, then retry.');
const mode = () => simulationEnabled() ? 'simulation' : 'google';
const connected = connection => Boolean(connection?.authorizationVerifiedAt && connection?.accessToken && connection.mode === mode() && (connection.mode === 'simulation' || connection.accessToken.startsWith('enc:v1:')));
const hash = value => createHash('sha256').update(value).digest('hex');
const origins = () => (process.env.ALLOWED_ORIGINS || 'http://localhost:5175').split(',').map(value => value.trim()).filter(Boolean);
function termIdFor(value) {
  if (typeof value !== 'string' || !mongoose.isObjectIdOrHexString(value)) throw calendarError(400, 'INVALID_CALENDAR_TERM', 'Choose a valid academic term.', 'Select a term from your schedule, then retry.');
  return value.toLowerCase();
}
function stateCookie(res, value, redirectUri, expires = 600000) {
  const url = new URL(redirectUri);
  res.cookie('projectx_calendar_state', value, { httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', path: url.pathname, maxAge: expires });
}
export async function getCalendarStatus(req, res, next) {
  try {
    const termId = req.query.termId === undefined ? '' : termIdFor(req.query.termId);
    const connection = await CalendarConnection.findOne({ student: req.user.id }).lean();
    const entry = termId ? connection?.termSyncs?.find(item => String(item.term) === termId) : connection;
    const legacy = termId && String(connection?.syncedTerm) === termId ? connection : null;
    const sync = entry || legacy;
    return res.json({ success: true, data: { connected: connected(connection), configured: simulationEnabled() || googleConfiguration().configured, mode: mode(),
      connectedEmail: connected(connection) ? connection.connectedEmail : null, authorizationId: connected(connection) ? connection.authorizationId : null,
      lastSyncedAt: sync?.lastSyncedAt || null, syncedTermName: entry?.termName || sync?.syncedTermName || null, syncedEventsCount: sync?.syncedEventsCount || 0, syncStatus: sync?.syncStatus || 'idle', lastSyncError: sync?.lastSyncError || null } });
  } catch (error) { next(error); }
}
export async function getAuthUrl(req, res, next) {
  try {
    if (simulationEnabled()) return res.json({ success: true, data: { mode: 'simulation', isConfigured: true } });
    const config = requireGoogleConfiguration(), student = await Student.findById(req.user.id).lean();
    if (!student) throw calendarError(404, 'CALENDAR_STUDENT_NOT_FOUND', 'Student account not found.', 'Sign in again or contact the Administrator.');
    const nonce = randomBytes(32).toString('hex'), origin = origins().includes(req.headers.origin) ? req.headers.origin : origins()[0];
    const state = jwt.sign({ student: req.user.id, nonce, origin }, getAuthConfig().secret, { algorithm: 'HS256', expiresIn: '10m', audience: 'projectx-calendar', issuer: 'projectx' });
    await CalendarConnection.findOneAndUpdate({ student: req.user.id, ...leaseAvailable() }, { $set: { oauthStateHash: hash(nonce), oauthExpiresAt: new Date(Date.now() + 600000), oauthSessionTokenId: req.auth.tokenId, oauthSessionExpiresAt: req.auth.expiresAt, oauthAuthVersion: student.authVersion || 0 } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
    stateCookie(res, nonce, config.redirectUri);
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code', scope: 'openid email https://www.googleapis.com/auth/calendar.events', access_type: 'offline', prompt: 'consent', state }).toString();
    return res.json({ success: true, data: { authUrl: url.href, isConfigured: true, mode: 'google', attempt: nonce } });
  } catch (error) { next(error); }
}
export async function completeGoogleAuthorization(req, res) {
  let origin = origins()[0], result;
  try {
    if (simulationEnabled()) throw calendarError(409, 'CALENDAR_DEMO_MODE', 'Live Google authorization is disabled in demo mode.', 'Return to your schedule and use the explicitly labelled demo connection.');
    const config = requireGoogleConfiguration();
    if (typeof req.query.state !== 'string') throw Error('Invalid state');
    const state = jwt.verify(req.query.state, getAuthConfig().secret, { algorithms: ['HS256'], audience: 'projectx-calendar', issuer: 'projectx' });
    if (!mongoose.isObjectIdOrHexString(state.student) || !/^[a-f0-9]{64}$/.test(state.nonce || '') || !origins().includes(state.origin)) throw Error('Invalid state');
    origin = state.origin;
    const cookiePart = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('projectx_calendar_state='));
    const cookie = cookiePart ? decodeURIComponent(cookiePart.slice('projectx_calendar_state='.length)) : '';
    if (cookie.length !== state.nonce.length || !timingSafeEqual(Buffer.from(cookie), Buffer.from(state.nonce))) throw Error('Invalid state');
    const pending = await CalendarConnection.findOneAndUpdate({ student: state.student, oauthStateHash: hash(state.nonce), oauthExpiresAt: { $gt: new Date() } }, { $unset: { oauthStateHash: '', oauthExpiresAt: '', oauthSessionTokenId: '', oauthSessionExpiresAt: '', oauthAuthVersion: '' } }, { returnDocument: 'before' });
    if (!pending) throw Error('Expired state');
    stateCookie(res, '', config.redirectUri, 0);
    const student = await Student.findById(state.student).lean();
    if (!student || student.accountStatus !== 'ACTIVE' || !['NORMAL_STUDENT', 'ADVISING_STUDENT'].includes(student.role) || (student.authVersion || 0) !== pending.oauthAuthVersion || !pending.oauthSessionTokenId || !(new Date(pending.oauthSessionExpiresAt).getTime() > Date.now()) || await RevokedToken.exists({ tokenId: pending.oauthSessionTokenId, expiresAt: { $gt: new Date() } })) throw Error('Inactive authorization');
    if (req.query.error) throw calendarError(400, 'GOOGLE_CONSENT_CANCELLED', 'Google Calendar connection was cancelled.', 'Choose Connect Google Calendar when you are ready to grant access.');
    if (typeof req.query.code !== 'string' || !req.query.code || req.query.code.length > 4096) throw Error('Missing code');
    const credentials = await exchangeGoogleCode(req.query.code);
    const saved = await CalendarConnection.findOneAndUpdate({ student: state.student, ...leaseAvailable() }, { $set: { ...credentials, mode: 'google', provider: 'google', authorizationVerifiedAt: new Date(), authorizationId: state.nonce, syncStatus: 'idle', lastSyncError: null, lastSyncedAt: null, syncedEventsCount: 0, syncedTerm: null, syncedTermName: '', termSyncs: [] } }, { returnDocument: 'after' });
    if (!saved) throw busy();
    result = { type: 'projectx-calendar-auth', success: true };
  } catch (error) {
    result = { type: 'projectx-calendar-auth', success: false, error: error.calendarError ? { message: error.message, hint: error.hint } : { message: 'Google authorization expired or could not be verified.', hint: 'Return to your schedule and choose Connect Google Calendar again.' } };
  }
  const nonce = randomBytes(16).toString('base64'), payload = JSON.stringify(result).replace(/</g, '\\u003c');
  res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`, 'Referrer-Policy': 'no-referrer' });
  return res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>Calendar connection</title></head><body><h1>${result.success ? 'Calendar connected' : 'Connection not completed'}</h1><p>Return to your schedule. You can close this window.</p><script nonce="${nonce}">if(window.opener){window.opener.postMessage(${payload},${JSON.stringify(origin)});window.close();}</script></body></html>`);
}
export async function connectCalendar(req, res, next) {
  try {
    if (!simulationEnabled() || req.body.mode !== 'simulation') throw calendarError(400, 'GOOGLE_AUTHORIZATION_REQUIRED', 'Complete the Google authorization window to connect.', 'Choose Connect Google Calendar; entering an email alone cannot authorize access.');
    if (req.body.provider && req.body.provider !== 'google' || typeof req.body.email !== 'string' || req.body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(req.body.email)) throw calendarError(400, 'INVALID_CALENDAR_EMAIL', 'Enter a valid email for the simulated connection.', 'Use an email address such as student@example.com. No Google account will be contacted.');
    const connection = await CalendarConnection.findOneAndUpdate({ student: req.user.id, ...leaseAvailable() }, { $set: { provider: 'google', mode: 'simulation', connectedEmail: req.body.email.trim(), accessToken: 'simulation', refreshToken: null, tokenExpiry: null, authorizationVerifiedAt: new Date(), authorizationId: randomBytes(16).toString('hex'), lastSyncedAt: null, syncedEventsCount: 0, syncedTerm: null, syncedTermName: '', termSyncs: [], syncStatus: 'idle', lastSyncError: null } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
    return res.json({ success: true, data: { connected: true, connectedEmail: connection.connectedEmail, mode: 'simulation' } });
  } catch (error) { next(error); }
}
export async function disconnectCalendar(req, res, next) {
  try {
    const removed = await CalendarConnection.findOneAndDelete({ student: req.user.id, ...leaseAvailable() });
    if (!removed && await CalendarConnection.exists({ student: req.user.id })) throw busy();
    return res.json({ success: true, data: { connected: false, message: 'Calendar disconnected. Existing calendar events were not deleted.' } });
  } catch (error) { next(error); }
}
async function processedContext(studentId, termId) {
  const [student, term, schedule] = await Promise.all([Student.findById(studentId).lean(), AcademicTerm.findById(termId).lean(), StudentSchedule.findOne({ student: studentId, academicTerm: termId }).lean()]);
  if (!student || !term || !schedule) throw calendarError(404, 'CALENDAR_SCHEDULE_NOT_FOUND', 'A schedule could not be found for this term.', 'Choose a term with a processed schedule, then retry.');
  if (schedule.status !== 'Processed') throw calendarError(409, 'SCHEDULE_NOT_PROCESSED', 'Only a processed schedule can be exported or synchronized.', 'Wait until your schedule is processed, then retry.');
  if (schedule.complete !== true || schedule.validationIssues?.length) throw calendarError(409, 'CALENDAR_SCHEDULE_INCOMPLETE', 'This schedule still has unresolved class assignments.', 'Ask your Advisor or Coordinator to verify and process the complete schedule before exporting or syncing.');
  return { student, term, schedule };
}
export async function syncProcessedSchedule(req, res, next) {
  const studentId = req.user.id, leaseToken = randomBytes(24).toString('hex'); let leased = false, connection, termId, context;
  try {
    termId = termIdFor(req.body.termId);
    context = await processedContext(studentId, termId);
    connection = await CalendarConnection.findOneAndUpdate({ student: studentId, ...leaseAvailable() }, { $set: { syncLease: { token: leaseToken, expiresAt: new Date(Date.now() + 120000) } } }, { returnDocument: 'after' });
    if (!connection) {
      if (await CalendarConnection.exists({ student: studentId })) throw busy();
      throw calendarError(409, 'CALENDAR_NOT_CONNECTED', 'Connect a calendar before syncing.', 'Choose Connect Google Calendar, or download a calendar file.');
    }
    leased = true;
    if (!connected(connection)) throw calendarError(409, 'CALENDAR_RECONNECT_REQUIRED', 'Your calendar connection needs to be verified.', 'Disconnect this connection and connect again through Google.');
    const assertLease = async () => {
      const saved = await CalendarConnection.updateOne({ student: studentId, 'syncLease.token': leaseToken }, { $set: { 'syncLease.expiresAt': new Date(Date.now() + 120000) } });
      if (saved.matchedCount !== 1) throw busy();
      const current = await StudentSchedule.exists({ _id: context.schedule._id, student: studentId, academicTerm: termId, status: 'Processed', updatedAt: context.schedule.updatedAt });
      if (!current) throw calendarError(409, 'CALENDAR_SCHEDULE_CHANGED', 'Your processed schedule changed during synchronization.', 'Refresh your schedule and sync again once its current version is processed.');
    };
    let accessToken;
    if (connection.mode === 'google') {
      const fresh = await usableGoogleToken(connection); accessToken = fresh.token;
      if (fresh.update) { await assertLease(); const stored = await CalendarConnection.updateOne({ student: studentId, 'syncLease.token': leaseToken }, { $set: fresh.update }); if (stored.matchedCount !== 1) throw busy(); }
    }
    const events = await buildScheduleEvents(context.schedule, context.term, context.student);
    const result = await syncEventsToGoogleCalendar(accessToken, events, { ...calendarScope(context.student, context.term), calendarId: connection.calendarId || 'primary', mode: connection.mode, assertLease });
    await assertLease();
    const checkedAt = new Date(), previous = connection.termSyncs?.find(entry => String(entry.term) === termId);
    const entry = { term: context.term._id, termName: context.term.name, lastSyncedAt: result.ok ? checkedAt : previous?.lastSyncedAt || null,
      syncedEventsCount: result.ok ? result.syncedCount : previous?.syncedEventsCount || 0, syncStatus: result.ok ? 'success' : 'failed', lastSyncError: result.ok ? null : `${result.syncedCount} of ${events.length} classes synchronized; retry to finish.` };
    const fields = { syncStatus: entry.syncStatus, lastSyncError: entry.lastSyncError, termSyncs: [...(connection.termSyncs || []).filter(item => String(item.term) !== termId).map(item => item.toObject ? item.toObject() : item), entry] };
    if (result.ok) Object.assign(fields, { lastSyncedAt: checkedAt, syncedTerm: context.term._id, syncedTermName: context.term.name, syncedEventsCount: result.syncedCount });
    const saved = await CalendarConnection.updateOne({ student: studentId, 'syncLease.token': leaseToken }, { $set: fields, $unset: { syncLease: '' } });
    if (saved.matchedCount !== 1) throw busy();
    leased = false;
    if (!result.ok) throw calendarError(502, 'CALENDAR_SYNC_INCOMPLETE', `Calendar sync is incomplete: ${result.syncedCount} of ${events.length} classes synchronized.`, 'Retry to finish without creating duplicates. If authorization failed, disconnect and connect again.');
    return res.json({ success: true, data: { mode: connection.mode, syncedCount: result.syncedCount, removedCount: result.removedCount, lastSyncedAt: checkedAt, termName: context.term.name,
      message: connection.mode === 'simulation' ? `Simulation complete for ${events.length} ${events.length === 1 ? 'class' : 'classes'}. No Google Calendar events were created.` : `${result.syncedCount} ${result.syncedCount === 1 ? 'class' : 'classes'} synchronized with Google Calendar.`,
      events: events.map(event => ({ summary: event.summary, day: event.day, time: `${event.startTime} – ${event.endTime}`, location: event.location, instructor: event.instructor })) } });
  } catch (error) {
    if (leased) {
      const message = error.calendarError ? error.message : 'Calendar sync could not be completed.';
      const previous = connection.termSyncs?.find(entry => String(entry.term) === termId);
      const fields = { syncStatus: 'failed', lastSyncError: message, ...(context ? { termSyncs: [...(connection.termSyncs || []).filter(item => String(item.term) !== termId).map(item => item.toObject ? item.toObject() : item), { term: context.term._id, termName: context.term.name, lastSyncedAt: previous?.lastSyncedAt || null, syncedEventsCount: previous?.syncedEventsCount || 0, syncStatus: 'failed', lastSyncError: message }] } : {}) };
      await CalendarConnection.updateOne({ student: studentId, 'syncLease.token': leaseToken }, { $set: fields, $unset: { syncLease: '' } }).catch(() => {});
    }
    next(error);
  }
}
export async function exportICalendar(req, res, next) {
  try {
    const termId = termIdFor(req.query.termId), context = await processedContext(req.user.id, termId);
    const events = await buildScheduleEvents(context.schedule, context.term, context.student), content = generateICalendarString(events, context.term);
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="Schedule-${String(context.term.name).replace(/[^a-zA-Z0-9_-]/g, '_')}.ics"` });
    return res.send(content);
  } catch (error) { next(error); }
}
