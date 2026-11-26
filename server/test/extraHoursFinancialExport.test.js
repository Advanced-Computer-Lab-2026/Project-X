import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportFinancialRecords, financialCsvCell } from '../services/extraHoursFinancialExport.js';

const record = index => ({ student: { studentId: `60-${index}`, fullName: 'Student', email: 'student@student.guc.edu.eg' },
  request: { id: `request${index}` }, term: { name: 'Winter 2026' }, amount: 2400, currency: 'EGP',
  settlementOption: 'Next Installment', status: 'OUTSTANDING', transactionOrDeferredRef: `DEF-${index}`,
  reference: `DEF-${index}`, relevantDate: '2026-11-16T10:00:00Z', gatewaySessionId: 'PRIVATE_SESSION' });

test('FR127 forwards the exact search/filters to the shared list and exports every matching row', async () => {
  const filters = { q: '60-', dateFrom: '2026-11-01', dateTo: '2026-11-30', method: 'NEXT_INSTALLMENT', status: 'OUTSTANDING' };
  const csv = await exportFinancialRecords({ ...filters, page: '2' }, { list: async actual => {
    assert.deepEqual(actual, filters); return { records: Array.from({ length: 25 }, (_, index) => record(index)) };
  } });
  assert.equal(csv.charCodeAt(0), 0xFEFF); assert.equal(csv.trim().split('\r\n').length, 26);
  assert.ok(csv.includes('"request24"')); assert.ok(csv.includes('"2400","EGP","Next Installment","OUTSTANDING"'));
  assert.ok(csv.includes('"2026-11-16T10:00:00.000Z"')); assert.ok(!csv.includes('PRIVATE_SESSION'));
});

test('FR127 CSV preserves commas, quotes, line breaks and Unicode while neutralizing formulas', () => {
  assert.equal(financialCsvCell('Ali, "Ahmed"\nعلي'), '"Ali, ""Ahmed""\nعلي"');
  for (const value of ['=1+1', '+cmd', '-cmd', '@SUM(A1)', '  =1', '\t=1', '\n@cmd', '\rtext']) {
    assert.ok(financialCsvCell(value).startsWith('"\''), value);
  }
  assert.equal(financialCsvCell(2400), '"2400"'); assert.equal(financialCsvCell(null), '""');
});

test('FR127 empty results produce a valid header-only CSV; missing optional fields stay blank', async () => {
  const csv = await exportFinancialRecords({}, { list: async () => ({ records: [] }) });
  assert.equal(csv.trim().split('\r\n').length, 1); assert.ok(csv.includes('"Student ID"'));
  const legacy = await exportFinancialRecords({}, { list: async () => ({ records: [{ amount: 0 }] }) });
  assert.ok(legacy.includes('"0"')); assert.ok(!legacy.includes('undefined')); assert.ok(!legacy.includes('NaN'));
});

test('FR127 rejects structured or excessive filter input before querying storage', async () => {
  for (const query of [{ q: [] }, { method: {} }, { status: ['FAILED'] }, { q: 'a'.repeat(201) }]) {
    await assert.rejects(exportFinancialRecords(query, { list: () => assert.fail('invalid filters queried storage') }), error => error.status === 400);
  }
});
