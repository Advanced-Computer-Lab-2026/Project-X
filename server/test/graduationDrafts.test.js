import assert from 'node:assert/strict';
import { test, before, afterEach } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import routes from '../routes/graduationPlanRoutes.js';
import GraduationPlan from '../models/GraduationPlan.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import { RevokedToken } from '../models/RevokedToken.js';

const owner = '64b000000000000000000001', other = '64b000000000000000000002', student = '64b000000000000000000003', draftId = '64b000000000000000000004';
const restores = [];
function stub(model, method, replacement) { const original = model[method]; restores.push(() => { model[method] = original; }); model[method] = replacement; }
before(() => { process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h'; });
afterEach(() => { while (restores.length) restores.pop()(); });
function auth(role = 'ADVISOR', id = owner, advisingStatus = 'ACTIVE') {
  stub(RevokedToken, 'exists', async () => null);
  const account = { _id: id, email: role.includes('STUDENT') ? 'student@student.guc.edu.eg' : 'advisor@guc.edu.eg', role, accountStatus: 'ACTIVE', advisingStatus };
  stub(role.includes('STUDENT') ? Student : User, 'findById', () => ({ select: async () => account }));
  return { Authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' })}`, 'Content-Type': 'application/json' };
}
async function serve(run) {
  const app = express(); app.use(express.json()); app.use('/plans', routes);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  try { await run(`http://127.0.0.1:${server.address().port}/plans/${student}/drafts`); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
test('unauthenticated requests cannot list drafts', async () => {
  await serve(async url => assert.equal((await fetch(url)).status, 401));
});
for (const role of ['COORDINATOR', 'ADMINISTRATOR', 'ADVISING_STUDENT', 'NORMAL_STUDENT']) test(`${role} cannot access private draft routes`, async () => {
  const headers = auth(role);
  await serve(async url => { for (const method of ['GET', 'POST']) assert.equal((await fetch(url, { method, headers })).status, 403); });
});
test('removed advisor cannot access drafts', async () => {
  const headers = auth('ADVISOR', owner, 'REMOVED');
  await serve(async url => assert.equal((await fetch(url, { headers })).status, 403));
});
test('unfinished draft saves with server-controlled ownership and can be reopened', async () => {
  const headers = auth(); let saved;
  stub(Student, 'exists', async () => true);
  stub(Course, 'find', () => ({ select: () => ({ lean: async () => [{ code: 'CSEN 102' }] }) }));
  stub(GraduationPlan, 'create', async value => { saved = { ...value, _id: draftId }; return saved; });
  stub(GraduationPlan, 'findOne', filter => ({ lean: async () => { assert.equal(filter.createdBy, owner); assert.equal(filter.student, student); assert.equal(filter.status, 'Draft'); return saved; } }));
  await serve(async url => {
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ academicYear: '2026-2027', assignments: [{ courseCode: 'CSEN 102', term: null }], createdBy: other, status: 'Submitted' }) });
    assert.equal(response.status, 201); assert.equal(saved.createdBy, owner); assert.equal(saved.status, 'Draft');
    const reopened = await fetch(`${url}/${draftId}`, { headers }); assert.equal(reopened.status, 200);
    assert.deepEqual((await reopened.json()).data.draft.assignments, [{ courseCode: 'CSEN 102', term: null }]);
  });
});
test('lists only current advisor drafts and hides another advisor draft on direct lookup', async () => {
  const headers = auth('ADVISOR', other);
  stub(Student, 'exists', async () => true);
  stub(GraduationPlan, 'find', filter => { assert.deepEqual(filter, { student, createdBy: other, status: 'Draft' }); return { sort: () => ({ select: () => ({ lean: async () => [] }) }) }; });
  stub(GraduationPlan, 'findOne', filter => { assert.equal(filter.createdBy, other); return { lean: async () => null }; });
  await serve(async url => {
    assert.deepEqual((await (await fetch(url, { headers })).json()).data.drafts, []);
    assert.equal((await fetch(`${url}/${draftId}`, { headers })).status, 404);
  });
});
test('invalid year, term, duplicate course and unknown course are rejected without saving', async () => {
  const headers = auth(); stub(Student, 'exists', async () => true);
  stub(Course, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  stub(GraduationPlan, 'create', () => assert.fail('invalid data must not be persisted'));
  await serve(async url => {
    for (const body of [
      { academicYear: '2026-2028', assignments: [] },
      { academicYear: '2026-2027', assignments: [{ courseCode: 'X', term: 'Autumn' }] },
      { academicYear: '2026-2027', assignments: [{ courseCode: 'X', term: null }, { courseCode: 'X', term: null }] },
      { academicYear: '2026-2027', assignments: [{ courseCode: 'X', term: null }] },
    ]) assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })).status, 400);
  });
});
test('storage failure returns actionable feedback without exposing exception', async () => {
  const headers = auth(); stub(Student, 'exists', async () => { throw new Error('secret connection string'); });
  await serve(async url => {
    const response = await fetch(url, { headers }); assert.equal(response.status, 500);
    const body = await response.json(); assert.equal(body.error.code, 'DRAFT_STORAGE_ERROR');
    assert.ok(body.error.hint); assert.ok(!JSON.stringify(body).includes('secret'));
  });
});

