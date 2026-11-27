import { isStudentEmail } from '../config/identityEmail.js';

export const PROBATION_GPA_THRESHOLD = 3.7;
export const QUALIFYING_SEMESTERS = Object.freeze(['Winter', 'Spring']);

export function validateAcademicPeriod(academicYear, semester) {
  if (typeof academicYear !== 'string' || !/^\d{4}-\d{4}$/.test(academicYear)) return false;
  const [start, end] = academicYear.split('-').map(Number);
  return end === start + 1 && QUALIFYING_SEMESTERS.includes(semester);
}

export function academicPeriodIdentity(academicYear, semester) {
  if (!validateAcademicPeriod(academicYear, semester)) return null;
  const [start] = academicYear.split('-').map(Number);
  return {
    academicPeriodKey: `${academicYear}:${semester}`,
    periodSequence: start * 2 + (semester === 'Spring' ? 1 : 0),
  };
}

export function standingFromOfficialGpa(gpa) {
  if (typeof gpa !== 'number' || !Number.isFinite(gpa) || gpa < 0) return null;
  return gpa >= PROBATION_GPA_THRESHOLD ? 'Probation' : 'Good Academic Standing';
}

export function assessProbationWarningEligibility(student, records) {
  if (!student || student.type !== 'Advising') return { eligible: false, reason: 'NOT_ADVISING_STUDENT' };
  if (student.active !== true) return { eligible: false, reason: 'ACADEMICALLY_INACTIVE' };
  const email = typeof student.email === 'string' ? student.email.trim().toLowerCase() : '';
  if (!isStudentEmail(email)) return { eligible: false, reason: 'INVALID_STUDENT_EMAIL' };

  const ordered = [...(records || [])]
    .filter((record) => Number.isInteger(record.periodSequence)
      && ['Probation', 'Good Academic Standing'].includes(record.standing))
    .sort((a, b) => a.periodSequence - b.periodSequence || String(a._id).localeCompare(String(b._id)));
  if (!ordered.length || ordered.at(-1).standing !== 'Probation') return { eligible: false, reason: 'NO_CURRENT_PROBATION_EPISODE' };

  const lastGood = ordered.reduce((latest, record) => record.standing === 'Good Academic Standing'
    ? Math.max(latest, record.periodSequence) : latest, -Infinity);
  const episodeRecords = ordered.filter((record) => record.periodSequence > lastGood && record.standing === 'Probation');
  const pairIndex = episodeRecords.findIndex((record, index) => index < episodeRecords.length - 1
    && episodeRecords[index + 1].periodSequence === record.periodSequence + 1);
  if (pairIndex < 0) return { eligible: false, reason: 'NO_CONSECUTIVE_PROBATION_PAIR' };

  const startRecord = episodeRecords[0];
  const first = episodeRecords[pairIndex];
  const second = episodeRecords[pairIndex + 1];
  const periodIds = episodeRecords.map((record) => String(record._id));
  return {
    eligible: true,
    email,
    episodeStartSequence: startRecord.periodSequence,
    episodeKey: startRecord.academicPeriodKey,
    qualifyingPeriodIds: periodIds,
    firstPeriodId: String(first._id),
    triggerPeriodId: String(second._id),
    triggerAcademicYear: second.academicYear,
    triggerSemester: second.semester,
  };
}

export function warningBelongsToEpisode(warning, episode) {
  if (!warning || !episode?.eligible || Number(warning.episodeStartSequence) < episode.episodeStartSequence) return false;
  const known = new Set((warning.qualifyingPeriodIds || []).map(String));
  return (episode.qualifyingPeriodIds || []).some((id) => known.has(String(id)))
    || Number(warning.episodeStartSequence) === episode.episodeStartSequence;
}
