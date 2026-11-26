import mongoose from 'mongoose';

export const submittedStatuses = ['Submitted', 'Accepted'];
const fields = ['status', 'advisorId', 'submittedFrom', 'submittedTo', 'q'];
const cairo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayKey = date => {
  const parts = Object.fromEntries(cairo.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
// Find the first instant of the local calendar day, including midnight DST changes.
export function cairoDayStart(value) {
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  let low = timestamp - 172800000, high = timestamp + 172800000;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (dayKey(new Date(middle)) < value) low = middle + 1;
    else high = middle;
  }
  return new Date(low);
}
const invalid = (code, message, hint) => ({ error: { code, message, hint }, status: 400 });
export function submittedPlanFilter(query, role, userId) {
  const filter = { status: { $in: submittedStatuses }, ...(role === 'ADVISOR' ? { createdBy: userId } : {}) };
  if (role !== 'COORDINATOR' && fields.some(field => query[field] !== undefined)) {
    return { status: 403, error: { code: 'COORDINATOR_FILTERS_ONLY', message: 'These filters are available to Coordinators only.', hint: 'Remove the filters to view your own submitted plans.' } };
  }
  if (query.q !== undefined && (typeof query.q !== 'string' || query.q.length > 120 || /[\u0000-\u001f\u007f]/.test(query.q))) {
    return invalid('INVALID_PLAN_SEARCH', 'Enter a valid search of up to 120 characters.', 'Search using a student ID, Advisor name, or GUC email.');
  }
  if (query.studentId !== undefined) {
    if (typeof query.studentId !== 'string' || !mongoose.isObjectIdOrHexString(query.studentId)) return invalid('INVALID_STUDENT_ID', 'Invalid student reference.', 'Open the student from the advising list.');
    filter.student = query.studentId;
  }
  if (query.status !== undefined && !submittedStatuses.includes(query.status)) return invalid('INVALID_PLAN_STATUS', 'Choose an available submitted-plan status.', 'Select Submitted or Accepted, or clear the status filter. Private drafts cannot be listed here.');
  if (query.status) filter.status = query.status;
  if (query.advisorId !== undefined) {
    if (typeof query.advisorId !== 'string' || !mongoose.isObjectIdOrHexString(query.advisorId)) return invalid('INVALID_ADVISOR_ID', 'Invalid Advisor reference.', 'Choose an Advisor from the filter list.');
    filter.createdBy = query.advisorId;
  }
  for (const field of ['submittedFrom', 'submittedTo']) {
    const value = query[field];
    if (value !== undefined && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value)) {
      return invalid('INVALID_SUBMISSION_DATE', 'Choose a valid submission date.', 'Use the date picker to select a calendar date.');
    }
  }
  if (query.submittedFrom && query.submittedTo && query.submittedFrom > query.submittedTo) return invalid('INVALID_DATE_RANGE', 'The start date must be on or before the end date.', 'Adjust the submission date range or clear the filters.');
  if (query.submittedFrom || query.submittedTo) {
    filter.submittedAt = {};
    if (query.submittedFrom) filter.submittedAt.$gte = cairoDayStart(query.submittedFrom);
    if (query.submittedTo) {
      const tomorrow = new Date(Date.parse(`${query.submittedTo}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
      filter.submittedAt.$lt = cairoDayStart(tomorrow);
    }
  }
  return { filter };
}
