import assert from 'node:assert/strict';
import { test, before, afterEach } from 'node:test';
import { randomBytes, createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { logout } from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { User } from '../models/User.js';

const id = '64b000000000000000000001';
const originalExists = RevokedToken.exists;
const originalUpdate = RevokedToken.updateOne;
const originalFind = User.findById;
before(() => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
});
afterEach(() => {
  RevokedToken.exists = originalExists;
  RevokedToken.updateOne = originalUpdate;
  User.findById = originalFind;
});
function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }, end() { this.ended = true; return this; } };
}

test('logout prevents replay for new and legacy tokens and leaves other tokens usable', async () => {
  const revoked = new Map();
  RevokedToken.exists = async ({ tokenId }) => revoked.has(tokenId) ? { _id: tokenId } : null;
  RevokedToken.updateOne = async (filter, update, options) => {
    assert.equal(options.upsert, true);
    revoked.set(filter.tokenId, update.$setOnInsert.expiresAt);
  };
  User.findById = () => ({ select: async () => ({ _id: id, fullName: 'Advisor',
    email: 'advisor@guc.edu.eg', role: 'ADVISOR', accountStatus: 'ACTIVE' }) });
  for (const jti of ['current-session', undefined]) {
    const token = jwt.sign({ id, role: 'ADVISOR' }, process.env.JWT_SECRET,
      { expiresIn: '1h', ...(jti ? { jwtid: jti } : {}) });
    const req = { headers: { authorization: `Bearer ${token}` } };
    let nextCalls = 0;
    await requireAuth(req, response(), (error) => { assert.ifError(error); nextCalls++; });
    assert.equal(nextCalls, 1);
    assert.equal(req.auth.tokenId, jti ? `jti:${jti}` : `sha256:${createHash('sha256').update(token).digest('hex')}`);
    const res = response();
    await logout(req, res, (error) => { throw error; });
    assert.equal(res.statusCode, 204);
    assert.equal(res.ended, true);
    assert.equal(revoked.get(req.auth.tokenId).getTime(), jwt.decode(token).exp * 1000);
    const replay = response();
    await requireAuth({ headers: req.headers }, replay, () => assert.fail('Revoked token accepted'));
    assert.equal(replay.statusCode, 401);
  }
  const other = jwt.sign({ id, role: 'ADVISOR' }, process.env.JWT_SECRET,
    { expiresIn: '1h', jwtid: 'other-session' });
  let allowed = false;
  await requireAuth({ headers: { authorization: `Bearer ${other}` } }, response(),
    (error) => { assert.ifError(error); allowed = true; });
  assert.equal(allowed, true);
});

test('revocation lookup failures deny access and reach error handling', async () => {
  const failure = new Error('Database unavailable');
  RevokedToken.exists = async () => { throw failure; };
  User.findById = () => assert.fail('Must not load account after revocation lookup fails');
  const token = jwt.sign({ id, role: 'ADVISOR' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  await requireAuth({ headers: { authorization: `Bearer ${token}` } }, response(),
    (error) => assert.equal(error, failure));
});

test('failed logout does not report success; concurrent duplicate revocations succeed', async () => {
  const req = { auth: { tokenId: 'jti:test', expiresAt: new Date(Date.now() + 60000) } };
  const failure = new Error('Write failed');
  RevokedToken.updateOne = async () => { throw failure; };
  const res = response();
  await logout(req, res, (error) => assert.equal(error, failure));
  assert.equal(res.ended, undefined);
  RevokedToken.updateOne = async () => { throw Object.assign(new Error('Duplicate'), { code: 11000 }); };
  await logout(req, res, (error) => { throw error; });
  assert.equal(res.statusCode, 204);
});

test('revocation model defines expiry cleanup and a unique token identifier', () => {
  assert.equal(RevokedToken.schema.path('tokenId').options.unique, true);
  assert.ok(RevokedToken.schema.indexes().some(([fields, options]) =>
    fields.expiresAt === 1 && options.expireAfterSeconds === 0));
});
