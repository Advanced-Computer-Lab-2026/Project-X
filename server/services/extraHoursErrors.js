// A domain error that carries everything the API needs to answer: HTTP status, stable code, message and a hint
// that tells the student how to fix or retry. It never carries gateway internals or stack traces to the client.
export class SettlementError extends Error {
  constructor(status, code, message, hint) {
    super(message);
    this.name = 'SettlementError';
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

export const ACTIVATION_NOT_POSSIBLE = 'ACTIVATION_NOT_POSSIBLE';
export const ACTIVATION_ADVISOR_HINT = 'Ask your Advisor to reopen your schedule, then pay again.';