test('owner updates a draft in place without changing ownership or status', async () => {
  const headers = auth(); stub(Student, 'exists', async () => true);
  stub(GraduationPlan, 'exists', async filter => { assert.equal(filter.createdBy, owner); assert.equal(filter.status, 'Draft'); return true; });
  stub(Course, 'find', () => ({ select: () => ({ lean: async () => [{ code: 'CSEN 102' }] }) }));
  stub(GraduationPlan, 'create', () => assert.fail('editing must not create a second draft'));
  stub(GraduationPlan, 'findOneAndUpdate', async (filter, update, options) => {
    assert.deepEqual(filter, { student, createdBy: owner, status: 'Draft', _id: draftId });
    assert.deepEqual(update.$set, { academicYear: '2027-2028', assignments: [{ courseCode: 'CSEN 102', term: 'Spring' }] });
    assert.equal(options.runValidators, true);
    return { _id: draftId, ...update.$set };
  });
  await serve(async url => {
    const response = await fetch(`${url}/${draftId}`, { method: 'PATCH', headers, body: JSON.stringify({ academicYear: '2027-2028', assignments: [{ courseCode: 'CSEN 102', term: 'Spring' }], createdBy: other, status: 'Submitted' }) });
    assert.equal(response.status, 200); assert.equal((await response.json()).data.draft._id, draftId);
  });
});
for (const state of ['other owner', 'submitted', 'submitted during validation']) test(`editing rejects ${state}`, async () => {
  const headers = auth(); stub(Student, 'exists', async () => true);
  stub(GraduationPlan, 'exists', async filter => { assert.equal(filter.createdBy, owner); assert.equal(filter.status, 'Draft'); return state === 'submitted during validation'; });
  stub(Course, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  stub(GraduationPlan, 'findOneAndUpdate', async filter => { assert.equal(filter.status, 'Draft'); return null; });
  await serve(async url => assert.equal((await fetch(`${url}/${draftId}`, { method: 'PATCH', headers, body: JSON.stringify({ academicYear: '2026-2027', assignments: [] }) })).status, 404));
});
test('editing rejects invalid course placements without writing', async () => {
  const headers = auth(); stub(Student, 'exists', async () => true); stub(GraduationPlan, 'exists', async () => true);
  stub(GraduationPlan, 'findOneAndUpdate', () => assert.fail('invalid edits must not be written'));
  await serve(async url => assert.equal((await fetch(`${url}/${draftId}`, { method: 'PATCH', headers, body: JSON.stringify({ academicYear: '2026-2027', assignments: [{ courseCode: 'CSEN 102', term: 'Invalid' }] }) })).status, 400));
});

test('deleting matches the owner, student and draft status atomically', async () => {
  const headers = auth(); stub(Student, 'exists', async () => true);
  stub(GraduationPlan, 'findOneAndDelete', async filter => {
    assert.deepEqual(filter, { student, createdBy: owner, status: 'Draft', _id: draftId });
    return { _id: draftId };
  });
  await serve(async url => {
    const response = await fetch(`${url}/${draftId}`, { method: 'DELETE', headers });
    assert.equal(response.status, 204); assert.equal(await response.text(), '');
  });
});
test('delete refuses another owner, submitted and missing drafts, and malformed IDs', async () => {
  const headers = auth(); stub(Student, 'exists', async () => true);
  const records = [{ _id: draftId, createdBy: other, status: 'Draft' }, { _id: draftId, createdBy: owner, status: 'Submitted' }];
  stub(GraduationPlan, 'findOneAndDelete', async filter => records.find(record => record._id === filter._id && record.createdBy === filter.createdBy && record.status === filter.status) || null);
  await serve(async url => {
    assert.equal((await fetch(`${url}/${draftId}`, { method: 'DELETE', headers })).status, 404);
    assert.equal((await fetch(`${url}/${other}`, { method: 'DELETE', headers })).status, 404);
    assert.equal((await fetch(`${url}/bad-id`, { method: 'DELETE', headers })).status, 400);
    assert.equal(records.length, 2);
  });
});
test('failed deletion returns safe retry feedback', async () => {
  const headers = auth(); stub(Student, 'exists', async () => true);
  stub(GraduationPlan, 'findOneAndDelete', async () => { throw new Error('private database error'); });
  await serve(async url => {
    const response = await fetch(`${url}/${draftId}`, { method: 'DELETE', headers });
    assert.equal(response.status, 500); const body = await response.json();
    assert.ok(body.error.hint); assert.ok(!JSON.stringify(body).includes('private database error'));
  });
});
for (const role of ['COORDINATOR', 'ADMINISTRATOR', 'ADVISING_STUDENT', 'NORMAL_STUDENT']) test(`${role} cannot delete a private draft`, async () => {
  const headers = auth(role);
  stub(GraduationPlan, 'findOneAndDelete', () => assert.fail('unauthorized delete'));
  await serve(async url => assert.equal((await fetch(`${url}/${draftId}`, { method: 'DELETE', headers })).status, 403));
});
for (const role of ['COORDINATOR', 'ADMINISTRATOR', 'ADVISING_STUDENT', 'NORMAL_STUDENT']) test(`${role} cannot submit an Advisor plan`, async () => {
  const headers = auth(role);
  stub(GraduationPlan, 'findOne', () => assert.fail('unauthorized submission lookup'));
  await serve(async url => assert.equal((await fetch(url.replace('/drafts', `/plans/${draftId}/submit`), { method: 'POST', headers })).status, 403));
});
test('submit route does not expose another Advisor plan or accept an invalid reference', async () => {
  const headers = auth(); stub(Student, 'exists', async () => true);
  stub(GraduationPlan, 'findOne', filter => { assert.equal(filter.createdBy, owner); return { lean: async () => null }; });
  await serve(async url => {
    const base=url.replace('/drafts','/plans');
    assert.equal((await fetch(`${base}/${draftId}/submit`,{method:'POST',headers})).status,404);
    assert.equal((await fetch(`${base}/bad/submit`,{method:'POST',headers})).status,400);
  });
});
