import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import router from '../routes/extraHoursSettlementRoutes.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import User from '../models/User.js';
import Wallet from '../models/Wallet.js';
import WalletTransaction from '../models/WalletTransaction.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';

const id = (n) => n.toString(16).padStart(24, '0');
const STUDENT_1 = id(101);
const STUDENT_2 = id(102);
const ADVISOR_1 = id(103);
const COORDINATOR = id(104);
const ADMIN = id(105);
const TERM = id(106);
const REQ_PAID = id(107);
const REQ_DEFERRED = id(108);
const SETTLE_PAID = id(109);
const SETTLE_DEFERRED = id(110);
const OFFERING_1 = id(111);
const SLOT_1 = id(112);
const SCHEDULE_1 = id(113);

const query = (value) => {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    limit: () => q,
    lean: () => q,
    session: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

const student1 = {
  _id: STUDENT_1,
  role: 'ADVISING_STUDENT',
  accountStatus: 'ACTIVE',
  authVersion: 0,
  type: 'Advising',
  studentId: '60-55555',
  fullName: 'Youssef Nader',
  email: 'youssef.test@student.guc.edu.eg',
  major: 'CS',
  semester: 6,
  gpa: 2.2,
  standing: 'Good Academic Standing',
  workflowStatus: 'Draft',
  blockingStep: '',
};

const student2 = {
  _id: STUDENT_2,
  role: 'ADVISING_STUDENT',
  accountStatus: 'ACTIVE',
  authVersion: 0,
  type: 'Advising',
  studentId: '64-10988',
  fullName: 'Hana Mostafa',
  email: 'hana.mostafa@student.guc.edu.eg',
  major: 'CS',
  semester: 6,
  gpa: 3.12,
  standing: 'Good Academic Standing',
  workflowStatus: 'Deferred to Next Installment',
  blockingStep: 'Deferred to Winter Installment 1',
};

const users = {
  [ADVISOR_1]: { _id: ADVISOR_1, role: 'ADVISOR', accountStatus: 'ACTIVE', authVersion: 0, fullName: 'Dr. Noura Hassan', email: 'noura.hassan@guc.edu.eg' },
  [COORDINATOR]: { _id: COORDINATOR, role: 'COORDINATOR', accountStatus: 'ACTIVE', authVersion: 0, fullName: 'Dr. Hany Coordinator', email: 'evaluation.coordinator@guc.edu.eg' },
  [ADMIN]: { _id: ADMIN, role: 'ADMINISTRATOR', accountStatus: 'ACTIVE', authVersion: 0, fullName: 'Admin User', email: 'evaluation.administrator@guc.edu.eg' },
};

const termDoc = { _id: TERM, name: 'Winter 2026' };

const makePaidRequest = () => ({
  _id: REQ_PAID,
  student: student1,
  academicTerm: termDoc,
  requestedHours: 3,
  standardAllowance: 30,
  totalHours: 33,
  totalCost: 3000,
  coordinatorDecision: 'Approved',
  settlementOption: 'Immediate Payment',
  settlementStatus: 'Settled',
  courses: [{ courseCode: 'CSEN301', courseName: 'Data Structures', creditHours: 3, isRepeated: true, pricePerHour: 1000, subtotal: 3000 }],
  itemizedCost: [{ courseCode: 'CSEN301', courseName: 'Data Structures', creditHours: 3, isRepeated: true, pricePerHour: 1000, subtotal: 3000 }],
  createdAt: new Date('2026-11-10T10:00:00Z'),
  decidedAt: new Date('2026-11-11T10:00:00Z'),
  settledAt: new Date('2026-11-12T10:00:00Z'),
  statusHistory: [
    { status: 'Submitted', at: new Date('2026-11-10T10:00:00Z'), actorRole: 'ADVISOR', note: '' },
    { status: 'Approved', at: new Date('2026-11-11T10:00:00Z'), actorRole: 'COORDINATOR', note: 'Approved' },
    { status: 'Paid', at: new Date('2026-11-12T10:00:00Z'), actorRole: 'ADVISING_STUDENT', note: 'Paid from wallet' },
  ],
});

const makeDeferredRequest = () => ({
  _id: REQ_DEFERRED,
  student: student2,
  academicTerm: termDoc,
  requestedHours: 3,
  standardAllowance: 30,
  totalHours: 33,
  totalCost: 2400,
  coordinatorDecision: 'Approved',
  settlementOption: 'Next Installment',
  settlementStatus: 'Deferred',
  courses: [{ courseCode: 'CSEN501', courseName: 'Data Base I', creditHours: 3, isRepeated: false, pricePerHour: 800, subtotal: 2400 }],
  itemizedCost: [{ courseCode: 'CSEN501', courseName: 'Data Base I', creditHours: 3, isRepeated: false, pricePerHour: 800, subtotal: 2400 }],
  createdAt: new Date('2026-11-14T10:00:00Z'),
  decidedAt: new Date('2026-11-15T10:00:00Z'),
  settledAt: new Date('2026-11-16T10:00:00Z'),
  statusHistory: [],
});

const makePaidSettlement = () => ({
  _id: SETTLE_PAID,
  request: makePaidRequest(),
  student: student1,
  academicTerm: termDoc,
  amount: 3000,
  method: 'WALLET',
  status: 'SUCCEEDED',
  reference: 'WAL-2026-AABBCCDD',
  attempt: 1,
  walletTransactionId: id(901),
  paidAt: new Date('2026-11-12T10:00:00Z'),
  confirmedAt: new Date('2026-11-12T10:00:00Z'),
  createdAt: new Date('2026-11-12T10:00:00Z'),
  activeKey: REQ_PAID,
});

const makeDeferredSettlement = () => ({
  _id: SETTLE_DEFERRED,
  request: makeDeferredRequest(),
  student: student2,
  academicTerm: termDoc,
  amount: 2400,
  method: 'NEXT_INSTALLMENT',
  status: 'OUTSTANDING',
  reference: 'DEF-2026-11223344',
  attempt: 1,
  installmentLabel: 'Winter 2026 — Installment 2',
  installmentDeadline: new Date('2026-12-15T23:59:59Z'),
  confirmedAt: new Date('2026-11-16T10:00:00Z'),
  createdAt: new Date('2026-11-16T10:00:00Z'),
  activeKey: REQ_DEFERRED,
});

const tokenFor = (userId, role) => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '1h';
  return jwt.sign({ id: userId, role, authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
};

const setupAuthMocks = () => {
  mock.method(RevokedToken, 'exists', async () => false);
  mock.method(User, 'findById', (uid) => query(users[String(uid)] || null));
  mock.method(Student, 'findById', (sid) => query(String(sid) === STUDENT_1 ? student1 : String(sid) === STUDENT_2 ? student2 : null));
};

const setupSessionMock = () => {
  const fakeSession = {
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  };
  mock.method(mongoose, 'startSession', async () => fakeSession);
  return fakeSession;
};

async function withServer(run) {
  const app = express();
  app.use(express.json());
  app.use('/api/advising-students', router);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = server.address().port;
  try {
    return await run(`http://localhost:${port}/api/advising-students`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

afterEach(() => mock.restoreAll());

test('Reqs 98-102: Advisors and Students are forbidden (403) from financial records endpoints', async () => {
  setupAuthMocks();
  await withServer(async (base) => {
    const resAdv = await fetch(`${base}/extra-hours-financial-records`, {
      headers: { Authorization: `Bearer ${tokenFor(ADVISOR_1, 'ADVISOR')}` },
    });
    assert.equal(resAdv.status, 403);

    const resStud = await fetch(`${base}/extra-hours-financial-records`, {
      headers: { Authorization: `Bearer ${tokenFor(STUDENT_1, 'ADVISING_STUDENT')}` },
    });
    assert.equal(resStud.status, 403);
    for (const [userId, role] of [[ADVISOR_1, 'ADVISOR'], [STUDENT_1, 'ADVISING_STUDENT']]) {
      const res = await fetch(`${base}/extra-hours-financial-records/export`, { headers: { Authorization: `Bearer ${tokenFor(userId, role)}` } });
      assert.equal(res.status, 403);
    }
    assert.equal((await fetch(`${base}/extra-hours-financial-records/export`)).status, 401);
  });
});

test('Reqs 98-100: Coordinator & Administrator can list, search by student/request/reference, and filter by date, option, status', async () => {
  setupAuthMocks();
  const paid = makePaidSettlement();
  const deferred = makeDeferredSettlement();

  mock.method(Student, 'find', (q) => {
    const or = q?.$or || [];
    const matches = [student1, student2].filter((s) =>
      or.some((cond) =>
        (cond.studentId && cond.studentId.test(s.studentId)) ||
        (cond.fullName && cond.fullName.test(s.fullName)) ||
        (cond.email && cond.email.test(s.email))
      )
    );
    return query(matches);
  });

  mock.method(ExtraHoursSettlement, 'find', (q) => {
    let rows = [paid, deferred];
    if (q?.method) rows = rows.filter((r) => r.method === q.method);
    if (q?.status) rows = rows.filter((r) => r.status === q.status);
    if (q?.request) rows = rows.filter(r => String(r.request._id) === String(q.request));
    if (q?.$expr?.$regexMatch) {
      const { regex, options } = q.$expr.$regexMatch;
      rows = rows.filter(r => new RegExp(regex, options).test(String(r.request._id)));
    }
    if (q?.$or) {
      rows = rows.filter((r) =>
        q.$or.some((cond) =>
          (cond.reference && cond.reference.test(r.reference)) ||
          (cond.walletTransactionId && r.walletTransactionId && cond.walletTransactionId.test(r.walletTransactionId)) ||
          (cond.gatewayTransactionId && r.gatewayTransactionId && cond.gatewayTransactionId.test(r.gatewayTransactionId)) ||
          (cond.student?.$in && cond.student.$in.includes(r.student._id)) ||
          (cond.request && String(cond.request) === String(r.request._id)) ||
          (cond._id && String(cond._id) === String(r._id))
        )
      );
    }
    return query(rows);
  });

  await withServer(async (base) => {
    // Req 98: Administrator views full list + summary
    const resAll = await fetch(`${base}/extra-hours-financial-records`, {
      headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'ADMINISTRATOR')}` },
    });
    assert.equal(resAll.status, 200);
    const bodyAll = await resAll.json();
    assert.equal(bodyAll.data.count, 2);
    assert.equal(bodyAll.data.summary.paidAmount, 3000);
    assert.equal(bodyAll.data.summary.deferredAmount, 2400);

    // Req 99: Search by deferred reference (DEF-...)
    const resDef = await fetch(`${base}/extra-hours-financial-records?q=DEF-2026-11223344`, {
      headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}` },
    });
    const bodyDef = await resDef.json();
    assert.equal(bodyDef.data.count, 1);
    assert.equal(bodyDef.data.records[0].student.studentId, '64-10988');

    // Req 99: Search by Request ID
    const resReq = await fetch(`${base}/extra-hours-financial-records?q=${REQ_PAID}`, {
      headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}` },
    });
    const bodyReq = await resReq.json();
    assert.equal(bodyReq.data.count, 1);
    assert.equal(bodyReq.data.records[0].reference, 'WAL-2026-AABBCCDD');

    // The short #ID displayed in the table and a full #ObjectId both identify the request.
    for (const value of [`#${REQ_PAID.slice(-6).toUpperCase()}`, `#${REQ_PAID}`]) {
      const response = await fetch(`${base}/extra-hours-financial-records?q=${encodeURIComponent(value)}`, {
        headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}` },
      });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.data.count, 1);
      assert.equal(body.data.records[0].reference, paid.reference);
    }
    for (const value of ['#', '#INVALID', '#.*']) {
      const response = await fetch(`${base}/extra-hours-financial-records?q=${encodeURIComponent(value)}`, {
        headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}` },
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error.code, 'INVALID_REQUEST_ID_SEARCH');
    }

    // Req 100: Filter by date range, method, and status
    const resDate = await fetch(`${base}/extra-hours-financial-records?dateFrom=2026-11-15&dateTo=2026-11-17&method=NEXT_INSTALLMENT&status=OUTSTANDING`, {
      headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'ADMINISTRATOR')}` },
    });
    const bodyDate = await resDate.json();
    assert.equal(bodyDate.data.count, 1);
    assert.equal(bodyDate.data.records[0].id, SETTLE_DEFERRED);

    // FR127 reuses the same search/filter semantics for both authorized roles.
    for (const [userId, role, queryString, references] of [
      [ADMIN, 'ADMINISTRATOR', '', ['WAL-2026-AABBCCDD', 'DEF-2026-11223344']],
      [COORDINATOR, 'COORDINATOR', '?q=DEF-2026-11223344', ['DEF-2026-11223344']],
      [COORDINATOR, 'COORDINATOR', `?q=${encodeURIComponent(`#${REQ_PAID.slice(-6)}`)}`, ['WAL-2026-AABBCCDD']],
      [ADMIN, 'ADMINISTRATOR', '?dateFrom=2026-11-15&dateTo=2026-11-17&method=NEXT_INSTALLMENT&status=OUTSTANDING', ['DEF-2026-11223344']],
    ]) {
      const exported = await fetch(`${base}/extra-hours-financial-records/export${queryString}`, { headers: { Authorization: `Bearer ${tokenFor(userId, role)}` } });
      assert.equal(exported.status, 200); assert.match(exported.headers.get('content-type'), /text\/csv/);
      assert.match(exported.headers.get('content-disposition'), /attachment;.*\.csv/); assert.equal(exported.headers.get('cache-control'), 'no-store');
      const csv = await exported.text(); assert.equal(csv.trim().split('\r\n').length, references.length + 1);
      for (const reference of references) assert.ok(csv.includes(reference));
      if (references.length === 1) {
        const other = references[0] === paid.reference ? deferred.reference : paid.reference;
        assert.ok(!csv.includes(other));
      }
    }
    const invalid = await fetch(`${base}/extra-hours-financial-records/export?method=BAD`, { headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'ADMINISTRATOR')}` } });
    assert.equal(invalid.status, 400); assert.ok((await invalid.json()).error.hint);
  });
});

