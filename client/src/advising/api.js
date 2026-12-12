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
export const getExtraHoursCourseOptions = (studentId, termId, signal) => request(`/extra-hours-course-options/${encodeURIComponent(studentId)}`, { params: { termId }, signal });
export const getAdvisingStudentFilters = (signal) => request('/filters', { signal });
// For the next two, pass 'me' as the id to load the signed-in advising student's own record.
export const getAdvisingStudent = (id, signal, termId) => request(`/${encodeURIComponent(id)}`, { signal, params: { termId } });
export const getTranscript = (id, signal) => request(`/${encodeURIComponent(id)}/transcript`, { signal });
export const getMandatoryCandidates = (id, signal) => request(`/${encodeURIComponent(id)}/mandatory-candidates`, { signal });
export const getMyWallet = (signal) => request('/me/wallet', { signal });
// Deterministic recovery analysis and private plans belong only to the signed-in Advising Student.
export const getMyRecoveryAnalysis = (signal) => request('/me/recovery-planner', { signal });
export const getMyRecoveryPlans = (signal) => request('/me/recovery-plans', { signal });
export const saveMyRecoveryPlan = (strategy) => request('/me/recovery-plans', { method: 'POST', body: { strategy } });
export const getMyRecoveryPlan = (planId, signal) => request(`/me/recovery-plans/${encodeURIComponent(planId)}`, { signal });
export const shareMyRecoveryPlan = (planId) => request(`/me/recovery-plans/${encodeURIComponent(planId)}/share`, { method: 'POST', body: {} });
export const deleteMyRecoveryPlan = (planId) => request(`/me/recovery-plans/${encodeURIComponent(planId)}`, { method: 'DELETE' });
export const getSharedRecoveryPlans = (signal) => request('/recovery-plans', { signal });
export const getSharedRecoveryPlan = (planId, signal) => request(`/recovery-plans/${encodeURIComponent(planId)}`, { signal });
export const addSharedRecoveryPlanFeedback = (planId, note, idempotencyKey) => request(`/recovery-plans/${encodeURIComponent(planId)}/feedback`, { method: 'POST', body: { note, idempotencyKey } });
// FR40-42: advising students may request or withdraw changes to assigned slots before processing.
export const getMySlotChangeRequests = (termId, signal) => request('/me/slot-change-requests', { params: { termId }, signal });
export const createMySlotChangeRequest = (requestData) => request('/me/slot-change-requests', { method: 'POST', body: requestData });
export const withdrawMySlotChangeRequest = (requestId) => request(`/me/slot-change-requests/${encodeURIComponent(requestId)}/withdraw`, { method: 'POST', body: {} });
// FR43-45: staff inbox is role-scoped and supports request search and filters.
export const getAdvisingSlotChangeRequests = (filters = {}, signal) => request('/slot-change-requests', { params: filters, signal });
export const createCourseOfferingRequest = (payload) => apiRequest('/course-offering-requests', { method: 'POST', body: payload });
export const getMyCourseOfferingRequests = (filters = {}, signal) => {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== undefined && value !== null && value !== '').map(([key, value]) => [key, String(value)]));
  return apiRequest(`/course-offering-requests/mine?${query.toString()}`, { signal });
};
// FR46: view details of a specific advising-student slot-change request.
export const getAdvisingSlotChangeRequestById = (requestId, signal) => request(`/slot-change-requests/${encodeURIComponent(requestId)}`, { signal });
// FR47: compare current slot with available alternatives, remaining seats and timetable clashes.
export const getSlotChangeAlternatives = (requestId, signal) => request(`/slot-change-requests/${encodeURIComponent(requestId)}/alternatives`, { signal });
// FR48: approve or reject an advising-student slot-change request with an optional response note.
export const decideSlotChangeRequest = (requestId, decisionData) => request(`/slot-change-requests/${encodeURIComponent(requestId)}/decision`, { method: 'POST', body: decisionData });

