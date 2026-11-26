export const GERMAN_COURSE_FILTER = { $or: [{ code: /^DE\s*\d+$/i }, { name: /^German(?:\s|$)/i }] };
export const isGermanCourse = course => /^DE\d+$/i.test(String(course.code || '').replace(/\s/g, '')) || /^German(?:\s|$)/i.test(course.name || '');
