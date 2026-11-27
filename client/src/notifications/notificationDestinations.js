// Only local, role-authorized workspaces are returned. Stored notification text and
// legacy records are never interpreted as links or student identifiers.
const isId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

export function notificationDestination(item, role) {
  const id = isId(item?.relatedEntityId) ? item.relatedEntityId : null;
  const type = item?.type;
  if (role === 'NORMAL_STUDENT') {
    if (type === 'WHOLE_SCHEDULE_SWAP_OPENED') return { section: 'Scheduling', view: 'eligible', recordId: id };
    if (type === 'WHOLE_SCHEDULE_SWAP_COMPLETED') return { section: 'Scheduling', view: 'mine', recordId: id };
    return null;
  }
  if (role === 'ADVISING_STUDENT') {
    if (['ADVISING_SCHEDULE_READY_FOR_REVIEW', 'ADVISING_SCHEDULE_PROCESSED', 'ADVISING_SCHEDULE_REOPENED', 'ADVISING_SLOT_CHANGE_APPROVED', 'ADVISING_SLOT_CHANGE_REJECTED', 'EXTRA_HOURS_APPROVED', 'EXTRA_HOURS_REJECTED', 'EXTRA_HOURS_DEFERRED', 'EXTRA_HOURS_PAYMENT_CONFIRMED', 'EXTRA_HOURS_PAYMENT_REQUIRES_REVIEW'].includes(type))
      return { section: 'Scheduling', recordId: id };
    if (type === 'EXTRA_HOURS_REFUNDED') return { section: 'financial-history', recordId: id };
    if (type === 'GRADUATION_PLAN_ACCEPTED') return { section: 'accepted-plans', recordId: id };
    if (type === 'GRADUATION_PLAN_REJECTED') return { section: 'My advisor' }; // Private Advisor drafts are not student-facing.
    if (['EXIT_EXAM_APPROVED', 'EXIT_EXAM_REJECTED'].includes(type)) return { section: 'my-exit-exams', recordId: id };
    return null;
  }
  if (role === 'ADVISOR') {
    if (type === 'ADVISOR_ASSIGNED') return { section: 'Advising', tab: 'students' };
    if (type === 'ADVISOR_STUDENT_ASSIGNED' && id) return { section: 'Advising', tab: 'students', studentId: id };
    if (['ADVISING_SLOT_CHANGE_SUBMITTED', 'ADVISING_SLOT_CHANGE_WITHDRAWN'].includes(type)) return { section: 'Advising', tab: 'slots', studentId: id };
    if (type === 'ADVISING_DEADLINE_REMINDER') return { section: 'Advising', tab: 'students' };
    return null;
  }
  if (role === 'COORDINATOR') {
    if (type === 'GRADUATION_PLAN_SUBMITTED') return { section: 'Advising', tab: 'graduation-plans', recordId: id };
    if (type === 'EXIT_EXAM_REQUEST_SUBMITTED' && id) return { section: 'exit-exam-record', recordId: id };
    if (type === 'MANDATORY_COURSE_REMOVAL_SUBMITTED') return { section: 'Advising', tab: 'requests', recordId: id };
    if (type === 'EXTRA_HOURS_REQUEST_SUBMITTED') return { section: 'Advising', tab: 'extra-hours', recordId: id };
    if (type === 'FINANCIAL_REVERSAL_REQUEST_SUBMITTED') return { section: 'Advising', tab: 'financial-records', recordId: id };
    if (type === 'ADVISING_DEADLINE_REMINDER') return { section: 'Pending work' };
    if (['ADVISING_SLOT_CHANGE_SUBMITTED', 'ADVISING_SLOT_CHANGE_WITHDRAWN'].includes(type)) return { section: 'Advising', tab: 'slots', studentId: id };
    return null;
  }
  if (role === 'ADMINISTRATOR') {
    if (type === 'COURSE_OFFERING_REQUEST' && id) return { section: 'course-offering', recordId: id };
    if (type === 'ADVISING_DEADLINE_REMINDER') return { section: 'Pending work' };
  }
  return null;
}

// Shared by the bell and inbox. A failed read update keeps the notice in place
// so a failed click never looks like a successful navigation.
export async function activateNotificationTarget(item, role, { markRead, navigate, readMessage }) {
  const current = item.readAt ? item : await markRead(item);
  if (!current) return false;
  const destination = notificationDestination(current, role);
  if (!destination) { readMessage(current); return false; }
  await navigate(destination, current);
  return true;
}