// Req 83-88: Extra credit hours requests
export const createExtraHoursRequest = (data) => request('/extra-hours-requests', { method: 'POST', body: data });
export const getExtraHoursRequests = (filters = {}, signal) => request('/extra-hours-requests', { params: filters, signal });
export const getExtraHoursRequestById = (requestId, signal) => request(`/extra-hours-requests/${encodeURIComponent(requestId)}`, { signal });
export const decideExtraHoursRequest = (requestId, decisionData) => request(`/extra-hours-requests/${encodeURIComponent(requestId)}/decision`, { method: 'POST', body: decisionData });
export const withdrawExtraHoursRequest = (requestId) => request(`/extra-hours-requests/${encodeURIComponent(requestId)}/withdraw`, { method: 'POST', body: {} });
export const getMyExtraHoursRequests = (params = {}, signal) => request('/me/extra-hours-requests', { params, signal });
export const getMyExtraHoursRequestById = (requestId, signal) => request(`/me/extra-hours-requests/${encodeURIComponent(requestId)}`, { signal });
export const getMyExtraHoursFinancialHistory = (page = 1, signal) => request('/me/extra-hours-financial-history', { params: { page }, signal });

// Req 90-95: settling an approved extra-hours request (student routes use the signed-in student's token).
const settlePath = (requestId, suffix = '') => `/me/extra-hours-requests/${encodeURIComponent(requestId)}${suffix}`;
export const getExtraHoursSettlement = (requestId, signal) => request(settlePath(requestId, '/settlement'), { signal });
export const saveExtraHoursSettlementChoice = (requestId, option) => request(settlePath(requestId, '/settlement-choice'), { method: 'PUT', body: { option } });
export const payExtraHoursWithWallet = (requestId) => request(settlePath(requestId, '/pay/wallet'), { method: 'POST', body: {} });
export const startExtraHoursGatewayPayment = (requestId) => request(settlePath(requestId, '/pay/gateway'), { method: 'POST', body: {} });
export const retryExtraHoursGatewayPayment = (requestId) => request(settlePath(requestId, '/pay/gateway/retry'), { method: 'POST', body: {} });
// `search` is the raw query string the payment provider appended to the return URL ("?id=1&success=true&hmac=..."), forwarded unmodified.
export const getExtraHoursGatewayResult = (requestId, attemptId, search = '', signal) => apiRequest(`/advising-students${settlePath(requestId, `/pay/gateway/${encodeURIComponent(attemptId)}/result`)}${search}`, { signal });
export const cancelExtraHoursGatewayPayment = (requestId, attemptId) => request(settlePath(requestId, `/pay/gateway/${encodeURIComponent(attemptId)}/cancel`), { method: 'POST', body: {} });
export const confirmExtraHoursDeferral = (requestId) => request(settlePath(requestId, '/defer/confirm'), { method: 'POST', body: {} });
export const getExtraHoursReceipt = (requestId, signal) => request(settlePath(requestId, '/receipt'), { signal });
export const getMyExtraHoursHistory = (requestId, signal) => request(settlePath(requestId, '/history'), { signal });
export const getExtraHoursHistoryStaff = (requestId, signal) => request(`/extra-hours-requests/${encodeURIComponent(requestId)}/history`, { signal });

// Reqs 98-102: Coordinator / Administrator extra-hours financial records, details, and refund/cancellation
export const getExtraHoursFinancialRecords = (filters = {}, signal) => request('/extra-hours-financial-records', { params: filters, signal });
export const exportExtraHoursFinancialRecords = (filters = {}) => {
  const query = new URLSearchParams(filters);
  return apiRequest(`/advising-students/extra-hours-financial-records/export?${query}`, { responseType: 'blob' });
};
export const getExtraHoursFinancialRecordById = (settlementId, signal) => request(`/extra-hours-financial-records/${encodeURIComponent(settlementId)}`, { signal });
export const reverseExtraHoursFinancialRecord = (settlementId, reason) => request(`/extra-hours-financial-records/${encodeURIComponent(settlementId)}/reverse`, { method: 'POST', body: { reason } });
export const requestExtraHoursReversal = (requestId, reason) => request(settlePath(requestId, '/reversal-request'), { method: 'POST', body: { reason } });
export const rejectExtraHoursReversalRequest = (settlementId, note) => request(`/extra-hours-financial-records/${encodeURIComponent(settlementId)}/reject-reversal`, { method: 'POST', body: { note } });

