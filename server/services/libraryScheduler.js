import { libraryService } from './libraryService.js';

const TICK_MS = 60_000;

// Releases unclaimed 30-minute offers and sends due-tomorrow / due-today / overdue reminders.
// The timer never keeps the process alive and a failed tick never crashes the server.
export function startLibraryScheduler({ service = libraryService, intervalMs = TICK_MS } = {}) {
  const tick = () =>
    service.runMaintenance().catch((error) => console.error('Library maintenance failed:', error.message));
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