test('FR127 export failures return safe actionable JSON, not a broken CSV download', async () => {
  setupAuthMocks();
  mock.method(ExtraHoursSettlement, 'find', () => { throw Error('PRIVATE_DATABASE_DETAILS'); });
  await withServer(async base => {
    const response = await fetch(`${base}/extra-hours-financial-records/export`, { headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'ADMINISTRATOR')}` } });
    assert.equal(response.status, 500); const body = await response.json();
    assert.equal(body.error.code, 'FINANCIAL_EXPORT_FAILED'); assert.ok(body.error.hint);
    assert.ok(!JSON.stringify(body).includes('PRIVATE_DATABASE_DETAILS'));
  });
});

test('Req 101: Coordinator/Administrator can open details of a selected financial record', async () => {
  setupAuthMocks();
  const paid = makePaidSettlement();
  mock.method(ExtraHoursSettlement, 'findById', (sid) => query(String(sid) === SETTLE_PAID ? paid : null));

  await withServer(async (base) => {
    const res = await fetch(`${base}/extra-hours-financial-records/${SETTLE_PAID}`, {
      headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.record.reference, 'WAL-2026-AABBCCDD');
    assert.equal(body.data.record.amount, 3000);
    assert.equal(body.data.history.length, 3);
  });
});

test('Req 102 (Paid Refund): Refunds paid charge to wallet once, revokes extra hours, pulls schedule course, and blocks double refund', async () => {
  setupAuthMocks();
  const transactionSession = setupSessionMock();

  let settlementState = { ...makePaidSettlement(), request: REQ_PAID, student: STUDENT_1, academicTerm: TERM };
  let requestState = { ...makePaidRequest(), student: STUDENT_1, academicTerm: TERM };
  let walletBalance = 500;
  let walletCredits = 0;
  const createdEvents = [];
  const createdNotifications = [];
  const revisionWrites = [];
  let offeringState = {
    _id: OFFERING_1,
    enrolledCount: 5,
    scheduleSlots: Object.assign([{ _id: SLOT_1, enrolledCount: 3 }], {
      id(slotId) { return this.find((s) => String(s._id) === String(slotId)) || null; },
    }),
    save: async () => offeringState,
  };
  let scheduleState = {
    _id: SCHEDULE_1,
    student: STUDENT_1,
    academicTerm: TERM,
    status: 'Draft',
    courses: [{
      offeringId: OFFERING_1,
      courseCode: 'CSEN301',
      extraHoursRequest: REQ_PAID,
      slots: [{ slotId: SLOT_1 }],
    }],
  };

  mock.method(ExtraHoursSettlement, 'findById', () => query({
    ...settlementState,
    request: settlementState.status === 'REFUNDED' ? { ...requestState, student: student1, academicTerm: termDoc } : REQ_PAID,
    student: settlementState.status === 'REFUNDED' ? student1 : STUDENT_1,
    academicTerm: termDoc,
  }));
  mock.method(ExtraHoursRequest, 'findById', () => query(requestState));
  mock.method(ExtraHoursSettlement, 'findOneAndUpdate', (filter, update) => {
    if (String(filter._id) === SETTLE_PAID && filter.status === settlementState.status && settlementState.status === 'SUCCEEDED') {
      settlementState = { ...settlementState, ...update.$set, activeKey: undefined };
      return query(settlementState);
    }
    return query(null);
  });
  mock.method(ExtraHoursSettlement, 'updateOne', (_filter, update) => {
    if (update?.$set) settlementState = { ...settlementState, ...update.$set };
    return query({ matchedCount: 1 });
  });
  mock.method(StudentSchedule, 'findOne', () => query(scheduleState));
  mock.method(StudentSchedule, 'updateOne', (_filter, update) => {
    if (update?.$pull?.courses?.extraHoursRequest) {
      scheduleState.courses = scheduleState.courses.filter((c) => String(c.extraHoursRequest) !== String(update.$pull.courses.extraHoursRequest));
    }
    return query({ matchedCount: 1 });
  });
  mock.method(CourseOffering, 'findById', () => query(offeringState));
  mock.method(ExtraHoursRequest, 'updateOne', (_filter, update) => {
    if (update?.$set) requestState = { ...requestState, ...update.$set };
    if (update?.$push?.statusHistory) requestState.statusHistory = [...requestState.statusHistory, update.$push.statusHistory];
    return query({ matchedCount: 1 });
  });
  mock.method(ExtraHoursRequest, 'countDocuments', () => query(0));
  mock.method(AdvisingRequest, 'find', () => query([]));
  mock.method(ExtraHoursRequest, 'find', () => query([requestState]));
  mock.method(CourseRecord, 'find', () => query([]));
  mock.method(Course, 'find', () => query([]));
  mock.method(CourseOffering, 'find', () => query([]));
  mock.method(AcademicTerm, 'findById', () => query(termDoc));
  mock.method(Student, 'updateOne', (filter, update, options) => {
    revisionWrites.push({ filter, update, options });
    return query({ matchedCount: 1 });
  });
  mock.method(Student, 'findOne', () => query({ _id: STUDENT_1 }).select('_id'));
  mock.method(ActivityEvent, 'findOne', () => query(null));
  mock.method(ActivityEvent, 'create', async (docs, options) => {
    assert.ok(options.session, 'refund ActivityEvent must join the reversal transaction');
    const event = { _id: id(952), ...docs[0] };
    createdEvents.push(event);
    return [event];
  });
  mock.method(ActivityEvent, 'updateOne', (_filter, _update, options) => {
    assert.ok(options.session, 'refund event receipt must join the reversal transaction');
    return query({ matchedCount: 1 });
  });
  mock.method(Notification, 'findOneAndUpdate', (filter, update, options) => {
    assert.ok(options.session, 'refund notification must join the reversal transaction');
    createdNotifications.push({ filter, values: update.$setOnInsert });
    return query({ _id: id(953), ...update.$setOnInsert });
  });
  mock.method(WalletTransaction, 'findOne', () => query(null));
  mock.method(Wallet, 'updateOne', () => query({ matchedCount: 1 }));
  mock.method(Wallet, 'findOneAndUpdate', (_f, update) => {
    walletBalance += update.$inc.balance;
    walletCredits += 1;
    return query({ student: STUDENT_1, balance: walletBalance });
  });
  mock.method(WalletTransaction, 'create', async (docs) => [{ _id: id(950), ...docs[0] }]);

  await withServer(async (base) => {
    // 1st refund succeeds
    const res1 = await fetch(`${base}/extra-hours-financial-records/${SETTLE_PAID}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Student withdrew extra course before add/drop' }),
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.data.reversal.action, 'REFUNDED_TO_WALLET');
    assert.equal(body1.data.reversal.walletCredited, true);
    assert.equal(walletBalance, 3500);
    assert.equal(walletCredits, 1);
    assert.equal(scheduleState.courses.length, 0);
    assert.equal(offeringState.enrolledCount, 4);
    assert.equal(offeringState.scheduleSlots[0].enrolledCount, 2);
    assert.equal(requestState.settlementStatus, 'Refunded');
    assert.equal(requestState.statusHistory.at(-1).status, 'Refunded');
    assert.equal(createdEvents.length, 1);
    assert.equal(createdEvents[0].action, 'EXTRA_HOURS_REFUNDED');
    assert.equal(createdEvents[0].details.settlementId, SETTLE_PAID);
    assert.equal(createdEvents[0].idempotencyKey, `fr117:extra-hours-refund:${SETTLE_PAID}:${STUDENT_1}`);
    assert.equal(createdNotifications.length, 1);
    assert.equal(String(createdNotifications[0].filter.recipientId), STUDENT_1);
    assert.equal(createdNotifications[0].filter.recipientModel, 'Student');
    assert.equal(createdNotifications[0].filter.sourceEventId, id(952));
    assert.equal(createdNotifications[0].values.type, 'EXTRA_HOURS_REFUNDED');
    assert.equal(createdNotifications[0].values.title, 'Extra-hours payment refunded');
    assert.equal(createdNotifications[0].values.message, 'Your extra-hours payment has been refunded to your wallet.');
    assert.equal(createdNotifications[0].values.relatedEntityId, REQ_PAID);
    assert.equal(revisionWrites.length, 1, 'revocation advances the shared fence once');
    assert.equal(revisionWrites[0].update.$inc.workflowRevision, 1);
    assert.equal(revisionWrites[0].options.session, transactionSession);

    // 2nd refund attempt is blocked (cannot refund twice)
    const res2 = await fetch(`${base}/extra-hours-financial-records/${SETTLE_PAID}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'ADMINISTRATOR')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Duplicate click' }),
    });
    assert.equal(res2.status, 409);
    const body2 = await res2.json();
    assert.equal(body2.error.code, 'ALREADY_REFUNDED');
    assert.equal(walletBalance, 3500);
    assert.equal(walletCredits, 1);
    assert.equal(createdNotifications.length, 1, 'a duplicate reversal cannot create another notice');
  });
});

test('Req 102 (Deferred Cancel): Cancels unpaid deferred charge without crediting wallet and revokes extra hours', async () => {
  setupAuthMocks();
  const transactionSession = setupSessionMock();

  let settlementState = { ...makeDeferredSettlement(), request: REQ_DEFERRED, student: STUDENT_2, academicTerm: TERM };
  let requestState = { ...makeDeferredRequest(), student: STUDENT_2, academicTerm: TERM };
  let walletCalled = false;
  let refundNoticeCalls = 0;

  mock.method(ExtraHoursSettlement, 'findById', () => query({
    ...settlementState,
    request: settlementState.status === 'CANCELLED' ? { ...requestState, student: student2, academicTerm: termDoc } : REQ_DEFERRED,
    student: settlementState.status === 'CANCELLED' ? student2 : STUDENT_2,
    academicTerm: termDoc,
  }));
  mock.method(ExtraHoursRequest, 'findById', () => query(requestState));
  mock.method(ExtraHoursSettlement, 'findOneAndUpdate', (filter, update) => {
    if (String(filter._id) === SETTLE_DEFERRED && filter.status === 'OUTSTANDING') {
      settlementState = { ...settlementState, ...update.$set, activeKey: undefined };
      return query(settlementState);
    }
    return query(null);
  });
  mock.method(StudentSchedule, 'findOne', () => query(null));
  mock.method(ExtraHoursRequest, 'updateOne', (_filter, update) => {
    if (update?.$set) requestState = { ...requestState, ...update.$set };
    if (update?.$push?.statusHistory) requestState.statusHistory = [...requestState.statusHistory, update.$push.statusHistory];
    return query({ matchedCount: 1 });
  });
  mock.method(ExtraHoursRequest, 'countDocuments', () => query(0));
  let revisionSession;
  mock.method(Student, 'updateOne', (_filter, update, options) => {
    assert.equal(update.$inc.workflowRevision, 1);
    revisionSession = options.session;
    return query({ matchedCount: 1 });
  });
  mock.method(Student, 'findOne', () => query({ _id: STUDENT_2 }).select('_id'));
  mock.method(ActivityEvent, 'create', async () => { refundNoticeCalls += 1; return []; });
  mock.method(Notification, 'findOneAndUpdate', async () => { refundNoticeCalls += 1; });
  mock.method(Wallet, 'findOneAndUpdate', () => { walletCalled = true; return query(null); });

  await withServer(async (base) => {
    const res = await fetch(`${base}/extra-hours-financial-records/${SETTLE_DEFERRED}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'ADMINISTRATOR')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Student cancelled deferred extra-hours request' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.reversal.action, 'DEFERRED_CHARGE_CANCELLED');
    assert.equal(body.data.reversal.walletCredited, false);
    assert.equal(walletCalled, false);
    assert.equal(requestState.settlementStatus, 'Cancelled');
    assert.equal(requestState.statusHistory.at(-1).status, 'Cancelled');
    assert.equal(refundNoticeCalls, 0, 'an unpaid deferred cancellation is not a refund');
    assert.equal(revisionSession, transactionSession);
  });
});

