const validVersion = (value) => Number.isSafeInteger(value) && value > 0;

// Derive only from the immutable workflow order. A Reopened event before any
// Processed event has no defensible version and is intentionally left unknown.
export function resolveWorkflowHistoryVersions(history = []) {
  let currentVersion = 0;
  let processed = false;
  let readyVersion = null;

  // Mongoose subdocuments do not expose their schema fields through object
  // spread. Normalize them first so legacy actions remain visible to the
  // version state machine; plain/lean history entries pass through unchanged.
  const entries = history.map((entry) => (typeof entry?.toObject === 'function' ? entry.toObject() : entry));

  return entries.map((entry) => {
    const stored = validVersion(entry.scheduleVersion) ? entry.scheduleVersion : null;
    let scheduleVersion = stored;

    if (entry.action === 'Ready for Student Review') {
      if (processed) {
        scheduleVersion = stored;
        readyVersion = null;
      } else {
        scheduleVersion ??= currentVersion + 1;
        readyVersion = scheduleVersion;
      }
    } else if (entry.action === 'Processed') {
      if (scheduleVersion === null) {
        scheduleVersion = processed ? null : (readyVersion ?? currentVersion + 1);
      }
      if (validVersion(scheduleVersion)) {
        currentVersion = Math.max(currentVersion, scheduleVersion);
        processed = true;
      }
      readyVersion = null;
    } else if (entry.action === 'Reopened') {
      scheduleVersion ??= processed && currentVersion > 0 ? currentVersion : null;
      if (validVersion(scheduleVersion)) currentVersion = Math.max(currentVersion, scheduleVersion);
      processed = false;
      readyVersion = null;
    }

    return { ...entry, scheduleVersion: validVersion(scheduleVersion) ? scheduleVersion : null };
  });
}

// __v is intentionally not consulted. If a legacy history is ambiguous, start
// the FR-123 counter at zero for subsequent tracked processing; old entries
// themselves continue to display as "Not recorded".
export function currentScheduleVersion(schedule) {
  if (Number.isSafeInteger(schedule.scheduleVersion) && schedule.scheduleVersion >= 0) {
    return schedule.scheduleVersion;
  }
  const resolved = resolveWorkflowHistoryVersions(schedule.workflowHistory || []);
  return resolved.reduce((latest, entry) => (
    entry.action === 'Processed' && validVersion(entry.scheduleVersion)
      ? Math.max(latest, entry.scheduleVersion)
      : latest
  ), 0);
}

export function nextScheduleVersion(schedule) {
  return currentScheduleVersion(schedule) + 1;
}

export function reopenedScheduleVersion(schedule) {
  const resolved = resolveWorkflowHistoryVersions(schedule.workflowHistory || []);
  const processedEntries = resolved.filter((entry) => entry.action === 'Processed');
  if (Number.isSafeInteger(schedule.scheduleVersion) && schedule.scheduleVersion > 0) return schedule.scheduleVersion;
  const lastProcessed = processedEntries.at(-1);
  return validVersion(lastProcessed?.scheduleVersion) ? lastProcessed.scheduleVersion : null;
}

export function versionedWorkflowHistory(history = []) {
  return resolveWorkflowHistoryVersions(history).reverse();
}
