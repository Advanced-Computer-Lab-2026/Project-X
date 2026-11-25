import { notifyStudentWorkflowTransition } from './studentWorkflowNotifications.js';

export function notifyExtraHoursDecision({ request, decision, actorId, actorRole, session }) {
  if (!['Approved', 'Rejected'].includes(decision)) throw new Error('Unsupported extra-hours decision notification.');
  return notifyStudentWorkflowTransition({
    studentId: request.student, studentType: 'Advising', actorId, actorRole,
    eventAction: `EXTRA_HOURS_${decision.toUpperCase()}`,
    eventKey: `extra-hours-decision:${request._id}:${decision}`,
    notificationType: `EXTRA_HOURS_${decision.toUpperCase()}`,
    title: decision === 'Approved' ? 'Extra-hours request approved' : 'Extra-hours request rejected',
    message: decision === 'Approved'
      ? 'Your extra-hours request was approved. You can now choose how to settle it.'
      : 'Your extra-hours request was rejected. Review the request for the Coordinator’s response.',
    relatedEntityId: request._id,
    details: { requestId: request._id, decision },
    session,
  });
}

export function notifyExtraHoursSettlement({ settlement, session }) {
  if (settlement.method === 'NEXT_INSTALLMENT') {
    if (settlement.status !== 'OUTSTANDING') throw new Error('Only a confirmed extra-hours deferral can be notified.');
    return notifyStudentWorkflowTransition({
      studentId: settlement.student, studentType: 'Advising', actorId: settlement.student, actorRole: 'ADVISING_STUDENT',
      eventAction: 'EXTRA_HOURS_DEFERRED', eventKey: `extra-hours-settlement:${settlement._id}`,
      notificationType: 'EXTRA_HOURS_DEFERRED', title: 'Extra-hours charge deferred',
      message: `Your extra-hours charge was deferred to ${settlement.installmentLabel || 'the next tuition installment'}.`,
      relatedEntityId: settlement.request,
      details: { settlementId: settlement._id, installment: settlement.installmentLabel || null, deadline: settlement.installmentDeadline || null },
      session,
    });
  }

  if (settlement.method !== 'WALLET' && settlement.method !== 'GATEWAY') {
    throw new Error('Unsupported extra-hours settlement notification.');
  }
  if (settlement.status !== 'SUCCEEDED') throw new Error('Only a confirmed extra-hours payment can be notified.');
  const duplicate = settlement.anomaly === 'DUPLICATE_PAYMENT';
  const activationPending = settlement.anomaly === 'ACTIVATION_PENDING';
  const type = duplicate ? 'EXTRA_HOURS_PAYMENT_REQUIRES_REVIEW' : 'EXTRA_HOURS_PAYMENT_CONFIRMED';
  const message = duplicate
    ? 'A card payment was received but could not be applied to this request. Please contact Student Affairs for review.'
    : activationPending
      ? 'Your card payment was received. Extra-hours activation is pending review.'
      : settlement.method === 'WALLET'
        ? 'Your payment for the approved extra-hours request was confirmed and the extra hours were activated.'
        : 'Your card payment was confirmed and the extra hours were activated.';

  return notifyStudentWorkflowTransition({
    studentId: settlement.student, studentType: 'Advising', actorId: settlement.student, actorRole: 'ADVISING_STUDENT',
    eventAction: type, eventKey: `extra-hours-settlement:${settlement._id}`,
    notificationType: type,
    title: duplicate ? 'Extra-hours payment needs review' : 'Extra-hours payment confirmed',
    message, relatedEntityId: settlement.request,
    details: { settlementId: settlement._id, method: settlement.method, ...(settlement.anomaly ? { outcome: settlement.anomaly } : {}) },
    session,
  });
}
