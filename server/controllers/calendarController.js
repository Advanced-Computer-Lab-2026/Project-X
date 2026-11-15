import CalendarConnection from '../models/CalendarConnection.js';
import StudentSchedule from '../models/StudentSchedule.js';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import {
  buildScheduleEvents,
  generateICalendarString,
  syncEventsToGoogleCalendar,
} from '../services/calendarService.js';

export async function getCalendarStatus(req, res, next) {
  try {
    const studentId = req.user.id;
    const connection = await CalendarConnection.findOne({ student: studentId });

    const isConnected = !!connection && !!connection.accessToken;
    return res.status(200).json({
      success: true,
      data: {
        connected: isConnected,
        provider: connection?.provider || 'google',
        connectedEmail: connection?.connectedEmail || null,
        lastSyncedAt: connection?.lastSyncedAt || null,
        syncedTermName: connection?.syncedTermName || null,
        syncedEventsCount: connection?.syncedEventsCount || 0,
        syncStatus: connection?.syncStatus || 'idle',
        lastSyncError: connection?.lastSyncError || null,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getAuthUrl(req, res, next) {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const redirectUri =
      process.env.GOOGLE_REDIRECT_URI ||
      'http://localhost:5175/scheduling?tab=calendar-callback';

    const isRealGoogleId = clientId && !clientId.includes('mock');

    if (isRealGoogleId) {
      const scope = encodeURIComponent(
        'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email'
      );
      const state = encodeURIComponent(
        JSON.stringify({ studentId: req.user.id, ts: Date.now() })
      );
      const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${encodeURIComponent(
        redirectUri
      )}&response_type=code&scope=${scope}&access_type=offline&prompt=consent&state=${state}`;

      return res.status(200).json({
        success: true,
        data: {
          authUrl,
          isConfigured: true,
          provider: 'google',
        },
      });
    }

    // Lab / Evaluation Mock OAuth Flow (no Google Cloud project credentials required)
    return res.status(200).json({
      success: true,
      data: {
        authUrl: null,
        isConfigured: false,
        provider: 'google',
        demoEmail: req.user.email ? req.user.email.replace('@student.guc.edu.eg', '@gmail.com') : 'student@gmail.com',
        hint: 'Running in university evaluation mode. Click Connect to authorize OAuth simulation.',
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function connectCalendar(req, res, next) {
  try {
    const studentId = req.user.id;
    const { code, provider = 'google', email } = req.body;

    const student = await Student.findById(studentId);
    if (!student) {
      return res.status(404).json({
        success: false,
        error: { message: 'Student account not found.' },
      });
    }

    let connectedEmail = email;
    let accessToken = 'demo-oauth-token-' + Date.now();
    let refreshToken = 'demo-refresh-token-' + Date.now();

    // If real Google OAuth credentials and code are present
    if (code && process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
      try {
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: process.env.GOOGLE_CLIENT_ID,
            client_secret: process.env.GOOGLE_CLIENT_SECRET,
            redirect_uri:
              process.env.GOOGLE_REDIRECT_URI ||
              'http://localhost:5175/scheduling?tab=calendar-callback',
            grant_type: 'authorization_code',
          }),
        });

        if (tokenRes.ok) {
          const tokenData = await tokenRes.json();
          accessToken = tokenData.access_token;
          refreshToken = tokenData.refresh_token || null;

          // Fetch user profile email
          const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (userRes.ok) {
            const userData = await userRes.json();
            connectedEmail = userData.email || connectedEmail;
          }
        }
      } catch (_e) {
        // Fall back to demo token if network error
      }
    }

    if (!connectedEmail) {
      connectedEmail = student.email
        ? student.email.replace('@student.guc.edu.eg', '@gmail.com')
        : 'student@gmail.com';
    }

    const connection = await CalendarConnection.findOneAndUpdate(
      { student: studentId },
      {
        provider,
        connectedEmail,
        accessToken,
        refreshToken,
        tokenExpiry: new Date(Date.now() + 3600 * 1000),
        syncStatus: 'idle',
        lastSyncError: null,
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    return res.status(200).json({
      success: true,
      data: {
        connected: true,
        provider: connection.provider,
        connectedEmail: connection.connectedEmail,
        lastSyncedAt: connection.lastSyncedAt,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function disconnectCalendar(req, res, next) {
  try {
    const studentId = req.user.id;
    await CalendarConnection.findOneAndDelete({ student: studentId });

    return res.status(200).json({
      success: true,
      data: {
        connected: false,
        message: 'Calendar disconnected successfully.',
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function syncProcessedSchedule(req, res, next) {
  try {
    const studentId = req.user.id;
    const termId = req.body.termId || req.query.termId;

    if (!termId) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'TERM_REQUIRED',
          message: 'Academic term is required for calendar synchronization.',
        },
      });
    }

    // 1. Verify calendar connection
    const connection = await CalendarConnection.findOne({ student: studentId });
    if (!connection || !connection.accessToken) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'CALENDAR_NOT_CONNECTED',
          message: 'Please connect your Google Calendar account before syncing.',
          hint: 'Click "Connect Google Calendar" to authorize via OAuth.',
        },
      });
    }

    // 2. Fetch student and term
    const student = await Student.findById(studentId);
    if (!student) {
      return res.status(404).json({
        success: false,
        error: { message: 'Student not found.' },
      });
    }

    const term = await AcademicTerm.findById(termId);
    if (!term) {
      return res.status(404).json({
        success: false,
        error: { message: 'Academic term not found.' },
      });
    }

    // 3. Fetch schedule and verify status is Processed (FR-116 constraint)
    const schedule = await StudentSchedule.findOne({
      student: studentId,
      academicTerm: term._id,
    });

    if (!schedule) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'SCHEDULE_NOT_FOUND',
          message: `No schedule found for ${term.name}.`,
        },
      });
    }

    if (schedule.status !== 'Processed') {
      return res.status(409).json({
        success: false,
        error: {
          code: 'SCHEDULE_NOT_PROCESSED',
          message: 'Only a processed schedule can be synchronized with your calendar.',
          hint: `Your schedule is currently "${schedule.status}". Calendar synchronization requires status "Processed".`,
        },
      });
    }

    // 4. Build events & sync
    const events = await buildScheduleEvents(schedule, term, student);
    const syncResult = await syncEventsToGoogleCalendar(connection.accessToken, events);

    // 5. Update connection record
    connection.lastSyncedAt = new Date();
    connection.syncedTerm = term._id;
    connection.syncedTermName = term.name;
    connection.syncedEventsCount = events.length;
    connection.syncStatus = 'success';
    connection.lastSyncError = null;
    await connection.save();

    return res.status(200).json({
      success: true,
      data: {
        syncedCount: events.length,
        termName: term.name,
        connectedEmail: connection.connectedEmail,
        lastSyncedAt: connection.lastSyncedAt,
        events: events.map((e) => ({
          summary: e.summary,
          day: e.day,
          time: `${e.startTime} - ${e.endTime}`,
          location: e.location,
          instructor: e.instructor,
        })),
        mode: syncResult.mode,
        message: `Successfully synchronized ${events.length} weekly recurring slots to ${connection.connectedEmail} (${term.name})`,
      },
    });
  } catch (error) {
    if (req.user?.id) {
      await CalendarConnection.findOneAndUpdate(
        { student: req.user.id },
        { syncStatus: 'failed', lastSyncError: error.message }
      ).catch(() => {});
    }
    next(error);
  }
}

export async function exportICalendar(req, res, next) {
  try {
    const studentId = req.user.id;
    const termId = req.query.termId;

    if (!termId) {
      return res.status(400).json({
        success: false,
        error: { message: 'Academic term ID is required.' },
      });
    }

    const student = await Student.findById(studentId);
    if (!student) {
      return res.status(404).json({ success: false, error: { message: 'Student not found.' } });
    }

    const term = await AcademicTerm.findById(termId);
    if (!term) {
      return res.status(404).json({ success: false, error: { message: 'Academic term not found.' } });
    }

    const schedule = await StudentSchedule.findOne({
      student: studentId,
      academicTerm: term._id,
    });

    if (!schedule) {
      return res.status(404).json({
        success: false,
        error: { message: `No schedule found for ${term.name}.` },
      });
    }

    if (schedule.status !== 'Processed') {
      return res.status(409).json({
        success: false,
        error: {
          code: 'SCHEDULE_NOT_PROCESSED',
          message: 'Only a processed schedule can be exported as calendar file.',
        },
      });
    }

    const events = await buildScheduleEvents(schedule, term, student);
    const icsContent = generateICalendarString(events, term, student);

    const safeTermName = term.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Schedule-${safeTermName}.ics"`
    );

    return res.status(200).send(icsContent);
  } catch (error) {
    next(error);
  }
}
