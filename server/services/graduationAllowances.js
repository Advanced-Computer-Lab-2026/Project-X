import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { normalizeCode } from './advisingAllowance.js';

// FR91/92 atomically set Settled/Deferred and settledAt with course activation.
export async function readActivatedGraduationAllowances(student, calendar, { requests = ExtraHoursRequest, session = null } = {}) {
  const terms = [...new Set(calendar.map(term => term._id && String(term._id)).filter(Boolean))];
  const allowances = new Map(terms.map(termId => [termId, { termId, verified: true, extraHours: 0, grants: [] }]));
  try {
    let query = requests.find({ student: student._id, academicTerm: { $in: terms }, coordinatorDecision: 'Approved', settlementStatus: { $in: ['Settled', 'Deferred'] } })
      .select('_id student academicTerm coordinatorDecision settlementStatus settledAt requestedHours courses');
    if (session) query = query.session(session);
    const rows = await query.lean();
    const seen = new Set();
    for (const row of rows) {
      const target = allowances.get(String(row.academicTerm));
      if (!target || String(row.student) !== String(student._id) || row.coordinatorDecision !== 'Approved' || !['Settled', 'Deferred'].includes(row.settlementStatus)) continue;
      if (seen.has(String(row._id))) continue;
      seen.add(String(row._id));
      const codes = (row.courses || []).map(item => normalizeCode(item.courseCode));
      const total = (row.courses || []).reduce((sum, item) => sum + (Number.isFinite(item.creditHours) && item.creditHours > 0 ? item.creditHours : NaN), 0);
      const grantedCodes = new Set(target.grants.flatMap(grant => grant.courseCodes));
      if (!row._id || !row.settledAt || !Number.isFinite(new Date(row.settledAt).getTime()) || !Number.isFinite(row.requestedHours) || row.requestedHours <= 0 || total !== row.requestedHours || !codes.length || codes.some(code => !code || grantedCodes.has(code)) || new Set(codes).size !== codes.length) {
        target.verified = false;
        continue;
      }
      target.extraHours += row.requestedHours;
      target.grants.push({ requestId: String(row._id), extraHours: row.requestedHours, courseCodes: codes });
    }
    return [...allowances.values()];
  } catch {
    // Unknown is distinct from a successful lookup confirming zero activated hours.
    return terms.map(termId => ({ termId, verified: false, extraHours: 0, grants: [] }));
  }
}
