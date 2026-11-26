import { test } from 'node:test';
import assert from 'node:assert/strict';
import GraduationPlan from '../models/GraduationPlan.js';
import { decideGraduationPlan } from '../services/graduationPlanDecision.js';
import { submitGraduationPlan } from '../services/graduationSubmission.js';

const ID = '000000000000000000000001', COORD = '000000000000000000000002', ADVISOR = '000000000000000000000003';
const base = () => ({ _id: ID, student: ID, createdBy: ADVISOR, status: 'Submitted', submissionVersion: 1,
  academicYear: '2026-2027', submittedAt: new Date('2026-11-01'), updatedAt: new Date('2026-11-01'),
  assignments: [{ courseCode: 'A', term: 'Winter' }], submissionValidation: { valid: true, internal: 'private' }, decisions: [] });
const valid = () => ({ valid: true, issues: [], terms: [], planningWindow: [
  { startsAt: '2026-09-01', endsAt: '2027-01-31' }, { startsAt: '2027-02-01', endsAt: '2027-06-30' }, { startsAt: '2027-07-01', endsAt: '2027-08-31' },
] });
const query = value => ({ lean: async () => structuredClone(value) });
function store(initial = base()) {
  let row = initial, writes = 0, evaluations = 0;
  const plans = {
    findById: () => query(row), findOne: () => query(row),
    findOneAndUpdate: async (filter, update) => {
      if (!row || row.status !== filter.status || +new Date(row.updatedAt) !== +new Date(filter.updatedAt) || (filter.submissionVersion !== undefined && row.submissionVersion !== filter.submissionVersion)) return null;
      Object.assign(row, update.$set);
      if (update.$push) row.decisions.push(structuredClone(update.$push.decisions));
      if (update.$inc) row.submissionVersion = (row.submissionVersion || 0) + update.$inc.submissionVersion;
      row.updatedAt = new Date(+new Date(row.updatedAt) + 1); writes++;
      return structuredClone(row);
    },
  };
  const dependencies = { plans, evaluate: async () => { evaluations++; return valid(); }, now: () => new Date('2026-11-15') };
  const decide = (overrides = {}, deps = {}) => decideGraduationPlan({ planId: ID, coordinatorId: COORD, decision: 'Accepted', note: 'Meets requirements', submissionVersion: 1, ...overrides }, { ...dependencies, ...deps });
  return { plans, decide, dependencies, get row() { return row; }, get writes() { return writes; }, get evaluations() { return evaluations; } };
}

