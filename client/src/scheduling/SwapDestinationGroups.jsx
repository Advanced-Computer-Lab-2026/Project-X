import React, { useEffect, useState } from 'react';
import { request } from '../api.js';
import WeeklyCalendar from './WeeklyCalendar.jsx';

export default function SwapDestinationGroups({ termId }) {
  const [data, setData] = useState(null);
  const [swapState, setSwapState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState('');

  // Swap submission state
  const [selectedDesiredGroups, setSelectedDesiredGroups] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitNotice, setSubmitNotice] = useState('');

  // Clear notice only when termId changes
  useEffect(() => {
    setSubmitNotice('');
    setSubmitError('');
    setSelectedDesiredGroups([]);
  }, [termId]);

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setData(null);
    setSelectedId('');

    Promise.all([
      request(`/scheduling/my/swap-destinations?termId=${encodeURIComponent(termId)}`, {
        signal: controller.signal,
      }),
      request(`/scheduling/my/swap-requests?termId=${encodeURIComponent(termId)}`, {
        signal: controller.signal,
      }).catch((e) => {
        console.warn('Failed to load swap requests:', e);
        return null;
      }),
    ])
      .then(([destinations, swapInfo]) => {
        if (!current) return;
        setData(destinations);
        // request() in api.js extracts payload.data, so swapInfo is directly the data object
        const resolvedSwapState =
          swapInfo && typeof swapInfo === 'object'
            ? swapInfo.requests !== undefined
              ? swapInfo
              : swapInfo.data || null
            : null;
        setSwapState(resolvedSwapState);
      })
      .catch((failure) => {
        if (current && failure.name !== 'AbortError') {
          setError(`${failure.message} ${failure.hint || ''}`.trim());
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });

    return () => {
      current = false;
      controller.abort();
    };
  }, [termId, attempt]);

  const groups = data?.eligibleDestinationGroups || [];
  const selected = groups.find((group) => String(group.templateId) === selectedId);
  const activeRequest = swapState?.activeRequest || null;
  const allRequests = swapState?.requests || [];
  const isDeadlinePassed = swapState?.isDeadlinePassed || false;

  const toggleGroupSelection = (groupNumber) => {
    if (activeRequest || isDeadlinePassed) return;
    setSelectedDesiredGroups((prev) =>
      prev.includes(groupNumber)
        ? prev.filter((g) => g !== groupNumber)
        : [...prev, groupNumber].sort()
    );
  };

  const handleSubmitSwapRequest = async () => {
    if (!selectedDesiredGroups.length || activeRequest || isDeadlinePassed) return;
    setSubmitting(true);
    setSubmitError('');

    try {
      await request('/scheduling/my/swap-requests', {
        method: 'POST',
        body: {
          termId,
          desiredGroupNumbers: selectedDesiredGroups,
        },
      });

      setSubmitNotice(
        `Whole-schedule swap request submitted successfully into desired group(s): ${selectedDesiredGroups.map((g) => `Group ${g}`).join(', ')}.`
      );
      setSelectedDesiredGroups([]);
      // Trigger data reload so active request and history appear immediately
      setAttempt((v) => v + 1);
    } catch (failure) {
      setSubmitError(`${failure.message} ${failure.hint || ''}`.trim());
    } finally {
      setSubmitting(false);
    }
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return '—';
    try {
      return new Date(dateStr).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    } catch {
      return String(dateStr);
    }
  };

  return (
    <section
      className="schedule-page schedule-destinations print-hide"
      aria-labelledby="swap-groups-title"
    >
      <div className="section-heading">
        <div>
          <h3 id="swap-groups-title">Whole-schedule swap</h3>
          <p className="schedule-help">
            View eligible destination groups and submit a whole-schedule swap request.
          </p>
        </div>
        {data && (
          <span className="member-count">
            {groups.length} ELIGIBLE GROUP{groups.length === 1 ? '' : 'S'}
          </span>
        )}
      </div>

      {loading && <p role="status">Loading eligible destination groups and swap status...</p>}
      {error && (
        <p className="api-error" role="alert">
          {error}{' '}
          <button className="text-button" onClick={() => setAttempt((v) => v + 1)}>
            Retry
          </button>
        </p>
      )}

      {data && (
        <>
          {/* Current schedule & Auto-populated details */}
          <div
            className="directory-panel schedule-summary"
            style={{ margin: '14px 0', padding: '14px 18px' }}
          >
            <div className="detail-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
              <div>
                <small>CURRENT GROUP</small>
                <b>Group {data.currentGroupNumber || 'Not assigned'}</b>
                <span className="schedule-help" style={{ display: 'block', fontSize: '10px' }}>
                  Auto-populated from processed schedule (read-only)
                </span>
              </div>
              <div>
                <small>ACADEMIC TERM</small>
                <b>{data.academicTerm?.name}</b>
                <span className="schedule-help" style={{ display: 'block', fontSize: '10px' }}>
                  {data.registeredCourseCodes?.length || 0} registered subject(s)
                </span>
              </div>
              <div>
                <small>SWAP DEADLINE</small>
                <b>{formatDate(swapState?.swapDeadline) || 'Configured in term'}</b>
                {isDeadlinePassed ? (
                  <span className="workflow-label red" style={{ marginTop: '4px' }}>
                    Deadline passed
                  </span>
                ) : (
                  <span className="workflow-label green" style={{ marginTop: '4px' }}>
                    Open for requests
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Success / Error Alerts */}
          {submitNotice && (
            <div
              className="directory-panel"
              style={{
                borderLeft: '4px solid var(--green, #15803d)',
                padding: '12px 16px',
                marginBottom: '14px',
                color: 'var(--ink)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
              role="status"
            >
              <div>✅ {submitNotice}</div>
              <button
                type="button"
                className="text-button"
                onClick={() => setSubmitNotice('')}
                style={{ fontSize: '12px', marginLeft: 12 }}
              >
                Dismiss
              </button>
            </div>
          )}
          {submitError && (
            <p className="api-error" role="alert">
              ❌ {submitError}
            </p>
          )}

          {/* Active Request Card */}
          {activeRequest && (
            <div
              className="advisor-panel"
              style={{
                marginBottom: '19px',
                borderLeft: '4px solid var(--teal, #0f766e)',
              }}
            >
              <div className="advisor-panel-head">
                <div>
                  <h3 style={{ fontSize: '16px' }}>Active swap request</h3>
                  <p>You have an open swap request awaiting an eligible match.</p>
                </div>
                <span className="workflow-label green">Status: Open</span>
              </div>
              <div style={{ padding: '16px 18px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px' }}>
                  <div>
                    <small className="schedule-help" style={{ fontWeight: 600 }}>CURRENT ASSIGNMENT</small>
                    <b style={{ display: 'block', fontSize: '14px', marginTop: '2px' }}>Group {activeRequest.currentGroupNumber}</b>
                  </div>
                  <div>
                    <small className="schedule-help" style={{ fontWeight: 600 }}>DESIRED DESTINATION(S)</small>
                    <b style={{ display: 'block', fontSize: '14px', marginTop: '2px', color: 'var(--teal)' }}>
                      {activeRequest.desiredGroupNumbers?.map((g) => `Group ${g}`).join(', ')}
                    </b>
                  </div>
                  <div>
                    <small className="schedule-help" style={{ fontWeight: 600 }}>SUBMITTED</small>
                    <span style={{ display: 'block', fontSize: '13px', marginTop: '2px' }}>{formatDate(activeRequest.createdAt)}</span>
                  </div>
                  <div>
                    <small className="schedule-help" style={{ fontWeight: 600 }}>SWAP DEADLINE</small>
                    <span style={{ display: 'block', fontSize: '13px', marginTop: '2px' }}>{formatDate(activeRequest.expiresAt)}</span>
                  </div>
                </div>
                <p className="schedule-help" style={{ marginTop: '14px', borderTop: '1px solid var(--line)', paddingTop: '10px' }}>
                  ℹ️ Only one active swap request is allowed at a time. The system will automatically exchange your complete schedule when an eligible student accepts the swap.
                </p>
              </div>
            </div>
          )}

          {/* Eligible Destination Groups Table */}
          <div className="advisor-panel" style={{ marginBottom: 19 }}>
            <div className="advisor-panel-head">
              <div>
                <h3>Eligible destination groups</h3>
                <p>
                  Groups in this term teaching the exact same subjects as your current schedule.
                </p>
              </div>
              <span className="member-count">
                {groups.length} {groups.length === 1 ? 'GROUP' : 'GROUPS'}
              </span>
            </div>

            <div className="student-table-wrap">
              {!groups.length ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--muted)' }}>
                  No other published group in this term has exactly your registered subjects and a
                  complete timetable.
                </div>
              ) : (
                <table className="student-table schedule-table schedule-destination-table">
                  <thead>
                    <tr>
                      {!activeRequest && !isDeadlinePassed && (
                        <th style={{ width: '70px', textAlign: 'center' }}>DESIRED</th>
                      )}
                      <th>GROUP NUMBER</th>
                      <th>SCHEDULE</th>
                      <th>SUBJECTS</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((group) => {
                      const isChecked = selectedDesiredGroups.includes(group.groupNumber);
                      const isDesiredInActive =
                        activeRequest?.desiredGroupNumbers?.includes(group.groupNumber);

                      return (
                        <tr
                          key={group.templateId}
                          style={isChecked ? { background: 'var(--paper)' } : undefined}
                        >
                          {!activeRequest && !isDeadlinePassed && (
                            <td
                              style={{ textAlign: 'center' }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                id={`group-select-${group.groupNumber}`}
                                aria-label={`Select Group ${group.groupNumber} as desired swap group`}
                                checked={isChecked}
                                onChange={() => toggleGroupSelection(group.groupNumber)}
                              />
                            </td>
                          )}
                          <td data-label="Group number">
                            <b>Group {group.groupNumber}</b>
                            {isDesiredInActive && (
                              <span
                                className="workflow-label green"
                                style={{ marginLeft: '8px', fontSize: '10px' }}
                              >
                                Selected in Active Request
                              </span>
                            )}
                          </td>
                          <td data-label="Schedule">
                            {group.name}
                            {group.sameTimetable && (
                              <small className="blocker-label">
                                Same timetable as your current group
                              </small>
                            )}
                          </td>
                          <td data-label="Subjects">
                            {group.registeredCourses.map((c) => c.courseCode).join(', ')}
                          </td>
                          <td className="schedule-destination-action">
                            <button
                              type="button"
                              className="text-button"
                              aria-label={`View weekly schedule for group ${group.groupNumber}, ${group.name}`}
                              aria-pressed={selectedId === String(group.templateId)}
                              onClick={() => setSelectedId(String(group.templateId))}
                            >
                              View weekly schedule
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Submission Action Bar */}
            {!activeRequest && !isDeadlinePassed && groups.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px',
                  padding: '16px 18px',
                  borderTop: '1px solid var(--line)',
                }}
              >
                <div>
                  <span style={{ fontSize: '12px' }}>
                    Selected desired group(s):{' '}
                    <b>
                      {selectedDesiredGroups.length > 0
                        ? selectedDesiredGroups.map((g) => `Group ${g}`).join(', ')
                        : 'None selected'}
                    </b>
                  </span>
                  <small className="schedule-help" style={{ display: 'block' }}>
                    Check one or more groups above, then submit your whole-schedule swap request.
                  </small>
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={submitting || selectedDesiredGroups.length === 0}
                  onClick={handleSubmitSwapRequest}
                >
                  {submitting
                    ? 'Submitting request...'
                    : `Submit swap request (${selectedDesiredGroups.length} group${
                        selectedDesiredGroups.length === 1 ? '' : 's'
                      })`}
                </button>
              </div>
            )}
          </div>

          {/* Weekly Schedule Preview for selected group */}
          {selected && (
            <section
              aria-label={`Group ${selected.groupNumber} complete weekly schedule`}
              style={{ marginBottom: '20px' }}
            >
              <div className="section-heading">
                <h3>
                  Group {selected.groupNumber} · {selected.name}
                </h3>
                <button
                  className="subtle-button"
                  onClick={() => setSelectedId('')}
                >
                  Close schedule
                </button>
              </div>
              <WeeklyCalendar slots={selected.schedule} />
              <div className="student-table-wrap">
                <table className="student-table schedule-table schedule-component-table">
                  <thead>
                    <tr>
                      <th>COURSE</th>
                      <th>COMPONENT</th>
                      <th>DAY</th>
                      <th>TIME</th>
                      <th>ROOM</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.schedule.map((slot, index) => (
                      <tr key={`${slot.slotId}-${index}`}>
                        <td>{slot.courseCode}</td>
                        <td>{slot.type}</td>
                        <td>{slot.day}</td>
                        <td>
                          {slot.startTime}-{slot.endTime}
                        </td>
                        <td>{slot.location}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* My Swap Requests History Table */}
          {allRequests.length > 0 && (
            <div className="advisor-panel" style={{ marginTop: '24px' }}>
              <div className="advisor-panel-head">
                <div>
                  <h3>My swap requests</h3>
                  <p>All whole-schedule swap requests submitted for this academic term.</p>
                </div>
                <span className="member-count">
                  {allRequests.length} {allRequests.length === 1 ? 'REQUEST' : 'REQUESTS'}
                </span>
              </div>
              <div className="student-table-wrap">
                <table className="student-table">
                  <thead>
                    <tr>
                      <th>CURRENT GROUP</th>
                      <th>DESIRED GROUP(S)</th>
                      <th>STATUS</th>
                      <th>SUBMITTED AT</th>
                      <th>EXPIRES AT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allRequests.map((req) => (
                      <tr key={req._id || req.id} style={{ cursor: 'default' }}>
                        <td>
                          <b>Group {req.currentGroupNumber}</b>
                        </td>
                        <td>
                          {req.desiredGroupNumbers?.map((g) => `Group ${g}`).join(', ') || '—'}
                        </td>
                        <td>
                          <span
                            className={
                              req.status === 'Open'
                                ? 'workflow-label green'
                                : req.status === 'Completed'
                                ? 'workflow-label blue'
                                : 'workflow-label gray'
                            }
                          >
                            {req.status}
                          </span>
                        </td>
                        <td>{formatDate(req.createdAt)}</td>
                        <td>{formatDate(req.expiresAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
