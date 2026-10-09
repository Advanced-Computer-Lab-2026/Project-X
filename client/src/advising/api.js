// Keep advising requests on the shared authenticated API client so they send
// the same Bearer token and use the same API base URL as the rest of the app.
import { request as apiRequest } from '../api.js';

const request = (path, { params = {}, signal, method = 'GET', body } = {}) => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') query.set(key, value);
  });
  const queryString = query.size ? `?${query.toString()}` : '';

  return apiRequest(`/advising-students${path}${queryString}`, { method, body, signal });
};

// filters: { q, advisor, major, advisingReason, workflowStatus, pendingRequestType }
export const getAdvisingStudents = (filters, signal) => request('', { params: filters, signal });
export const getAdvisingStudentFilters = (signal) => request('/filters', { signal });
export const getAdvisingStudent = (id, signal) => request(`/${encodeURIComponent(id)}`, { signal });
export const getMandatoryCandidates = (id, signal) => request(`/${encodeURIComponent(id)}/mandatory-candidates`, { signal });
export const getTranscript = (id, signal) => request(`/${encodeURIComponent(id)}/transcript`, { signal });
export const updatePreferences = (id, preferences, signal) => request(`/${encodeURIComponent(id)}/preferences`, {
  method: 'PUT',
  body: { preferences },
  signal,
});