test('FR113 model validates decision metadata and permits Accepted', async () => {
  const plan = new GraduationPlan({ ...base(), status: 'Accepted', decisions: [{ submissionVersion: 1, decision: 'Accepted', note: 'Confirmed', decidedBy: COORD, decidedAt: new Date(), submission: { academicYear: '2026-2027' } }] });
  await plan.validate();
  plan.decisions[0].note = ' ';
  await plan.validate();
  plan.decisions[0].decision = 'Rejected';
  await assert.rejects(plan.validate());
});
test('acceptance reloads persisted placements and atomically saves status, actor, note and evidence', async () => {
  const db = store(); let received;
  const result = await db.decide({ note: '  Meets requirements  ' }, { evaluate: async (...args) => { received = args; return valid(); } });
  assert.equal(db.writes, 1); assert.equal(db.row.status, 'Accepted');
  assert.equal(received[0], ID); assert.deepEqual(received[1].assignments, base().assignments);
  assert.equal(result.decision.note, 'Meets requirements'); assert.equal(result.decision.decidedBy, COORD);
  assert.equal(db.row.decisions[0].submission.validation.internal, 'private');
  assert.ok(!JSON.stringify(result).includes('private')); assert.equal(db.row.decisions[0].validation.valid, true);
});
test('rejection returns private editable draft and preserves reviewed snapshot without requiring eligibility', async () => {
  const db = store();
  const result = await db.decide({ decision: 'Rejected', note: 'Fix prerequisites' });
  assert.equal(db.row.status, 'Draft'); assert.equal(db.evaluations, 0); assert.equal(db.row.submittedAt, null); assert.equal(db.row.submissionValidation, null);
  assert.deepEqual(db.row.assignments, base().assignments); assert.equal(db.row.createdBy, ADVISOR);
  assert.equal(db.row.decisions[0].submission.assignments[0].courseCode, 'A');
  assert.equal(result.plan, undefined); assert.equal(result.decision.decision, 'Rejected');
});
test('acceptance allows an omitted, empty or whitespace-only note', async () => {
  for (const note of [undefined, '', '   ']) {
    const db = store();
    const result = await db.decide({ note });
    assert.equal(result.status, undefined); assert.equal(result.decision.note, ''); assert.equal(db.writes, 1);
  }
});
test('invalid decision, missing rejection reason, long note and invalid review versions never write', async () => {
  const db = store();
  for (const input of [{ decision: 'Draft' }, { decision: 'Rejected', note: undefined }, { decision: 'Rejected', note: '' }, { decision: 'Rejected', note: '  ' }, { note: 'x'.repeat(2001) }, { note: {} }, { submissionVersion: -1 }, { submissionVersion: '1' }, { submissionVersion: undefined }]) assert.equal((await db.decide(input)).status, 400);
  assert.equal(db.writes, 0);
});
test('invalid/inconclusive academic data and out-of-year completion dates block acceptance', async () => {
  const db = store();
  for (const validation of [{ valid: false, issues: [{ code: 'EXTRA_HOURS_UNVERIFIED', message: 'Activated hours unavailable' }] }, { ...valid(), planningWindow: [] }, { ...valid(), planningWindow: valid().planningWindow.map(term => ({ ...term, endsAt: '2028-01-01' })) }]) {
    assert.equal((await db.decide({}, { evaluate: async () => validation })).status, 422);
  }
  assert.equal(db.writes, 0);
});
test('decisions only act on the reviewed submitted version; drafts are not disclosed', async () => {
  assert.equal((await store({ ...base(), status: 'Draft' }).decide()).status, 404);
  assert.equal((await store({ ...base(), status: 'Accepted' }).decide()).status, 409);
  assert.equal((await store().decide({ submissionVersion: 0 })).status, 409);
  assert.equal((await store(null).decide()).status, 404);
});
test('identical retries are idempotent; different notes, actors or decisions cannot overwrite', async () => {
  const db = store(); await db.decide();
  assert.equal((await db.decide()).replay, true);
  for (const input of [{ decision: 'Rejected' }, { coordinatorId: ADVISOR }, { note: 'Different note' }]) assert.equal((await db.decide(input)).status, 409);
  assert.equal(db.writes, 1); assert.equal(db.evaluations, 1);
});
test('racing opposite decisions persist one winner and a stale validation cannot overwrite it', async () => {
  const db = store();
  const results = await Promise.all([db.decide(), db.decide({ decision: 'Rejected' })]);
  assert.equal(results.filter(value => !value.status).length, 1); assert.equal(results.filter(value => value.status === 409).length, 1);
  assert.equal(db.writes, 1); assert.equal(db.row.decisions.length, 1);
  const changed = store();
  const result = await changed.decide({}, { evaluate: async () => { changed.row.updatedAt = new Date('2026-11-16'); return valid(); } });
  assert.equal(result.status, 409); assert.equal(changed.writes, 0);
});
test('legacy submission version zero can be decided and rejection-resubmission increments version', async () => {
  const initial = base(); delete initial.submissionVersion;
  const db = store(initial);
  assert.equal((await db.decide({ submissionVersion: 0, decision: 'Rejected' })).decision.decision, 'Rejected');
  const submitted = await submitGraduationPlan({ studentId: ID, advisorId: ADVISOR, planId: ID }, db.dependencies);
  assert.equal(submitted.plan.submissionVersion, 1); assert.equal(db.row.status, 'Submitted');
  assert.equal((await db.decide({ submissionVersion: 0, decision: 'Accepted' })).status, 409);
  assert.equal((await db.decide()).decision.decision, 'Accepted'); assert.equal(db.row.decisions.length, 2);
});
test('accepted plans cannot be resubmitted or changed through the draft submission service', async () => {
  const db = store({ ...base(), status: 'Accepted' });
  assert.equal((await submitGraduationPlan({ studentId: ID, advisorId: ADVISOR, planId: ID }, db.dependencies)).status, 409);
  assert.equal(db.writes, 0);
});
