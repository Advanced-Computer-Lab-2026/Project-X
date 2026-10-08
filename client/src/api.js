const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';
export class ApiError extends Error {
  constructor(message, hint, code, status) { super(message); this.name = 'ApiError'; this.hint = hint || ''; this.code = code || 'REQUEST_FAILED'; this.status = status || 0; }
}
export async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method || 'GET', credentials: 'include',
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    throw new ApiError('The server could not be reached.', 'Make sure the backend is running at localhost:4000, then retry.', 'NETWORK_ERROR', 0);
  }
  let payload;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok || !payload?.success) {
    const error = payload?.error || {};
    throw new ApiError(error.message || `Request failed (${response.status}).`, error.hint || 'Retry the action; contact support if it continues.', error.code, response.status);
  }
  return payload.data;
}