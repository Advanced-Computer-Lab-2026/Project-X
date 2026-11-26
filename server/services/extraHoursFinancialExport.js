import { listFinancialRecords } from './extraHoursFinancialService.js';
import { SettlementError } from './extraHoursErrors.js';

const HEADERS = ['Student ID', 'Student name', 'GUC email', 'Request ID', 'Academic term', 'Amount', 'Currency', 'Settlement option', 'Status', 'Transaction / deferred reference', 'Record reference', 'Relevant date'];
const FILTERS = ['q', 'search', 'dateFrom', 'dateTo', 'method', 'settlementOption', 'status'];
// Quoting protects delimiters; prefixing formula-like text protects spreadsheet users.
export function financialCsvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
const isoDate = value => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
};

export async function exportFinancialRecords(query = {}, { list = listFinancialRecords } = {}) {
  const filters = {};
  for (const key of FILTERS) {
    if (query[key] === undefined) continue;
    if (typeof query[key] !== 'string' || query[key].length > (['q', 'search'].includes(key) ? 200 : 50)) {
      throw new SettlementError(400, 'INVALID_EXPORT_FILTER', 'The export contains an invalid search or filter.', 'Use the Financial records search and filter controls, then export again.');
    }
    filters[key] = query[key];
  }
  // Reuse the list's search, date interpretation, options, status and ordering.
  const { records } = await list(filters);
  const rows = records.map(record => [record.student?.studentId, record.student?.fullName, record.student?.email,
    record.request?.id, record.term?.name, Number.isFinite(record.amount) ? record.amount : '', record.currency,
    record.settlementOption, record.status, record.transactionOrDeferredRef, record.reference, isoDate(record.relevantDate)]);
  return '\uFEFF' + [HEADERS, ...rows].map(row => row.map(financialCsvCell).join(',')).join('\r\n') + '\r\n';
}