// FR-126 exports the authoritative history matching the visible search and filters.
export const exportScheduleHistoryCsv = ({ studentId, ...filters } = {}) => {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== '') query.set(key, value); });
  const path = studentId === undefined
    ? '/advising-schedule-history/export'
    : `/advising-schedule-history/students/${encodeURIComponent(studentId)}/export`;
  const suffix = query.size ? `?${query.toString()}` : '';
  return apiRequest(`${path}${suffix}`, { responseType: 'blob' });
};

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

// Course planning for the draft schedule (Reqs 59, 62, 63, 70-74, 79). academicTermId is always required.
const planRequest = (id, path, { termId, method = 'GET', body, signal } = {}) => {
  const base = `/advising-schedules/${encodeURIComponent(id)}${path}`;
  if (method === 'GET' || method === 'DELETE') return apiRequest(`${base}?academicTermId=${encodeURIComponent(termId)}`, { method, signal });
  return apiRequest(base, { method, body: { academicTermId: termId, ...body }, signal });
};
export const getAdvisingSummary = (id, termId, signal) => planRequest(id, '/summary', { termId, signal });
export const getDraft = (id, termId, signal) => planRequest(id, '/draft', { termId, signal });
export const createDraft = (id, termId) => planRequest(id, '/draft', { termId, method: 'POST' });
export const saveDraft = (id, termId) => planRequest(id, '/draft', { termId, method: 'PATCH' });
export const addMandatoryCourses = (id, termId, courseCodes) => planRequest(id, '/draft/mandatory', { termId, method: 'PUT', body: { courseCodes } });
export const getEligibleCourses = (id, termId, signal) => planRequest(id, '/eligible-courses', { termId, signal });
export const addDraftCourse = (id, termId, courseCode) => planRequest(id, '/draft/courses', { termId, method: 'POST', body: { courseCode } });
export const removeDraftCourse = (id, termId, courseCode) => planRequest(id, `/draft/courses/${encodeURIComponent(courseCode)}`, { termId, method: 'DELETE' });
export const getDraftValidation = (id, termId, signal) => planRequest(id, '/draft/validation', { termId, signal });
// FR60: plan a Bachelor Project and its optional additional courses on an advising draft.
export const getBachelorProject = (id, termId, signal) => planRequest(id, '/bachelor-project', { termId, signal });
export const saveBachelorProject = (id, termId, { season, additionalOfferingIds, graduatingWithinOneYear }) => planRequest(id, '/bachelor-project', { termId, method: 'PUT', body: { season, additionalOfferingIds, graduatingWithinOneYear } });
export const removeBachelorProject = (id, termId) => planRequest(id, '/bachelor-project', { termId, method: 'DELETE' });
export const checkBachelorProject = (id, termId, { season, additionalOfferingIds, graduatingWithinOneYear }) => planRequest(id, '/bachelor-project/check', { termId, method: 'POST', body: { season, additionalOfferingIds, graduatingWithinOneYear } });

// Review, processing and reopening of the advising schedule (FR80-82).
export const markScheduleReady = (id, termId) => request(`${schedulePath(id)}/ready-for-review`, { method: 'POST', body: { termId } });
export const processAdvisingSchedule = (id, termId) => request(`${schedulePath(id)}/process`, { method: 'POST', body: { termId } });
export const reopenAdvisingSchedule = (id, termId, reason) => request(`${schedulePath(id)}/reopen`, { method: 'POST', body: { termId, reason } });

// Mandatory-course removal requests (Advisor submits; Coordinator reviews and decides).
export const createMandatoryRemovalRequest = (payload) => request('/advising-requests', { method: 'POST', body: payload });
export const getMandatoryRemovalContext = (studentId, signal) => request(`/advising-requests/student/${encodeURIComponent(studentId)}/context`, { signal });
export const getAdvisingRequestsStaff = (filters = {}, signal) => request('/advising-requests', { params: filters, signal });
export const getAdvisingRequestByIdStaff = (requestId, signal) => request(`/advising-requests/${encodeURIComponent(requestId)}`, { signal });
export const decideAdvisingRequestStaff = (requestId, decisionData) => request(`/advising-requests/${encodeURIComponent(requestId)}/decision`, { method: 'POST', body: decisionData });
