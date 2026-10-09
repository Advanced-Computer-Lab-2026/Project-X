import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { resetMailer } from '../services/resetMailer.js';
import { getPasswordResetConfig } from '../config/passwordReset.js';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { buildPasswordResetEmail } from '../services/passwordResetEmail.js';

// Disposable local SMTP sink: captures mail in memory; no external recipients,
// credentials, shared database writes or logged OTPs.
async function withSmtp(rejectRecipient, run) {
  const sockets = new Set();
  let message = '';
  const server = createServer((socket) => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.write('220 localhost SMTP test sink\r\n');
    let buffer = ''; let data = false;
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      while (buffer.includes('\r\n')) {
        const index = buffer.indexOf('\r\n'); const line = buffer.slice(0, index); buffer = buffer.slice(index + 2);
        if (data) {
          if (line === '.') { data = false; socket.write('250 Message accepted\r\n'); }
          else message += `${line}\r\n`;
        } else if (/^DATA$/i.test(line)) { data = true; socket.write('354 End with a dot\r\n'); }
        else if (/^QUIT$/i.test(line)) socket.end('221 Bye\r\n');
        else if (/^RCPT TO:/i.test(line) && rejectRecipient) socket.write('550 Recipient rejected\r\n');
        else socket.write('250 OK\r\n');
      }
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const config = { from: 'no-reply@test.invalid', smtp: { host: '127.0.0.1', port: server.address().port,
    secure: false, requireTLS: false, connectionTimeout: 2000, socketTimeout: 2000, logger: false, debug: false } };
  try { await run(config, () => message); }
  finally { for (const socket of sockets) socket.destroy(); await new Promise((resolve) => server.close(resolve)); }
}

test('SMTP sink receives a one-time code and expiry instruction through Nodemailer', async () => {
  await withSmtp(false, async (config, read) => {
    await resetMailer.send({ email: 'owner@student.guc.edu.eg', otp: '123456', config });
    assert.match(read(), /123456/); assert.match(read(), /10 minutes/);
    assert.match(read(), /Subject: Project-X password reset code/);
    assert.match(read(), /To: owner@student.guc.edu.eg/);
    assert.match(read(), /multipart\/alternative/);
    assert.match(read(), /text\/plain/);
    assert.match(read(), /text\/html/);
  });
});

test('reset email has matching HTML/text instructions and rejects invalid code content', () => {
  const message = buildPasswordResetEmail('012345');
  for (const body of [message.text, message.html]) {
    assert.match(body, /012345/);
    assert.match(body, /10 minutes/);
    assert.match(body, /newest code/);
    assert.match(body, /password will stay unchanged/);
    assert.match(body, /Keep this code private/);
  }
  assert.ok(!message.html.includes('https://'), 'No external tracking assets or unconfigured links');
  for (const invalid of ['<script>', '12345', 123456, '123456\n']) {
    assert.throws(() => buildPasswordResetEmail(invalid));
  }
});

test('SMTP recipient rejection is a delivery failure', async () => {
  await withSmtp(true, async (config) => {
    await assert.rejects(resetMailer.send({ email: 'owner@guc.edu.eg', otp: '123456', config }));
  });
});

test('SMTP configuration validates secrets, port, TLS flags and paired credentials', () => {
  const env = { OTP_SECRET: 'x'.repeat(32), SMTP_HOST: 'smtp.test.invalid', SMTP_PORT: '587',
    SMTP_SECURE: 'false', SMTP_REQUIRE_TLS: 'true', SMTP_FROM: 'no-reply@test.invalid' };
  const config = getPasswordResetConfig(env);
  assert.equal(config.smtp.requireTLS, true); assert.equal(config.smtp.secure, false);
  for (const change of [{ OTP_SECRET: '' }, { SMTP_PORT: 'bad' }, { SMTP_SECURE: 'yes' },
    { SMTP_HOST: '' }, { SMTP_FROM: '' }, { SMTP_USER: 'user' }]) {
    assert.throws(() => getPasswordResetConfig({ ...env, ...change }), { name: 'PasswordResetConfigurationError' });
  }
});

test('account schemas hide reset challenges and credential version in public JSON', () => {
  for (const Model of [User, Student]) {
    const doc = new Model({ passwordHash: 'private', authVersion: 2, passwordReset: {
      challengeId: 'test', digest: 'secret-digest', requestedAt: new Date(), expiresAt: new Date(),
    } });
    const output = doc.toJSON();
    assert.equal(output.passwordHash, undefined); assert.equal(output.passwordReset, undefined);
    assert.equal(output.authVersion, undefined);
    assert.equal(Model.schema.path('passwordReset').options.select, false);
  }
});
