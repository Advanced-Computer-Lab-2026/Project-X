import { getStudentFinancialHistory } from '../services/extraHoursFinancialHistory.js';

export async function getMyExtraHoursFinancialHistory(req, res) {
  res.set('Cache-Control', 'no-store');
  try {
    const result = await getStudentFinancialHistory(req.auth.id, req.query.page);
    if (result.status) return res.status(result.status).json({ success: false, error: { code: result.code, message: result.message, hint: result.hint } });
    return res.json({ success: true, data: result });
  } catch {
    return res.status(500).json({ success: false, error: { code: 'FINANCIAL_HISTORY_UNAVAILABLE', message: 'Your extra-hours financial history could not be loaded.', hint: 'Retry in a moment. If this continues, ask Student Affairs to check the connection.' } });
  }
}
