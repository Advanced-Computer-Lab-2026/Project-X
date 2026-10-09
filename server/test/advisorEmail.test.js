import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import nodemailer from 'nodemailer';
import { Notification } from '../src/models/Notification.js';
import { notifyAdvisorMembership } from '../src/services/advisorEmail.js';

const smtpKeys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_SECURE', 'EMAIL_FROM'];
const originalEnv = Object.fromEntries(smtpKeys.map((key) => [key, process.env[key]]));
const originalCreateTransport = nodemailer.createTransport;
const originalNotificationCreate = Notification.create;
const advisor = { _id: '64b000000000000000000031', fullName: 'Dr. Amina Saleh', email: 'amina.saleh@guc.edu.eg' };

beforeEach(() => {
  Object.assign(process.env, { SMTP_HOST: 'smtp.test.invalid', SMTP_PORT: '587', SMTP_USER: 'test-user', SMTP_PASSWORD: 'test-password', SMTP_SECURE: 'false' });
});
afterEach(() => {
  nodemailer.createTransport = originalCreateTransport;
  Notification.create = originalNotificationCreate;
  for (const key of smtpKeys) {
    if (originalEnv[key] === undefined) delete process.env[key]; else process.env[key] = originalEnv[key];
  }
});
function stubNotification() {
  const saved = [];
  Notification.create = async (fields) => {
    const notification = { ...fields, async save() { saved.push({ ...this }); } };
    return notification;
  };
  return saved;
}

test('FR-13 sends added and removed notices and stores delivery results', async () => {
  const notices = stubNotification(); const sent = [];
  nodemailer.createTransport = () => ({ sendMail: async (message) => { sent.push(message); } });
  const added = await notifyAdvisorMembership(advisor, 'ADVISOR_ADDED');
  const removed = await notifyAdvisorMembership(advisor, 'ADVISOR_REMOVED');
  assert.equal(added.sent, true); assert.equal(removed.sent, true);
  assert.deepEqual(sent.map((message) => message.to), [advisor.email, advisor.email]);
  assert.match(sent[0].subject, /added/i); assert.match(sent[0].text, /added to the Project-X advising system/i);
  assert.match(sent[1].text, /previous schedule activity remains/i);
  assert.deepEqual(notices.map((notice) => notice.status), ['SENT', 'SENT']);
});

test('FR-13 records SMTP delivery failures and returns a retry hint', async () => {
  const notices = stubNotification();
  nodemailer.createTransport = () => ({ sendMail: async () => { const error = new Error('connection failed'); error.code = 'ECONNECTION'; throw error; } });
  const result = await notifyAdvisorMembership(advisor, 'ADVISOR_ADDED');
  assert.equal(result.sent, false); assert.match(result.message, /could not be sent/i);
  assert.equal(notices[0].status, 'FAILED'); assert.equal(notices[0].errorCode, 'ECONNECTION');
});
