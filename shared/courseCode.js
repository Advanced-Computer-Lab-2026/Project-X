export const COURSE_MAJORS = Object.freeze(['CSEN/DMET', 'CSEN', 'DMET']);
export const COURSE_TYPES = Object.freeze(['core', 'elective', 'huma']);
export const OFFERING_SEASONS = Object.freeze(['fall', 'spring']);

const COURSE_CODE_PATTERN = /^([A-Z]+)\s*(\d+)$/;

// Catalogue codes are always stored as an uppercase alphabetic prefix followed
// by exactly one space and a numeric course number (for example, CSEN 301).
// Values outside that contract remain invalid; placeholders are never invented.
export function normalizeCourseCode(value) {
  if (typeof value !== 'string') return value;
  const compactWhitespace = value.trim().toUpperCase().replace(/\s+/g, ' ');
  const match = COURSE_CODE_PATTERN.exec(compactWhitespace);
  return match ? `${match[1]} ${match[2]}` : compactWhitespace;
}

export function normalizeCourseCodes(codes) {
  return Array.isArray(codes)
    ? [...new Set(codes.map((code) => normalizeCourseCode(String(code))).filter(Boolean))]
    : codes;
}

export function isCanonicalCourseCode(value) {
  return typeof value === 'string' && COURSE_CODE_PATTERN.test(value) && normalizeCourseCode(value) === value;
}

// Existing catalogues may contain a legacy compact representation such as
// CSEN301. This matches only its equivalent canonical spelling, not arbitrary
// placeholder text or partial codes.
export function courseCodeLookupPattern(value) {
  const canonical = normalizeCourseCode(value);
  const match = typeof canonical === 'string' && COURSE_CODE_PATTERN.exec(canonical);
  return match ? new RegExp(`^${match[1]}\\s*${match[2]}$`, 'i') : null;
}
