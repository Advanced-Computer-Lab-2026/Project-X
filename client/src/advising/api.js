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
// For the next two, pass 'me' as the id to load the signed-in advising student's own record.
export const getAdvisingStudent = (id, signal, termId) => request(`/${encodeURIComponent(id)}`, { signal, params: { termId } });
export const getTranscript = (id, signal) => request(`/${encodeURIComponent(id)}/transcript`, { signal });
export const getMandatoryCandidates = (id, signal) => request(`/${encodeURIComponent(id)}/mandatory-candidates`, { signal });
export const getMyWallet = (signal) => request('/me/wallet', { signal });
// Only the advising student can change their own preferences (FR57).
export const updateMyPreferences = (preferences, signal) => request('/me/preferences', {
  method: 'PUT',
  body: { preferences },
  signal,
});

// Draft schedule slots (FR75-78). courseCode is the code as stored, for example "MATH 301".
const schedulePath = (id, courseCode = '') => `/${encodeURIComponent(id)}/schedule${courseCode ? `/courses/${encodeURIComponent(courseCode)}/slots` : ''}`;
export const getAdvisingSchedule = (id, termId, signal) => request(schedulePath(id), { params: { termId }, signal });
export const getCourseSlotOptions = (id, termId, courseCode, signal) => request(schedulePath(id, courseCode), { params: { termId }, signal });
export const assignCourseSlots = (id, termId, courseCode, slotIds) => request(schedulePath(id, courseCode), { method: 'POST', body: { termId, slotIds } });
export const removeCourseSlot = (id, termId, courseCode, slotId) => request(`${schedulePath(id, courseCode)}/${encodeURIComponent(slotId)}`, { method: 'DELETE', params: { termId } });
export const changeCourseSlot = (id, termId, courseCode, slotId, newSlotId) => request(`${schedulePath(id, courseCode)}/${encodeURIComponent(slotId)}`, { method: 'PUT', body: { termId, newSlotId } });
