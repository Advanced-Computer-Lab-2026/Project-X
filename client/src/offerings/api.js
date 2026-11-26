// API service for Course Offering Management (FR-25, FR-26, FR-27)
const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'ApiError';
    this.hint = hint;
  }
}

const request = async (urlStr, { params = {}, signal, method = 'GET', body } = {}) => {
  const url = new URL(urlStr);
  Object.entries(params).forEach(([key, value]) => {
    if (value && value !== 'All') url.searchParams.set(key, value);
  });

  let response;
  try {
    const token = localStorage.getItem('token');
    const options = { method, signal, headers: token ? { Authorization: `Bearer ${token}` } : {} };
    if (body) {
      options.headers = { ...(options.headers || {}), 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    response = await fetch(url, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError('Could not reach the server.', 'Check that the Express backend is running on port 4000.');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(
      data?.message || `Server responded with status ${response.status}`,
      data?.hint || 'Check request fields and database connection.'
    );
  }
  return data;
};

// FR-26: Fetch & Filter Course Offerings
export const getCourseOfferings = (filters = {}, signal) =>
  request(`${API_URL}/api/offerings`, { params: filters, signal });

// Retrieve single offering
export const getOfferingById = (id, signal) =>
  request(`${API_URL}/api/offerings/${encodeURIComponent(id)}`, { signal });

// FR-22 / FR-23: Create new offering
export const createCourseOffering = (payload, signal) =>
  request(`${API_URL}/api/offerings`, { method: 'POST', body: payload, signal });
export const prepareGermanOfferings = (payload) => request(`${API_URL}/api/offerings/german/prepare`, { method: 'POST', body: payload });

// FR-25: Define or update schedule slots and capacities
export const updateOfferingSlots = (id, { scheduleSlots, capacity }, signal) =>
  request(`${API_URL}/api/offerings/${encodeURIComponent(id)}/slots`, {
    method: 'PUT',
    body: { scheduleSlots, capacity },
    signal,
  });

// FR-27: Update status (Open / Closed / Cancelled) & details
export const updateOfferingStatus = (id, payload, signal) =>
  request(`${API_URL}/api/offerings/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: payload,
    signal,
  });

// FR-27: Term-wide Publish & Unpublish Course Offerings
export const publishTermOfferings = (termId, signal) =>
  request(`${API_URL}/api/offerings/term/${encodeURIComponent(termId)}/publish`, {
    method: 'POST',
    signal,
  });

export const unpublishTermOfferings = (termId, signal) =>
  request(`${API_URL}/api/offerings/term/${encodeURIComponent(termId)}/unpublish`, {
    method: 'POST',
    signal,
  });

// FR-24: Duplicate offerings from a previous Winter/Spring/Summer term into a target term
// sourceOfferingIds: the offerings of the source term to copy (omit to copy all of them).
export const duplicateTermOfferings = ({ sourceYear, sourceSeason, targetTermId, sourceOfferingIds }, signal) =>
  request(`${API_URL}/api/offerings/duplicate`, {
    method: 'POST',
    body: { sourceYear, sourceSeason, targetTermId, ...(sourceOfferingIds ? { sourceOfferingIds } : {}) },
    signal,
  });

// FR-24: offerings of the source term for the selection checklist (targetTermId is optional).
export const getDuplicationSource = ({ sourceYear, sourceSeason, targetTermId }, signal) =>
  request(`${API_URL}/api/offerings/duplicate/source`, {
    params: { sourceYear, sourceSeason, targetTermId },
    signal,
  });

// Delete offering
export const deleteOffering = (id, signal) =>
  request(`${API_URL}/api/offerings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal,
  });

// Meta references (Courses, Academic Terms, Staff)
export const getAcademicMeta = async (signal) => {
  const [courses, terms, staff] = await Promise.all([
    request(`${API_URL}/api/academic-meta/courses`, { signal }),
    request(`${API_URL}/api/academic-meta/terms`, { signal }),
    request(`${API_URL}/api/academic-meta/staff`, { signal }),
  ]);
  return {
    courses: courses?.data || [],
    terms: terms?.data || [],
    staff: staff?.data || [],
  };
};