test('Req 102 (Processed Schedule Guard): Blocks reversal with 409 if student schedule is already Processed', async () => {
  setupAuthMocks();
  setupSessionMock();

  const settlementState = { ...makeDeferredSettlement(), request: REQ_DEFERRED, student: STUDENT_2, academicTerm: TERM };
  const requestState = { ...makeDeferredRequest(), student: STUDENT_2, academicTerm: TERM };
  let eventOrNoticeWrites = 0;

  mock.method(ExtraHoursSettlement, 'findById', () => query(settlementState));
  mock.method(ExtraHoursRequest, 'findById', () => query(requestState));
  mock.method(ExtraHoursSettlement, 'findOneAndUpdate', () => query({ ...settlementState, status: 'CANCELLED' }));
  mock.method(StudentSchedule, 'findOne', () => query({ _id: SCHEDULE_1, status: 'Processed', courses: [] }));
  mock.method(ActivityEvent, 'create', async () => { eventOrNoticeWrites += 1; return []; });
  mock.method(Notification, 'findOneAndUpdate', async () => { eventOrNoticeWrites += 1; });

  await withServer(async (base) => {
    const res = await fetch(`${base}/extra-hours-financial-records/${SETTLE_DEFERRED}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Attempt while processed' }),
    });
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.error.code, 'SCHEDULE_NOT_DRAFT');
    assert.equal(eventOrNoticeWrites, 0, 'a rejected reversal has no refund event or notification');
  });
});

test('Req 102 (Session Propagation & Rollback): Wallet refund shares outer transaction session and rolls back on failure after wallet credit', async () => {
  setupAuthMocks();

  let startSessionCount = 0;
  let aborted = false;
  const sharedSession = { id: 'outer-tx-session' };
  const fakeSession = {
    withTransaction: async (fn) => {
      try {
        return await fn(sharedSession);
      } catch (err) {
        aborted = true;
        throw err;
      }
    },
    endSession: async () => {},
  };
  // Note: advisingSlots.inTransaction passes `session` into the work callback only if withTransaction passes it,
  // or uses fakeSession directly; mock mongoose.startSession to return fakeSession and verify session identity.
  mock.method(mongoose, 'startSession', async () => {
    startSessionCount += 1;
    return fakeSession;
  });

  const settlementState = { ...makePaidSettlement(), request: REQ_PAID, student: STUDENT_1, academicTerm: TERM };
  const requestState = { ...makePaidRequest(), student: STUDENT_1, academicTerm: TERM };
  const seenSessions = [];

  mock.method(ExtraHoursSettlement, 'findById', () => query(settlementState));
  mock.method(ExtraHoursRequest, 'findById', () => query(requestState));
  mock.method(ExtraHoursSettlement, 'findOneAndUpdate', (_f, _u, opts) => {
    seenSessions.push(['ExtraHoursSettlement.findOneAndUpdate', opts?.session]);
    return query({ ...settlementState, status: 'REFUNDED' });
  });
  mock.method(StudentSchedule, 'findOne', () => query(null));
  mock.method(ExtraHoursRequest, 'updateOne', (_f, _u, opts) => {
    seenSessions.push(['ExtraHoursRequest.updateOne', opts?.session]);
    return query({ matchedCount: 1 });
  });
  mock.method(ExtraHoursRequest, 'countDocuments', () => query(0));
  mock.method(Student, 'updateOne', (_f, _u, opts) => {
    seenSessions.push(['Student.updateOne', opts?.session]);
    return query({ matchedCount: 1 });
  });

  // Verify postWalletTransaction receives and propagates the outer session instead of opening a second one
  mock.method(WalletTransaction, 'findOne', () => {
    const q = {
      session(s) {
        seenSessions.push(['WalletTransaction.findOne', s]);
        return q;
      },
      lean: () => q,
      then: (resolve, reject) => Promise.resolve(null).then(resolve, reject),
    };
    return q;
  });
  mock.method(Wallet, 'updateOne', (_f, _u, opts) => {
    seenSessions.push(['Wallet.updateOne', opts?.session]);
    return query({ matchedCount: 1 });
  });
  mock.method(Wallet, 'findOneAndUpdate', (_f, _u, opts) => {
    seenSessions.push(['Wallet.findOneAndUpdate', opts?.session]);
    return query({ student: STUDENT_1, balance: 3500 });
  });
  mock.method(WalletTransaction, 'create', async (docs, opts) => {
    seenSessions.push(['WalletTransaction.create', opts?.session]);
    return [{ _id: id(951), ...docs[0] }];
  });

  // Fail the in-app notice after the wallet credit and settlement linkage. The
  // transaction must abort every write, including the revision fence.
  mock.method(ExtraHoursSettlement, 'updateOne', (_filter, _update, options) => {
    seenSessions.push(['ExtraHoursSettlement.updateOne', options?.session]);
    return query({ matchedCount: 1 });
  });
  mock.method(Student, 'findOne', () => query({ _id: STUDENT_1 }).select('_id'));
  mock.method(ActivityEvent, 'findOne', () => query(null));
  mock.method(ActivityEvent, 'create', async (docs, options) => {
    seenSessions.push(['ActivityEvent.create', options?.session]);
    return [{ _id: id(954), ...docs[0] }];
  });
  mock.method(Notification, 'findOneAndUpdate', (_filter, _update, options) => {
    seenSessions.push(['Notification.findOneAndUpdate', options?.session]);
    throw new Error('Simulated notification persistence failure');
  });
  mock.method(ActivityEvent, 'updateOne', (_filter, _update, options) => {
    seenSessions.push(['ActivityEvent.updateOne', options?.session]);
    return query({ matchedCount: 1 });
  });

  await withServer(async (base) => {
    const res = await fetch(`${base}/extra-hours-financial-records/${SETTLE_PAID}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Test rollback after notification failure' }),
    });
    assert.equal(res.status, 500);
  });

  // Only ONE transaction session was opened (walletLedger joined the outer transaction)
  assert.equal(startSessionCount, 1);
  assert.equal(aborted, true);
  assert.ok(seenSessions.length >= 6);
  for (const [op, sess] of seenSessions) {
    assert.ok(sess, `${op} must receive the outer transaction session`);
  }
  assert.ok(seenSessions.some(([op]) => op === 'Notification.findOneAndUpdate'));
});

