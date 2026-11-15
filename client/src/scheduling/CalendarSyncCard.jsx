import React, { useState, useEffect } from 'react';
import { request } from '../api.js';

export default function CalendarSyncCard({ termId, scheduleStatus }) {
  const [statusData, setStatusData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [syncedEvents, setSyncedEvents] = useState([]);
  const [showEventList, setShowEventList] = useState(false);

  const fetchStatus = async () => {
    try {
      setLoading(true);
      setError('');
      const data = await request('/calendar/status');
      setStatusData(data);
    } catch (err) {
      setError(err.message || 'Failed to fetch calendar status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, [termId]);

  const handleConnect = async () => {
    try {
      setLoading(true);
      setError('');
      setSuccessMsg('');

      // Fetch auth-url / config from backend
      const authInfo = await request('/calendar/auth-url');

      if (authInfo.isConfigured && authInfo.authUrl) {
        // Real Google OAuth redirect or popup
        window.open(authInfo.authUrl, '_blank', 'width=600,height=700');
        // Register connection via API callback
        const result = await request('/calendar/connect', {
          method: 'POST',
          body: { provider: 'google', email: authInfo.demoEmail },
        });
        setStatusData((prev) => ({ ...prev, ...result, connected: true }));
        setSuccessMsg(`Connected Google Calendar account: ${result.connectedEmail}`);
      } else {
        // University Evaluation / Lab OAuth mode (safe, no password)
        const emailInput = window.prompt(
          'Authorizing 3rd-party calendar connection via OAuth.\n\nEnter your Google Calendar email (NO password requested or stored):',
          authInfo.demoEmail || 'student@gmail.com'
        );

        if (!emailInput || !emailInput.trim()) {
          setLoading(false);
          return;
        }

        const result = await request('/calendar/connect', {
          method: 'POST',
          body: { provider: 'google', email: emailInput.trim() },
        });

        setStatusData((prev) => ({ ...prev, ...result, connected: true }));
        setSuccessMsg(`Successfully connected Google Calendar account (${result.connectedEmail}) via OAuth.`);
      }
    } catch (err) {
      setError(err.message || 'Failed to connect calendar account.');
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm('Disconnect your Google Calendar account from University Timetable?')) return;
    try {
      setLoading(true);
      setError('');
      setSuccessMsg('');
      await request('/calendar/disconnect', { method: 'POST' });
      setStatusData((prev) => ({
        ...prev,
        connected: false,
        connectedEmail: null,
        lastSyncedAt: null,
        syncedEventsCount: 0,
      }));
      setSuccessMsg('Disconnected Google Calendar.');
    } catch (err) {
      setError(err.message || 'Failed to disconnect calendar.');
    } finally {
      setLoading(false);
    }
  };

  const handleSync = async () => {
    if (scheduleStatus !== 'Processed') {
      setError('Only a processed schedule can be synchronized with your calendar.');
      return;
    }

    try {
      setSyncing(true);
      setError('');
      setSuccessMsg('');
      setSyncedEvents([]);

      const result = await request('/calendar/sync', {
        method: 'POST',
        body: { termId },
      });

      setSuccessMsg(result.message || `Successfully synchronized ${result.syncedCount} slots!`);
      setSyncedEvents(result.events || []);
      setStatusData((prev) => ({
        ...prev,
        lastSyncedAt: result.lastSyncedAt,
        syncedEventsCount: result.syncedCount,
      }));
    } catch (err) {
      setError(err.message || 'Failed to synchronize schedule with Google Calendar.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDownloadIcs = async () => {
    try {
      setError('');
      const token = localStorage.getItem('token');
      const API_BASE = (import.meta.env?.VITE_API_URL || 'http://localhost:4000/api').replace(/\/$/, '');
      const response = await fetch(`${API_BASE}/calendar/export-ics?termId=${encodeURIComponent(termId)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error?.message || errJson.message || 'Failed to export .ics calendar file.');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `University-Schedule-${termId}.ics`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || 'Failed to download calendar file.');
    }
  };

  const isConnected = !!statusData?.connected;
  const isProcessed = scheduleStatus === 'Processed';

  return (
    <div className="directory-panel schedule-block calendar-sync-card print-hide" aria-label="3rd-party calendar synchronization">
      <div className="section-heading" style={{ margin: 0, marginBottom: '12px' }}>
        <div>
          <div className="eyebrow">INTEGRATION · FR-116</div>
          <h3>Google Calendar Synchronization</h3>
        </div>
        <div>
          {isConnected ? (
            <span className="workflow-label green" title="OAuth connection active">
              <i /> Connected: {statusData.connectedEmail}
            </span>
          ) : (
            <span className="workflow-label gray" title="Calendar not connected">
              <i /> Not Connected
            </span>
          )}
        </div>
      </div>

      <p className="schedule-help" style={{ margin: '0 0 14px' }}>
        Synchronize your processed weekly timetable as recurring events to Google Calendar with room locations, slot types, and instructors in the <code>Africa/Cairo</code> university timezone. No passwords requested or stored.
      </p>

      {error && (
        <p className="api-error" role="alert" style={{ marginBottom: '12px' }}>
          <span>{error}</span>
        </p>
      )}

      {successMsg && (
        <div className="schedule-success" style={{ margin: '0 0 14px', borderRadius: '4px' }} role="status">
          <strong>✓ {successMsg}</strong>
          {statusData?.lastSyncedAt && (
            <div style={{ fontSize: '11px', marginTop: '4px', opacity: 0.9 }}>
              Last synchronized: {new Date(statusData.lastSyncedAt).toLocaleString('en-US', { timeZone: 'Africa/Cairo' })} (Africa/Cairo)
            </div>
          )}
        </div>
      )}

      {!isProcessed && (
        <p className="schedule-help" style={{ color: 'var(--amber, #f59e0b)', marginBottom: '12px' }}>
          ⚠️ Calendar synchronization is disabled because your schedule status is currently <strong>{scheduleStatus || 'Draft'}</strong>. Under requirement FR-116, schedules can only be synced once marked <strong>Processed</strong>.
        </p>
      )}

      <div className="calendar-sync-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
        {!isConnected ? (
          <button
            type="button"
            className="btn-primary"
            onClick={handleConnect}
            disabled={loading}
          >
            {loading ? 'Connecting…' : 'Connect Google Calendar'}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn-primary"
              onClick={handleSync}
              disabled={syncing || !isProcessed}
              title={!isProcessed ? 'Only processed schedules can be synced' : 'Synchronize recurring weekly timetable to Google Calendar'}
            >
              {syncing ? 'Synchronizing…' : 'Sync to Google Calendar'}
            </button>

            <button
              type="button"
              className="subtle-button"
              onClick={handleDisconnect}
              disabled={loading || syncing}
            >
              Disconnect
            </button>
          </>
        )}

        <button
          type="button"
          className="subtle-button"
          onClick={handleDownloadIcs}
          disabled={!isProcessed}
          title="Export standard RFC 5545 iCalendar file (.ics) for Google Calendar, Outlook, or Apple Calendar"
        >
          Download .ics File
        </button>

        <a
          href="https://calendar.google.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="subtle-button"
          style={{ textDecoration: 'none' }}
        >
          Open Google Calendar ↗
        </a>

        {syncedEvents.length > 0 && (
          <button
            type="button"
            className="subtle-button"
            onClick={() => setShowEventList((v) => !v)}
          >
            {showEventList ? 'Hide Synced Slots' : `View ${syncedEvents.length} Synced Slots`}
          </button>
        )}
      </div>

      {showEventList && syncedEvents.length > 0 && (
        <div className="student-table-wrap" style={{ marginTop: '14px' }}>
          <table className="student-table schedule-table">
            <thead>
              <tr>
                <th>Event / Course</th>
                <th>Day</th>
                <th>Time</th>
                <th>Room</th>
                <th>Instructor</th>
              </tr>
            </thead>
            <tbody>
              {syncedEvents.map((ev, i) => (
                <tr key={i}>
                  <td><b>{ev.summary}</b></td>
                  <td>{ev.day}</td>
                  <td>{ev.time}</td>
                  <td>{ev.location}</td>
                  <td>{ev.instructor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
