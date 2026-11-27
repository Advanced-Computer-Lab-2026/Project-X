import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { after, afterEach, mock, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import User from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import historyRoutes from '../routes/advisingScheduleHistoryRoutes.js';
import { scheduleHistoryCsvHeader, scheduleHistoryCsvRow } from '../services/scheduleHistoryFilters.js';

const ORIGINAL_SECRET = process.env.JWT_SECRET;
const ORIGINAL_EXPIRY = process.env.JWT_EXPIRES_IN;
process.env.JWT_SECRET = 'fr126-offline-test-secret-not-for-production';
process.env.JWT_EXPIRES_IN = '1h';
after(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = ORIGINAL_SECRET;
  if (ORIGINAL_EXPIRY === undefined) delete process.env.JWT_EXPIRES_IN; else process.env.JWT_EXPIRES_IN = ORIGINAL_EXPIRY;
});
afterEach(() => mock.restoreAll());

const oid = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const q = (value) => {
  const chain = { select: () => chain, populate: () => chain, lean: () => Promise.resolve(value), then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return chain;
};
class TestResponse extends Writable {
  constructor() { super(); this.chunks = []; this.headers = {}; this.statusCode = 200; this.headersSent = false; }
  _write(chunk, _encoding, done) { this.headersSent = true; this.chunks.push(Buffer.from(chunk)); done(); }
  set(name, value) { this.headers[name.toLowerCase()] = value; return this; }
  type(value) { this.headers['content-type'] = value; return this; }
  attachment(value) { this.headers['content-disposition'] = `attachment; filename="${value}"`; return this; }
  status(code) { this.statusCode = code; return this; }
  json(value) { this.body = value; return this; }
  text() { return Buffer.concat(this.chunks).toString('utf8'); }
}

test('FR-126 CSV has the eight required columns, UTF-8 BOM, and preserves raw leading-zero IDs', () => {
  const entry = { studentId: '001-0007', action: 'Reopened', scheduleVersion: null,
    staffFullName: 'مرحبا, "Staff"\nSecond line', staffEmail: 'old@guc.edu.eg', staffRole: 'COORDINATOR',
    at: new Date('2026-04-24T20:00:00.000Z'), reason: 'Line one, "quoted"\nLine two' };
  assert.equal(scheduleHistoryCsvHeader(), '"Student ID","Action","Schedule Version","Staff Full Name","Staff GUC Email","Staff Role","Date and Time","Reopening Reason"');
  const row = scheduleHistoryCsvRow(entry);
  assert.match(row, /^"001-0007","Reopened","Not recorded"/);
  assert.match(row, /مرحبا, ""Staff""\nSecond line/);
  assert.match(row, /"24\/04\/2026, 23:00:00"/);
  assert.match(row, /Line one, ""quoted""\nLine two/);
});

test('FR-126 CSV distinguishes a system reopen before first processing from missing legacy history', () => {
  const row = scheduleHistoryCsvRow({
    studentId: '000501', action: 'Reopened', scheduleVersion: null,
    scheduleVersionLabel: 'Not yet processed', staffFullName: 'System',
    staffEmail: null, staffEmailStatus: 'NOT_APPLICABLE', staffRole: 'System',
    at: new Date('2026-11-27T09:15:00.000Z'), reason: 'Extra-hours courses were activated.',
  });
  assert.match(row, /^"000501","Reopened","Not yet processed","System","Not applicable","System"/);
  assert.match(row, /Extra-hours courses were activated/);
  const legacy = scheduleHistoryCsvRow({ studentId: '000501', action: 'Reopened', scheduleVersion: null });
  assert.match(legacy, /^"000501","Reopened","Not recorded"/);
});

test('FR-126 CSV quotes fields and neutralizes spreadsheet formulas without changing ordinary IDs', () => {
  const row = scheduleHistoryCsvRow({ studentId: '000123', action: '=HYPERLINK("x")', scheduleVersion: 1,
    staffFullName: '+SUM(1,1)', staffEmail: '@cmd', staffRole: '\t=1', at: null, reason: null });
  assert.match(row, /^"000123","'=HYPERLINK\(""x""\)"/);
  assert.match(row, /"'\+SUM\(1,1\)"/);
  assert.match(row, /"'@cmd"/);
  assert.match(row, /"'\t=1"/);
  assert.equal(scheduleHistoryCsvRow({ studentId: '000004', action: 'Processed', scheduleVersion: 2 }).split(',')[0], '"000004"');
});

test('FR-126 global export is authenticated, role-protected, filtered server-side, sorted, and independent of pagination', async () => {
  const userId = oid(50).toString();
  let role = 'COORDINATOR';
  const first = { studentId: '64-00123', scheduleId: oid(60), academicTerm: oid(70),
    entry: { _id: oid(80), action: 'Reopened', at: new Date('2026-04-24T20:59:59.999Z'), byName: 'Historical Staff', byEmail: 'old@guc.edu.eg', byRole: 'ADVISOR', reason: 'Approved revision' },
    fullHistory: [{ _id: oid(79), action: 'Processed', scheduleVersion: 1 }, { _id: oid(80), action: 'Reopened', scheduleVersion: 1 }] };
  const second = { ...first, studentId: '64-00009', scheduleId: oid(61), entry: { ...first.entry, _id: oid(81), byName: 'Historical Staff' },
    fullHistory: [{ _id: oid(78), action: 'Processed', scheduleVersion: 1 }, { _id: oid(81), action: 'Reopened', scheduleVersion: 1 }] };
  const capturedPipelines = [];
  let exportRows = [first, second];
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', (id) => ({ select: async () => ({ _id: id, fullName: 'Staff', email: 'staff@guc.edu.eg', role, accountStatus: 'ACTIVE', authVersion: 0 }) }));
  mock.method(Student, 'findById', (id) => ({ select: async () => ({ _id: id, fullName: 'Student', email: 'student@student.guc.edu.eg', role, accountStatus: 'ACTIVE', authVersion: 0 }) }));
  mock.method(StudentSchedule, 'aggregate', (pipeline) => {
    capturedPipelines.push(pipeline);
    return { cursor: () => { const cursor = Readable.from(exportRows); cursor.close = async () => {}; return cursor; } };
  });
  mock.method(AcademicTerm, 'findById', () => q({ _id: oid(70), name: 'Winter 2026' }));

  const app = express(); app.use('/api/advising-schedule-history', historyRoutes);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  try {
    for (role of ['COORDINATOR', 'ADMINISTRATOR']) {
      const token = jwt.sign({ id: userId, role, authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const search = role === 'COORDINATOR' ? 'old@guc.edu.eg' : '64-00123';
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedule-history/export?page=99&pageSize=1&action=Reopened&startDate=2026-04-24&endDate=2026-04-24&search=${encodeURIComponent(search)}`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/csv; charset=utf-8/);
      assert.match(response.headers.get('content-disposition'), /schedule-activity-history\.csv/);
      const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
      assert.ok(body.startsWith('\uFEFF"Student ID"'));
      assert.match(body, /64-00123/);
      assert.match(body, /64-00009/);
      assert.match(body, /Historical Staff/);
      assert.match(body, /old@guc.edu.eg/);
      assert.match(body, /24\/04\/2026, 23:59:59/);
      assert.match(body, /Approved revision/);
      assert.match(body, /"1"/);
      assert.equal(body.trim().split(/\r\n/).length, 3, 'pageSize=1 does not truncate the two matching history rows');
    }
    const emailMatch = capturedPipelines[0].find((stage) => stage.$match?.['workflowHistory.action'] === 'Reopened').$match;
    assert.deepEqual(emailMatch['workflowHistory.at'], { $gte: new Date('2026-04-23T22:00:00.000Z'), $lt: new Date('2026-04-24T21:00:00.000Z') });
    assert.equal(emailMatch.$or[2]['workflowHistory.byEmail'].$regex, 'old@guc\\.edu\\.eg');
    const studentMatch = capturedPipelines[1].find((stage) => stage.$match?.['workflowHistory.action'] === 'Reopened').$match;
    assert.equal(studentMatch.$or[0]['studentRecord.studentId'].$regex, '64-00123');
    assert.ok(capturedPipelines[0].some((stage) => stage.$sort));
    assert.ok(!capturedPipelines[0].some((stage) => stage.$skip || stage.$limit), 'export must include all matching pages');

    for (role of ['ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
      const token = jwt.sign({ id: userId, role, authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const denied = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedule-history/export`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(denied.status, 403);
    }
    role = 'ADMINISTRATOR';
    const adminToken = jwt.sign({ id: userId, role: 'ADMINISTRATOR', authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedule-history/export?search=${encodeURIComponent('Historical Staff')}`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const nameMatch = capturedPipelines.at(-1).find((stage) => stage.$match?.$or).$match;
    assert.equal(nameMatch.$or[1]['workflowHistory.byName'].$regex, 'Historical Staff');
    const unauthenticated = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedule-history/export`);
    assert.equal(unauthenticated.status, 401);

    exportRows = [{ studentId: '64-00007', scheduleId: oid(62), academicTerm: oid(70),
      entry: { _id: oid(82), action: 'Reopened', at: new Date('2026-11-27T09:15:00Z'), byName: 'System', byRole: 'SYSTEM', reason: 'Extra-hours courses were activated.' },
      fullHistory: [{ _id: oid(83), action: 'Ready for Student Review', at: new Date('2026-11-27T09:00:00Z') },
        { _id: oid(82), action: 'Reopened', at: new Date('2026-11-27T09:15:00Z'), byName: 'System', byRole: 'SYSTEM', reason: 'Extra-hours courses were activated.' }] }];
    const systemResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedule-history/export?action=Reopened&startDate=2026-11-27&endDate=2026-11-27&search=System`, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(systemResponse.status, 200);
    const systemCsv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await systemResponse.arrayBuffer());
    assert.match(systemCsv, /"64-00007","Reopened","Not yet processed","System","Not applicable","System"/);
    assert.match(systemCsv, /Extra-hours courses were activated/);
    const systemMatch = capturedPipelines.at(-1).find((stage) => stage.$match?.['workflowHistory.action'] === 'Reopened').$match;
    assert.equal(systemMatch.$or[1]['workflowHistory.byName'].$regex, 'System');
    assert.equal(systemMatch.$or[2]['workflowHistory.byEmail'].$regex, 'System');
    assert.deepEqual(systemMatch['workflowHistory.at'], { $gte: new Date('2026-11-26T22:00:00.000Z'), $lt: new Date('2026-11-27T22:00:00.000Z') });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('FR-126 selected-student export retains student scope, history snapshots, and returns a header-only empty CSV', async () => {
  const student = { _id: oid(10), studentId: '64-00420', type: 'Advising' };
  let schedules = [];
  mock.method(Student, 'findOne', (filter) => { assert.deepEqual(filter, { studentId: '64-00420', type: 'Advising' }); return q(student); });
  mock.method(StudentSchedule, 'find', (filter) => { assert.deepEqual(filter, { student: student._id }); return q(schedules); });
  const req = { params: { studentId: student.studentId }, query: { action: 'Processed', search: 'old staff' } };
  const res = new TestResponse();
  const { exportStudentScheduleHistory } = await import('../controllers/advisingScheduleHistoryController.js');
  await exportStudentScheduleHistory(req, res, (error) => { throw error; });
  assert.match(res.headers['content-disposition'], /student-schedule-activity-history\.csv/);
  assert.equal(res.text(), `\uFEFF${scheduleHistoryCsvHeader()}\r\n`);

  schedules = [{ _id: oid(21), academicTerm: { name: 'Winter 2026' }, workflowHistory: [
    { _id: oid(22), action: 'Processed', scheduleVersion: 4, at: new Date('2026-02-01T10:00:00Z'), byName: 'Prior Staff Name', byEmail: 'prior@guc.edu.eg', byRole: 'COORDINATOR' },
  ] }];
  const populated = new TestResponse();
  await exportStudentScheduleHistory({ ...req, query: { action: 'Processed', search: 'PRIOR@GUC.EDU.EG' } }, populated, (error) => { throw error; });
  const csv = populated.text();
  assert.match(csv, /64-00420/);
  assert.match(csv, /"Processed","4","Prior Staff Name","prior@guc.edu.eg","COORDINATOR"/);
  assert.equal(csv.split(/\r\n/).length, 3);

  schedules = [{ _id: oid(24), academicTerm: { name: 'Winter 2026' }, workflowHistory: [
    { _id: oid(25), action: 'Ready for Student Review', at: new Date('2026-02-02T09:00:00Z') },
    { _id: oid(23), action: 'Reopened', at: new Date('2026-02-02T10:00:00Z'), byName: 'System', byRole: 'SYSTEM', reason: 'Extra-hours courses were activated.' },
  ] }];
  const systemResponse = new TestResponse();
  await exportStudentScheduleHistory({ ...req, query: { action: 'Reopened', startDate: '2026-02-02', endDate: '2026-02-02', search: 'System' } }, systemResponse, (error) => { throw error; });
  const systemCsv = systemResponse.text();
  assert.match(systemCsv, /"64-00420","Reopened","Not yet processed","System","Not applicable","System"/);
  assert.match(systemCsv, /Extra-hours courses were activated/);
});

test('FR-126 rejects invalid student scope and filters before starting a CSV download', async () => {
  const { exportStudentScheduleHistory, exportGlobalScheduleHistory } = await import('../controllers/advisingScheduleHistoryController.js');
  const invalidStudent = new TestResponse();
  await exportStudentScheduleHistory({ params: { studentId: 'not-a-student' }, query: {} }, invalidStudent, () => assert.fail('must not call next'));
  assert.equal(invalidStudent.statusCode, 400);
  const invalidFilter = new TestResponse();
  await exportGlobalScheduleHistory({ query: { action: 'Unknown' } }, invalidFilter, () => assert.fail('must not call next'));
  assert.equal(invalidFilter.statusCode, 400);
  assert.equal(invalidFilter.headersSent, false);
});
