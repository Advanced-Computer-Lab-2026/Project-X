import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COURSE_MAJORS,
  OFFERING_SEASONS,
  normalizeCourseCode,
  normalizeCourseCodes,
} from '../../shared/courseCode.js';

test('Academic Configuration uses the canonical course-code contract', () => {
  assert.deepEqual(
    ['CSEN301', 'csen 301', 'CSEN   301', 'DMET502', 'de101'].map(normalizeCourseCode),
    ['CSEN 301', 'CSEN 301', 'CSEN 301', 'DMET 502', 'DE 101'],
  );
  assert.deepEqual(normalizeCourseCodes(['CSEN301', 'CSEN 301', 'de101']), ['CSEN 301', 'DE 101']);
  assert.deepEqual(COURSE_MAJORS, ['CSEN/DMET', 'CSEN', 'DMET']);
  assert.deepEqual(OFFERING_SEASONS, ['fall', 'spring']);
});
