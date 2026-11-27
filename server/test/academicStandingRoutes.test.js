import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import adminRoutes from '../src/routes/adminRoutes.js';
import { Student } from '../models/Student.js';
import StudentSemesterStanding from '../models/StudentSemesterStanding.js';
import ProbationWarning from '../models/ProbationWarning.js';

const studentId = '64b000000000000000000022';
const originals = { studentFind: Student.findOne, standingFind: StudentSemesterStanding.find, warningFind: ProbationWarning.find };
afterEach(() => { Student.findOne = originals.studentFind; StudentSemesterStanding.find = originals.standingFind; ProbationWarning.find = originals.warningFind; });

function route(method) {
  const base = '/students/:studentId/semester-standing-history';
  const layer = adminRoutes.stack.find((entry) => entry.route?.path
    && (method === 'PATCH' ? entry.route.path.startsWith(`${base}/`) : entry.route.path === base)
    && entry.route.methods[method.toLowerCase()]);
  assert.ok(layer, `${method} FR-118 route is registered`);
  return layer.route.stack.map((entry) => entry.handle);
}
function response() {
  return { code: 200, body: undefined, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
}

test('FR-118 history and mutation route stacks include Administrator-only guards', () => {
  for (const method of ['GET', 'POST']) {
    const handlers = route(method);
    assert.ok(handlers.length >= 2);
    for (const role of ['COORDINATOR', 'ADVISOR', 'ADVISING_STUDENT', 'NORMAL_STUDENT']) {
      const res = response(); let continued = false;
      handlers[0]({ auth: { role } }, res, () => { continued = true; });
      assert.equal(res.code, 403);
      assert.equal(continued, false);
    }
    const res = response(); let continued = false;
    handlers[0]({ auth: { role: 'ADMINISTRATOR' } }, res, () => { continued = true; });
    assert.equal(continued, true);
  }
  const correctionHandlers = route('PATCH');
  const denied = response(); let continued = false;
  correctionHandlers[0]({ auth: { role: 'COORDINATOR' } }, denied, () => { continued = true; });
  assert.equal(denied.code, 403); assert.equal(continued, false);
});

test('FR-118 Administrator history handler returns finalized records and sanitized warning status', async () => {
  Student.findOne = () => { const q = { select() { return q; }, lean: async () => ({ _id: studentId }) }; return q; };
  StudentSemesterStanding.find = () => {
    const q = { sort() { return q; }, populate() { return q; }, lean: async () => [{ _id: 'standing-1', standing: 'Probation', finalizedBy: { fullName: 'Administrator' }, corrections: [] }] };
    return q;
  };
  ProbationWarning.find = () => {
    const q = { select() { return q; }, sort() { return q; }, lean: async () => [{ _id: 'warning-1', triggerAcademicYear: '2025-2026', triggerSemester: 'Spring', status: 'PENDING', attempts: 0, lastErrorCode: 'DO_NOT_EXPOSE', reconciliationHistory: [] }] };
    return q;
  };
  const handler = route('GET').at(-1); const res = response();
  await handler({ params: { studentId }, auth: { role: 'ADMINISTRATOR', id: '64b000000000000000000011' } }, res, (error) => { throw error; });
  assert.equal(res.code, 200);
  assert.equal(res.body.data.records[0].standing, 'Probation');
  assert.equal(res.body.data.warnings[0].status, 'PENDING');
  assert.equal(Object.hasOwn(res.body.data.warnings[0], 'lastErrorCode'), false);
  assert.equal(Object.hasOwn(res.body.data.warnings[0], 'attempts'), false);
});

test('FR-118 finalization handler rejects a client supplied standing value', async () => {
  const handler = route('POST').at(-1); const res = response();
  await handler({ params: { studentId }, body: { officialGpa: 3.8, standing: 'Good Academic Standing' }, auth: { role: 'ADMINISTRATOR', id: '64b000000000000000000011' } }, res, (error) => { throw error; });
  assert.equal(res.code, 400);
  assert.equal(res.body.error.code, 'STANDING_IS_DERIVED');
});
