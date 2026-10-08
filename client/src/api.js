const baseURL = (import.meta.env?.VITE_API_URL || 'http://localhost:4000/api').replace(/\/$/, '');

const dateValue = (value) => typeof value === 'string' ? value.slice(0, 10) : value;
const normalizeTerm = (term) => ({
  ...term,
  id: term.id || term._id,
  termStart: dateValue(term.termStart),
  termEnd: dateValue(term.termEnd),
  teachingStart: dateValue(term.teachingStart),
  teachingEnd: dateValue(term.teachingEnd),
  advisingDeadline: dateValue(term.advisingDeadline),
  swapDeadline: dateValue(term.swapDeadline),
});
const normalizeCourse = (course) => ({ ...course, id: course.id || course._id, prerequisites: course.prerequisites || [] });

async function request(path, { method = 'GET', body, signal } = {}) {
  const token = localStorage.getItem('token');
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`${baseURL}${path}`, {
      method,
      headers,
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Cannot reach the server. Check your connection and that the backend is running, then try again.');
  }

  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.error?.message || payload?.message || 'The request failed. Please try again.');
    error.status = response.status;
    error.rows = payload?.error?.rows;
    throw error;
  }
  return payload;
}

export const api = {
  get: async (path, options) => ({ data: await request(path, options) }),
  post: async (path, body, options) => ({ data: await request(path, { ...options, method: 'POST', body }) }),
};

export const getAcademicTerms = async () => (await request('/academic-terms')).map(normalizeTerm);
export const createAcademicTerm = async (term) => normalizeTerm(await request('/academic-terms', { method: 'POST', body: term }));
export const updateAcademicTerm = async (id, term) => normalizeTerm(await request(`/academic-terms/${id}`, { method: 'PATCH', body: term }));
export const getCourses = async () => (await request('/courses')).map(normalizeCourse);
export const createCourse = async (course) => normalizeCourse(await request('/courses', { method: 'POST', body: course }));
export const updateCourse = async (id, course) => normalizeCourse(await request(`/courses/${id}`, { method: 'PATCH', body: course }));
export const deleteCourse = (id) => request(`/courses/${id}`, { method: 'DELETE' });
export const importCourses = async (courses) => {
  const result = await request('/courses/import', { method: 'POST', body: { courses } });
  return { ...result, courses: result.courses.map(normalizeCourse) };
};
