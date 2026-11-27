import { latestAttemptsByCode, normalizeCode, passedCodeSet } from './advisingAllowance.js';

// A scheduling exception never changes an attempt's grade or completes a degree requirement.
export function mandatoryCourseRecords(records) {
  const passed = passedCodeSet(records);
  return [...latestAttemptsByCode(records).entries()]
    .filter(([code, record]) => !passed.has(code) && !record.removalApproved && ['failed', 'unattended'].includes(record.status))
    .map(([, record]) => record);
}

export function removalEvidence(records, courseCode) {
  const passed = passedCodeSet(records);
  const completed = new Map();
  for (const record of records) if (record.status === 'passed') {
    const code = normalizeCode(record.courseCode);
    completed.set(code, Math.max(completed.get(code) || 0, Number(record.creditHours) || 0));
  }
  const latest = latestAttemptsByCode(records);
  const attempt = latest.get(normalizeCode(courseCode));
  return {
    completedHours: [...completed.values()].reduce((sum, hours) => sum + hours, 0),
    failedCourseCount: [...latest.entries()].filter(([code, record]) => record.status === 'failed' && !passed.has(code)).length,
    latestAttempt: attempt ? { status: attempt.status, term: attempt.term, academicYear: attempt.academicYear, grade: attempt.grade || null } : null,
    makeupAttempts: records.filter(record => normalizeCode(record.courseCode) === normalizeCode(courseCode)
      && ['First-Makeup', 'Second-Makeup'].includes(record.term))
      .map(record => ({ term: record.term, academicYear: record.academicYear, status: record.status, grade: record.grade || null })),
  };
}

export function removalReasonIssue(category, evidence) {
  if (category === 'Deferral (Completed > 157 Credit Hours)' && evidence.completedHours <= 157) {
    return { code: 'DEFERRAL_HOURS_INELIGIBLE', message: `This deferral requires more than 157 completed hours; the student has ${evidence.completedHours}.`, hint: 'Choose a reason supported by the student’s record.' };
  }
  if (category === 'Incorrect Mandatory Designation (Second Makeup Eligibility)' && ![1, 2].includes(evidence.failedCourseCount)) {
    return { code: 'SECOND_MAKEUP_INELIGIBLE', message: `Second makeup eligibility requires 1 or 2 failed courses; the student has ${evidence.failedCourseCount}.`, hint: 'Approved scheduling removals do not erase failed results. Choose another valid reason.' };
  }
  return null;
}
