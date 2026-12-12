// Only local, role-authorized workspaces are returned. Stored notification text and
// legacy records are never interpreted as links or student identifiers.
const isId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

export function notificationDestination(item, role) {
  const id = isId(item?.relatedEntityId) ? item.relatedEntityId : null;
  const type = item?.type;
  if (typeof type === 'string' && type.startsWith('LIBRARY_')) {
    if (role === 'NORMAL_STUDENT' || role === 'ADVISING_STUDENT') return { section: 'library' };
    if (role === 'ADMINISTRATOR') return { section: 'Library' };
    return null;
  }
  if (role === 'NORMAL_STUDENT') {
    if (['SWAP_CIRCLE_PROPOSED', 'SWAP_CIRCLE_COMPLETED', 'SWAP_CIRCLE_CLOSED'].includes(type))
      return { section: 'Scheduling', view: 'circles', recordId: id };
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

export function notificationActionLabel(item, role) {
  const destination = notificationDestination(item, role);
  if (!destination) return null;
  if (destination.view === 'circles') return 'View swap circle';
  if (typeof item?.type === 'string' && item.type.startsWith('LIBRARY_')) return 'View library';
  if (item?.type === 'COURSE_OFFERING_REQUEST') return 'Create this course offering';
  if (['WHOLE_SCHEDULE_SWAP_OPENED', 'WHOLE_SCHEDULE_SWAP_COMPLETED'].includes(item?.type)) return 'View swap requests';
  if (['ADVISOR_STUDENT_ASSIGNED', 'ADVISING_SLOT_CHANGE_SUBMITTED', 'ADVISING_SLOT_CHANGE_WITHDRAWN'].includes(item?.type) && destination.studentId) return 'View student';
  if (destination.section === 'financial-history') return 'View financial record';
  if (destination.section === 'accepted-plans' || destination.tab === 'graduation-plans') return 'View graduation plan';
  if (destination.section === 'Scheduling') return 'View schedule';
  if (destination.section === 'Advising' && destination.tab === 'students') return destination.studentId ? 'View student' : 'View students';
  if (destination.section === 'Pending work') return 'View pending work';
  if (destination.section === 'course-offering') return 'Create this course offering';
  return 'View request';
}

// Opening a notice marks it read but never navigates away from its message.
export async function openNotificationMessage(item, { markRead, select }) {
  const current = item?.readAt ? item : await markRead(item);
  // Reading the body must remain possible if the read-status update fails.
  // The caller surfaces that update failure and the reader keeps the unread item.
  select(current || item);
  if (!current) return false;
  return true;
}

// Navigation is reserved for the explicit contextual action in the reader.
export async function activateNotificationTarget(item, role, { markRead, navigate, readMessage }) {
  const current = item.readAt ? item : await markRead(item);
  if (!current) return false;
  const destination = notificationDestination(current, role);
  if (!destination) return false;
  await navigate(destination, current);
  return true;
}
