import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, History, LoaderCircle, RefreshCw } from 'lucide-react';
import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import DataTable from '../components/ui/DataTable.jsx';
import { getMyExtraHoursFinancialHistory } from './api.js';
import { ApiErrorPanel, DisplayStatusPill, ExtraHoursHistoryModal, fullDate, fullDateTime, money } from './ExtraHoursHistory.jsx';

export default function ExtraHoursFinancialHistory({ onBack, initialRequestId = null }) {
  const [data, setData] = useState(null), [error, setError] = useState(null), [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1), [attempt, setAttempt] = useState(0), [requestId, setRequestId] = useState(initialRequestId);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    getMyExtraHoursFinancialHistory(page, controller.signal).then(result => { if (!controller.signal.aborted) { setData(result); setPage(result.page); } })
      .catch(failure => { if (!controller.signal.aborted) setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, attempt]);
  return <WorkspacePage title="Extra-hours financial history" onBack={onBack}>
    <section className="directory-section" aria-labelledby="extra-hours-financial-title" aria-busy={loading}>
      <div className="section-heading"><div><div className="eyebrow">MY ACADEMIC RECORD</div><h2 id="extra-hours-financial-title">Extra-hours financial history</h2><p>Your payments, payment attempts and charges deferred to an installment. An outstanding deferred charge has not been paid.</p></div>
        <button type="button" className="subtle-button" disabled={loading} onClick={() => setAttempt(value => value + 1)}><RefreshCw size={14}/>Refresh</button>
      </div>
      <ApiErrorPanel error={error} onRetry={() => setAttempt(value => value + 1)}/>
      {loading ? <div className="empty-state" role="status"><LoaderCircle size={20}/><b>Loading your financial history…</b></div> : !error && data && <div className="directory-panel">
        {!data.records.length ? <div className="empty-state"><History size={22}/><b>No extra-hours financial records yet</b><span>Payment attempts and confirmed deferred charges will appear here when you use those options.</span></div> : <>
          <div className="student-table-wrap"><DataTable className="student-table" pageSize={data.pageSize}>
            <thead><tr><th>DATE / TERM</th><th>REFERENCE / REQUEST</th><th>AMOUNT</th><th>SETTLEMENT OPTION</th><th>STATUS</th><th>DETAILS</th></tr></thead>
            <tbody>{data.records.map(record => <tr key={record.id}>
              <td>{fullDateTime(record.date)}<div className="table-muted">{record.term}</div></td>
              <td><b>{record.reference}</b><div className="table-muted">Request: {record.requestId} · Attempt {record.attempt}</div></td>
              <td>{money(record.amount, record.currency)}</td>
              <td>{record.settlementOption}<div className="table-muted">{record.paymentMethod}</div></td>
              <td><DisplayStatusPill status={record.statusLabel}/></td>
              <td>{record.installmentLabel && <p>{record.installmentLabel} · due {fullDate(record.installmentDeadline)}</p>}{record.failureReason && <p className="eh-note">{record.failureReason}</p>}<button type="button" className="text-button" onClick={() => setRequestId(record.requestId)}>Request history</button></td>
            </tr>)}</tbody>
          </DataTable></div>
          <nav className="data-pagination" aria-label="Financial history pages"><span>{data.total} records · Page {data.page} of {data.pages}</span><button type="button" className="icon-button" aria-label="Previous financial history page" disabled={loading || data.page <= 1} onClick={() => setPage(data.page - 1)}><ChevronLeft size={17}/></button><button type="button" className="icon-button" aria-label="Next financial history page" disabled={loading || data.page >= data.pages} onClick={() => setPage(data.page + 1)}><ChevronRight size={17}/></button></nav>
        </>}
      </div>}
    </section>
    {requestId && <ExtraHoursHistoryModal requestId={requestId} onClose={() => setRequestId(null)}/>}
  </WorkspacePage>;
}