test('Financial-reversal request workflow: student submits, blocks duplicate, Coordinator rejects or approves, and filter works', async () => {
  setupAuthMocks();
  setupSessionMock();

  let settlementState = {
    ...makePaidSettlement(),
    request: REQ_PAID,
    student: STUDENT_1,
    academicTerm: TERM,
    reversalRequest: { status: 'NONE', reason: '', requestedAt: null, requestedBy: null, decidedAt: null, decidedBy: null, decisionNote: '' },
  };
  let requestState = { ...makePaidRequest(), student: STUDENT_1, academicTerm: TERM };
  const fr120Writes = { events: [], notices: [] };

  mock.method(ExtraHoursRequest, 'findOne', () => query(requestState));
  mock.method(ExtraHoursSettlement, 'findOne', () => query(settlementState));
  mock.method(ExtraHoursSettlement, 'findById', () => query({
    ...settlementState,
    request: { ...requestState, student: student1, academicTerm: termDoc },
    student: student1,
    academicTerm: termDoc,
  }));
  mock.method(ExtraHoursSettlement, 'find', (q) => {
    const match = !q?.['reversalRequest.status'] || settlementState.reversalRequest.status === q['reversalRequest.status'];
    return query(match ? [{ ...settlementState, request: requestState, student: student1, academicTerm: termDoc }] : []);
  });
  mock.method(ExtraHoursSettlement, 'findOneAndUpdate', (filter, update) => {
    if (update?.$set?.['reversalRequest.status'] === 'PENDING') {
      if (settlementState.reversalRequest.status === 'PENDING') return query(null);
      settlementState = { ...settlementState, reversalRequest: {
        ...settlementState.reversalRequest,
        status: 'PENDING',
        reason: update.$set['reversalRequest.reason'],
        requestedAt: update.$set['reversalRequest.requestedAt'],
        requestedBy: update.$set['reversalRequest.requestedBy'],
        decidedAt: null,
        decidedBy: null,
        decisionNote: '',
        requestVersion: (settlementState.reversalRequest.requestVersion || 0) + update.$inc['reversalRequest.requestVersion'],
      } };
      return query(settlementState);
    }
    if (filter?.['reversalRequest.status'] === 'PENDING' && settlementState.reversalRequest.status === 'PENDING') {
      settlementState = {
        ...settlementState,
        reversalRequest: {
          ...settlementState.reversalRequest,
          status: update.$set['reversalRequest.status'],
          decidedAt: update.$set['reversalRequest.decidedAt'],
          decidedBy: update.$set['reversalRequest.decidedBy'],
          decisionNote: update.$set['reversalRequest.decisionNote'],
        },
      };
      return query(settlementState);
    }
    return query(null);
  });
  mock.method(ExtraHoursRequest, 'updateOne', (_f, update) => {
    if (update?.$push?.statusHistory) requestState.statusHistory = [...requestState.statusHistory, update.$push.statusHistory];
    return query({ matchedCount: 1 });
  });
  mock.method(User, 'find', filter => {
    assert.deepEqual(filter, { role: 'COORDINATOR', accountStatus: 'ACTIVE' });
    return query([{ _id: COORDINATOR }]);
  });
  mock.method(ActivityEvent, 'findOne', () => query(null));
  mock.method(ActivityEvent, 'create', async ([event], options) => {
    assert.ok(options.session); fr120Writes.events.push(event);
    return [{ ...event, _id: new mongoose.Types.ObjectId() }];
  });
  mock.method(ActivityEvent, 'updateOne', async (_filter, update, options) => {
    assert.ok(options.session); assert.equal(update.$set.notificationStatus, 'SENT'); return { matchedCount: 1 };
  });
  mock.method(Notification, 'findOneAndUpdate', async (_filter, update, options) => {
    assert.ok(options.session); fr120Writes.notices.push(update.$setOnInsert); return update.$setOnInsert;
  });

  await withServer(async (base) => {
    // 1. Student submits financial-reversal request
    const resSub = await fetch(`${base}/me/extra-hours-requests/${REQ_PAID}/reversal-request`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(STUDENT_1, 'ADVISING_STUDENT')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Course clashed with mandatory lab' }),
    });
    assert.equal(resSub.status, 201);
    const bodySub = await resSub.json();
    assert.equal(bodySub.data.reversalRequested, true);
    assert.equal(bodySub.data.record.reversalRequest.status, 'PENDING');
    assert.equal(settlementState.reversalRequest.requestVersion, 1);
    assert.equal(requestState.statusHistory.at(-1).status, 'Reversal Requested');
    assert.equal(fr120Writes.events.length, 1);
    assert.equal(fr120Writes.events[0].action, 'FINANCIAL_REVERSAL_REQUEST_SUBMITTED');
    assert.match(fr120Writes.events[0].idempotencyKey, /request:1/);
    assert.equal(fr120Writes.notices.length, 1);
    assert.equal(fr120Writes.notices[0].recipientId, COORDINATOR);
    assert.equal(fr120Writes.notices[0].recipientModel, 'User');
    assert.equal(String(fr120Writes.notices[0].relatedEntityId), SETTLE_PAID);
    assert.match(fr120Writes.notices[0].message, /not yet refunded or cancelled/i);
    assert.doesNotMatch(fr120Writes.notices[0].message, /Course clashed/);

    // 2. Duplicate pending submission is rejected with 409
    const resDup = await fetch(`${base}/me/extra-hours-requests/${REQ_PAID}/reversal-request`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(STUDENT_1, 'ADVISING_STUDENT')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Second attempt' }),
    });
    assert.equal(resDup.status, 409);

    // 3. Coordinator filters for pending reversal requests
    const resList = await fetch(`${base}/extra-hours-financial-records?reversalStatus=PENDING`, {
      headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}` },
    });
    assert.equal(resList.status, 200);
    const bodyList = await resList.json();
    assert.equal(bodyList.data.count, 1);
    assert.equal(bodyList.data.summary.pendingReversalCount, 1);

    // 4. Coordinator rejects the reversal request (charge remains SUCCEEDED)
    const resRej = await fetch(`${base}/extra-hours-financial-records/${SETTLE_PAID}/reject-reversal`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(COORDINATOR, 'COORDINATOR')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Add/drop deadline has already closed' }),
    });
    assert.equal(resRej.status, 200);
    const bodyRej = await resRej.json();
    assert.equal(bodyRej.data.record.status, 'SUCCEEDED');
    assert.equal(bodyRej.data.record.reversalRequest.status, 'REJECTED');
    assert.equal(requestState.statusHistory.at(-1).status, 'Reversal Request Rejected');
    assert.equal(fr120Writes.events.length, 1, 'request rejection does not emit another submission or refund event');
    assert.equal(fr120Writes.notices.length, 1, 'request rejection does not notify again');

    const resubmit = await fetch(`${base}/me/extra-hours-requests/${REQ_PAID}/reversal-request`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(STUDENT_1, 'ADVISING_STUDENT')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Additional details for a new review' }),
    });
    assert.equal(resubmit.status, 201);
    assert.equal(settlementState.reversalRequest.requestVersion, 2);
    assert.equal(fr120Writes.events.length, 2);
    assert.notEqual(fr120Writes.events[0].idempotencyKey, fr120Writes.events[1].idempotencyKey);
    assert.equal(fr120Writes.notices.length, 2);
  });
});
