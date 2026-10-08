const API_BASE = 'http://localhost:4000/api';

const dateValue = (value) => typeof value === 'string' ? value.slice(0,10) : value;
const normalizeTerm = (term) => ({...term,id:term.id || term._id,termStart:dateValue(term.termStart),termEnd:dateValue(term.termEnd),teachingStart:dateValue(term.teachingStart),teachingEnd:dateValue(term.teachingEnd),advisingDeadline:dateValue(term.advisingDeadline),swapDeadline:dateValue(term.swapDeadline)});
const normalizeCourse = (course) => ({...course,id:course.id || course._id,prerequisites:course.prerequisites || []});

const request = async (path, options = {}) => {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {headers:{'Content-Type':'application/json',...(options.headers || {})},...options});
  } catch { throw new Error('Cannot reach the Academic Services server. Check that it is running on port 4000.'); }
  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) { const error = new Error(payload?.error?.message || 'The server could not complete this request.'); error.rows = payload?.error?.rows; throw error; }
  return payload;
};

export const getAcademicTerms = async () => (await request('/academic-terms')).map(normalizeTerm);
export const createAcademicTerm = async (term) => normalizeTerm(await request('/academic-terms',{method:'POST',body:JSON.stringify(term)}));
export const updateAcademicTerm = async (id,term) => normalizeTerm(await request(`/academic-terms/${id}`,{method:'PATCH',body:JSON.stringify(term)}));
export const getCourses = async () => (await request('/courses')).map(normalizeCourse);
export const createCourse = async (course) => normalizeCourse(await request('/courses',{method:'POST',body:JSON.stringify(course)}));
export const updateCourse = async (id,course) => normalizeCourse(await request(`/courses/${id}`,{method:'PATCH',body:JSON.stringify(course)}));
export const deleteCourse = (id) => request(`/courses/${id}`,{method:'DELETE'});
export const importCourses = async (courses) => {
  const result = await request('/courses/import',{method:'POST',body:JSON.stringify({courses})});
  return {...result,courses:result.courses.map(normalizeCourse)};
};
