import ExtraHoursSettlement from '../models/ExtraHoursSettlement.js';

const STATUS_LABELS = { PENDING: 'Pending', SUCCEEDED: 'Paid', FAILED: 'Failed', CANCELLED: 'Cancelled', OUTSTANDING: 'Outstanding', REFUNDED: 'Refunded' };
const METHODS = { WALLET: 'Wallet', GATEWAY: 'Online payment', NEXT_INSTALLMENT: 'Next installment' };
export const FINANCIAL_HISTORY_PAGE_SIZE = 20;

export async function getStudentFinancialHistory(studentId, pageInput, { settlements = ExtraHoursSettlement } = {}) {
  if (pageInput !== undefined && (typeof pageInput !== 'string' || !/^[1-9]\d{0,5}$/.test(pageInput))) return {
    status: 400, code: 'INVALID_PAGE', message: 'Choose a valid financial-history page.', hint: 'Use the Previous and Next buttons to browse your records.',
  };
  // Never take the student identity from query parameters or a request body.
  const filter = { student: studentId };
  const total = await settlements.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / FINANCIAL_HISTORY_PAGE_SIZE));
  const page = Math.min(Number(pageInput || 1), pages);
  const rows = await settlements.find(filter).select('_id request academicTerm amount method status reference attempt installmentLabel installmentDeadline confirmedAt paidAt createdAt updatedAt reversedAt failureReason')
    .populate('academicTerm', 'name').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * FINANCIAL_HISTORY_PAGE_SIZE).limit(FINANCIAL_HISTORY_PAGE_SIZE).lean();
  return { records: rows.map(row => ({
    id: String(row._id), requestId: String(row.request), reference: row.reference,
    term: row.academicTerm?.name || 'Term unavailable', amount: row.amount, currency: 'EGP', attempt: row.attempt,
    settlementOption: row.method === 'NEXT_INSTALLMENT' ? 'Next Installment' : ['WALLET', 'GATEWAY'].includes(row.method) ? 'Immediate Payment' : 'Unknown',
    paymentMethod: METHODS[row.method] || 'Unknown', status: row.status, statusLabel: STATUS_LABELS[row.status] || 'Unknown',
    date: ['FAILED', 'CANCELLED', 'REFUNDED'].includes(row.status) ? row.reversedAt || row.updatedAt || row.createdAt : row.paidAt || row.confirmedAt || row.createdAt,
    installmentLabel: row.installmentLabel || null, installmentDeadline: row.installmentDeadline || null,
    failureReason: row.failureReason || null,
  })), total, page, pages, pageSize: FINANCIAL_HISTORY_PAGE_SIZE };
}
