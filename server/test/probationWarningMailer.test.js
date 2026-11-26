import assert from 'node:assert/strict';
import test from 'node:test';
import { sendProbationWarningEmail } from '../services/probationWarningMailer.js';

const env = { SMTP_HOST: 'smtp.invalid', SMTP_PORT: '587', SMTP_FROM: 'advising@guc.edu.eg', SMTP_SECURE: 'false', SMTP_REQUIRE_TLS: 'true', SMTP_USER: '', SMTP_PASSWORD: '' };

test('FR-118 mailer sends the approved warning text to a valid student email via mocked transport', async () => {
  const messages = []; let closed = false;
  const result = await sendProbationWarningEmail({ to: 'student@student.guc.edu.eg', studentName: 'Student\nName' }, {
    env, createTransport() { return { async sendMail(message) { messages.push(message); return { accepted: [message.to], rejected: [] }; }, close() { closed = true; } }; },
  });
  assert.deepEqual(result, { accepted: true });
  assert.equal(messages[0].subject, 'Academic Probation Warning');
  assert.match(messages[0].text, /remained on academic probation for two consecutive semesters/);
  assert.match(messages[0].text, /may be exposed to termination/);
  assert.doesNotMatch(messages[0].text, /GPA/);
  assert.match(messages[0].text, /Dear Student Name/);
  assert.equal(closed, true);
});

test('FR-118 mailer rejects invalid recipients before creating a transport', async () => {
  let created = false;
  await assert.rejects(sendProbationWarningEmail({ to: 'student@example.com', studentName: 'Student' }, {
    env, createTransport() { created = true; return { sendMail() {} }; },
  }), (error) => error.code === 'INVALID_STUDENT_EMAIL' && error.outcome === 'NOT_ACCEPTED');
  assert.equal(created, false);
});

test('FR-118 mailer labels an unconfirmed SMTP acceptance as UNKNOWN', async () => {
  await assert.rejects(sendProbationWarningEmail({ to: 'student@student.guc.edu.eg', studentName: 'Student' }, {
    env, createTransport() { return { async sendMail() { return { accepted: [], rejected: [] }; }, close() {} }; },
  }), (error) => error.code === 'SMTP_ACCEPTANCE_UNCONFIRMED' && error.outcome === 'UNKNOWN');
});
