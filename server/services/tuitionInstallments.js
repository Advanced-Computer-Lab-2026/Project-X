import TuitionInstallment from '../models/TuitionInstallment.js';

export {
  validateInstallmentDates, buildInstallmentsForYear, academicYearOf, defaultAcademicYears, InstallmentValidationError,
} from './installmentDates.js';

// Req 92: "next installment" = the earliest installment whose deadline is still in the future. Whether earlier
// installments were paid is irrelevant. `now` is a parameter so tests control the clock. Returns null when none is
// configured; the caller decides how to report that (never pick or create one silently).
export async function findNextInstallment(now = new Date(), { session = null } = {}) {
  let query = TuitionInstallment.findOne({ deadline: { $gt: now } }).sort({ deadline: 1 });
  if (session) query = query.session(session);
  return (await query.lean()) || null;
}

export const installmentPreview = (installment) => (installment
  ? { label: installment.label, deadline: installment.deadline }
  : null);
