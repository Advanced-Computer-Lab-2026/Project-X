// All data access for the advising-students module goes through this file.
const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '');
const BASE = `${API_URL}/api/advising-students`;

export class ApiError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'ApiError';
    this.hint = hint;
  }
}

const request = async (path, { params = {}, signal, method = 'GET', body } = {}) => {
  const url = new URL(`${BASE}${path}`);
  Object.entries(params).forEach(([key, value]) => { if (value) url.searchParams.set(key, value); });

  let response;
  try {
    const options = { method, signal, credentials: 'include' };
    if (body) {
        options.headers = { 'Content-Type': 'application/json' };
        options.body = body;
    }
    response = await fetch(url, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError('We could not reach the server.', 'Check that the backend is running, then try again.');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = data?.error || {};
    throw new ApiError(
      error.message || data?.message || `The server answered with an error (${response.status}).`,
      error.hint || data?.hint || 'Please try again in a moment.',
    );
  }
  return data;
};

// filters: { q, advisor, major, advisingReason, workflowStatus, pendingRequestType }
export const getAdvisingStudents = (filters, signal) => request('', { params: filters, signal });
export const getAdvisingStudentFilters = (signal) => request('/filters', { signal });
export const getAdvisingStudent = (id, signal) => request(`/${encodeURIComponent(id)}`, { signal });
export const getMandatoryCandidates = (id, signal) => request(`/${encodeURIComponent(id)}/mandatory-candidates`, { signal });
export const getTranscript = (id, signal) => request(`/${encodeURIComponent(id)}/transcript`, { signal });
export const updatePreferences = (id, preferences, signal) => request(`/${encodeURIComponent(id)}/preferences`, {
    method: 'PUT',
    body: JSON.stringify({ preferences }),
    signal
});