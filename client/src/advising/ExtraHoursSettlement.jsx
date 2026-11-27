import WorkspacePage from '../components/ui/WorkspacePage.jsx';
import './extra-hours-student-pages.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CalendarClock,
  CreditCard,
  Info,
  LoaderCircle,
  Printer,
  Wallet,
  X,
} from 'lucide-react';
import {
  cancelExtraHoursGatewayPayment,
  confirmExtraHoursDeferral,
  getExtraHoursGatewayResult,
  getExtraHoursReceipt,
  getExtraHoursSettlement,
  payExtraHoursWithWallet,
  retryExtraHoursGatewayPayment,
  saveExtraHoursSettlementChoice,
  startExtraHoursGatewayPayment,
} from './api.js';
import { ApiErrorPanel, DisplayStatusPill, fullDate, fullDateTime, money } from './ExtraHoursHistory.jsx';
import './extraHoursRequests.css';

const STEPS = ['Choose option', 'Payment details', 'Confirm'];

// Card entry only ever happens on the provider's hosted page; the client just follows the checkout URL.
const redirectToCheckout = (url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    const error = new Error('The payment page address was not valid.');
    error.hint = 'Retry in a moment; if it keeps happening, pay from your wallet or add the amount to the next installment.';
    throw error;
  }
  window.location.assign(url);
};

function Toast({ toast }) {
  if (!toast) return null;
  return (
    <div className={`extra-hours-toast toast-${toast.type}`} role="status">
      {toast.type === 'success' ? <Check size={14} /> : <AlertCircle size={14} />}
      <span>{toast.message}</span>
    </div>
  );
}

function useToast() {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = useCallback((message, type = 'success') => {
    setToast({ message, type });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);
  return [toast, show];
}

function ItemizedTable({ items = [], total, currency }) {
  return (
    <table className="extra-hours-table">
      <thead><tr><th>Course</th><th>Hours</th><th>Price / hour</th><th>Subtotal</th></tr></thead>
      <tbody>
        {items.map((item, index) => (
          <tr key={`${item.courseCode}-${index}`}>
            <td><b>{item.courseCode}</b>{item.courseName && <div className="eh-sub">{item.courseName}</div>}</td>
            <td>{item.creditHours} h</td>
            <td>{money(item.pricePerHour, currency)}</td>
            <td><b>{money(item.subtotal, currency)}</b></td>
          </tr>
        ))}
        <tr className="total-row">
          <td colSpan={3}>Total</td>
          <td className="extra-hours-cost">{money(total, currency)}</td>
        </tr>
      </tbody>
    </table>
  );
}

function StepIndicator({ step }) {
  return (
    <ol className="eh-steps" aria-label="Settlement steps">
      {STEPS.map((label, index) => (
        <li key={label} className={index + 1 === step ? 'current' : index + 1 < step ? 'done' : ''} aria-current={index + 1 === step ? 'step' : undefined}>
          <span>{index + 1 < step ? <Check size={11} /> : index + 1}</span>{label}
        </li>
      ))}
    </ol>
  );
}

// ------------------------------------------------------------------ Settlement dialog (Req 90-94)

export function ExtraHoursSettlementModal({ request, onClose, onChanged, onViewReceipt }) {
  const requestId = request.id || request._id;
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [step, setStep] = useState(1);
  const [choice, setChoice] = useState(null); // 'PAY_NOW' | 'DEFER'
  const [savedChoice, setSavedChoice] = useState(null);
  const [method, setMethod] = useState(null); // 'WALLET' | 'GATEWAY'
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState(null);
  const [toast, showToast] = useToast();
  const busyRef = useRef('');

  const load = useCallback(async (signal) => {
    try {
      setLoadError(null);
      const data = await getExtraHoursSettlement(requestId, signal);
      setInfo(data);
      setChoice((current) => current || data.choice || null);
      setSavedChoice((current) => current || data.choice || null);
    } catch (failure) {
      if (failure.name !== 'AbortError') setLoadError(failure);
    }
  }, [requestId]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const close = useCallback(() => { if (!busyRef.current) onClose(); }, [onClose]);
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [close]);

  // One action at a time: prevents double payments from repeated clicks.
  const run = async (name, work) => {
    if (busyRef.current) return null;
    busyRef.current = name;
    setBusy(name);
    setActionError(null);
    try {
      return await work();
    } catch (failure) {
      setActionError({ failure, retry: () => run(name, work) });
      return null;
    } finally {
      busyRef.current = '';
      setBusy('');
    }
  };

  const total = info?.totalCost ?? request.totalCost;
  const currency = info?.currency || 'EGP';
  const walletEnough = typeof info?.walletBalance === 'number' && info.walletBalance >= total;
  const next = info?.nextInstallment || null;
  const items = request.itemizedCost || request.courses || [];
  const blocked = info && info.activationPossible === false;

  const pickOption = async (option) => {
    setChoice(option);
    setMethod(null);
    const saved = await run('choice', () => saveExtraHoursSettlementChoice(requestId, option));
    if (saved) {
      setSavedChoice(option);
      setInfo((current) => (current ? { ...current, nextInstallment: saved.nextInstallment ?? current.nextInstallment, choice: option } : current));
    } else {
      setSavedChoice(null);
    }
  };

  const goNext = () => { setActionError(null); setStep((value) => Math.min(3, value + 1)); };
  const goBack = () => { setActionError(null); setStep((value) => Math.max(1, value - 1)); };

  const confirm = () => run('confirm', async () => {
    if (choice === 'DEFER') {
      const res = await confirmExtraHoursDeferral(requestId);
      setDone({ kind: 'DEFERRED', next: res.nextInstallment || next });
      showToast('Added to your next installment. Your extra hours are now active.');
    } else if (method === 'WALLET') {
      const res = await payExtraHoursWithWallet(requestId);
      setDone({ kind: 'PAID', balance: res.balance });
      showToast('Payment taken from your wallet. Your extra hours are now active.');
    } else {
      const res = await startExtraHoursGatewayPayment(requestId);
      setDone({ kind: 'REDIRECT' });
      redirectToCheckout(res.checkoutUrl);
      return;
    }
    onChanged?.();
  });

  const checkStatus = () => run('status', async () => {
    const res = await getExtraHoursGatewayResult(requestId, info.openAttemptId, '');
    await load();
    onChanged?.();
    showToast(res.status === 'SUCCEEDED' ? 'Payment confirmed.' : `Payment status: ${String(res.status).toLowerCase()}.`, res.status === 'FAILED' ? 'error' : 'success');
  });

  const cancelPayment = () => {
    if (!window.confirm('Cancel this payment attempt? You can start a new one afterwards.')) return null;
    return run('cancel', async () => {
      await cancelExtraHoursGatewayPayment(requestId, info.openAttemptId);
      await load();
      onChanged?.();
      showToast('Payment attempt cancelled. Nothing was charged.');
    });
  };

  const alreadySettled = info && ['Paid', 'Deferred to Next Installment'].includes(info.displayStatus) && !done;
  const confirmDisabled = Boolean(busy) || blocked || info?.paymentInProgress || (choice === 'PAY_NOW' ? !method : !next);
  const nextDisabled = Boolean(busy) || (step === 1 && savedChoice !== choice) || (step === 2 && (choice === 'PAY_NOW' ? !method : !next));

  return (
    <WorkspacePage title="Settle extra hours" pageClassName="extra-hours-student-page extra-hours-settlement-page" onBack={close}>
      <div className="extra-hours-modal" role="region"  aria-labelledby="eh-settle-title" onClick={(e) => e.stopPropagation()}>
        <div className="extra-hours-modal-head">
          <div>
            <div className="eyebrow">EXTRA CREDIT HOURS · SETTLEMENT</div>
            <h3 id="eh-settle-title">Settle +{request.requestedHours} extra hours</h3>
            <p className="eh-sub">Total due: <b>{money(total, currency)}</b>{info?.displayStatus && <> · <DisplayStatusPill status={info.displayStatus} /></>}</p>
          </div>
          <button type="button" className="extra-hours-modal-close" onClick={close} disabled={Boolean(busy)} aria-label="Cancel and close"><X size={17} /></button>
        </div>

        <div className="extra-hours-modal-body" aria-busy={Boolean(busy)}>
          {!info && !loadError && <div className="empty-state" role="status"><LoaderCircle size={20} /><b>Loading your payment options…</b></div>}
          <ApiErrorPanel error={loadError} title="Could not load the payment options" onRetry={() => load()} />

          {info && done?.kind === 'REDIRECT' && (
            <div className="empty-state" role="status"><LoaderCircle size={20} /><b>Taking you to the secure payment page…</b><span>Enter your card details there. You will be brought back here afterwards.</span></div>
          )}

          {info && done && done.kind !== 'REDIRECT' && (
            <div className="eh-result success" role="status">
              <b><Check size={15} /> {done.kind === 'PAID' ? 'Payment complete' : 'Added to your next installment'}</b>
              {done.kind === 'PAID' ? (
                <span>{money(total, currency)} was paid{typeof done.balance === 'number' ? ` from your wallet. New balance: ${money(done.balance, currency)}` : ''}. Your receipt is ready.</span>
              ) : (
                <span>{money(total, currency)} will be added to {done.next?.label || 'your next installment'}{done.next?.deadline ? `, due ${fullDate(done.next.deadline)}` : ''}. No payment has been taken yet.</span>
              )}
            </div>
          )}

          {alreadySettled && (
            <div className="eh-result success" role="status">
              <b><Check size={15} /> This request is already settled</b>
              <span>Current status: {info.displayStatus}. You can open the {info.displayStatus === 'Paid' ? 'receipt' : 'deferred-payment confirmation'} or the history from the request card.</span>
            </div>
          )}

          {info && !done && !alreadySettled && (
            <>
              <StepIndicator step={step} />

              {info.paymentReceivedActivationPending && (
                <div className="eh-result warn" role="status">
                  <b><Info size={14} /> Payment received — activation pending</b>
                  <span>Your payment is safe. Your extra hours will activate as soon as your Advisor reopens the schedule. Do not pay again.</span>
                </div>
              )}

              {info.paymentInProgress && (
                <div className="eh-result warn" role="status">
                  <b><Info size={14} /> A card payment is still in progress</b>
                  <span>Finish it on the payment page, check its status, or cancel it before trying another method. You will not be charged twice.</span>
                  <div className="extra-hours-actions">
                    <button type="button" className="subtle-button" disabled={Boolean(busy)} onClick={checkStatus}>{busy === 'status' ? 'Checking…' : 'Check payment status'}</button>
                    <button type="button" className="danger-button" disabled={Boolean(busy)} onClick={cancelPayment}>{busy === 'cancel' ? 'Cancelling…' : 'Cancel this payment'}</button>
                  </div>
                </div>
              )}

              {blocked && (
                <div className="api-error" role="alert">
                  <b>{info.reason || 'Your extra hours cannot be activated right now.'}</b>
                  <span>{info.hint || 'Ask your Advisor to reopen your schedule, then come back and settle.'}</span>
                </div>
              )}

              {step === 1 && (
                <fieldset className="eh-fieldset">
                  <legend>How would you like to settle {money(total, currency)}?</legend>
                  <p className="eh-sub"><Info size={12} /> Choosing an option confirms nothing. You can change it, go back, or leave at any time before the final step.</p>
                  <label className={`eh-option ${choice === 'PAY_NOW' ? 'selected' : ''}`}>
                    <input type="radio" name="settle-option" checked={choice === 'PAY_NOW'} disabled={Boolean(busy)} onChange={() => pickOption('PAY_NOW')} />
                    <span><b><Wallet size={14} /> Pay now</b><small>Pay the full amount immediately from your wallet or by card.</small></span>
                  </label>
                  <label className={`eh-option ${choice === 'DEFER' ? 'selected' : ''}`}>
                    <input type="radio" name="settle-option" checked={choice === 'DEFER'} disabled={Boolean(busy)} onChange={() => pickOption('DEFER')} />
                    <span><b><CalendarClock size={14} /> Add to next installment</b><small>Nothing is paid today; the amount is added to your next tuition installment.</small></span>
                  </label>
                  {busy === 'choice' && <span className="eh-sub" role="status"><LoaderCircle size={12} /> Saving your choice…</span>}
                </fieldset>
              )}

              {step === 2 && choice === 'PAY_NOW' && (
                <fieldset className="eh-fieldset">
                  <legend>Choose a payment method</legend>
                  <label className={`eh-option ${method === 'WALLET' ? 'selected' : ''} ${walletEnough ? '' : 'disabled'}`}>
                    <input type="radio" name="settle-method" disabled={!walletEnough} checked={method === 'WALLET'} onChange={() => setMethod('WALLET')} />
                    <span>
                      <b><Wallet size={14} /> Wallet</b>
                      <small>Current balance: <b>{money(info.walletBalance, currency)}</b></small>
                      {!walletEnough && <small className="eh-why">Your balance is {money(Math.max(0, total - (info.walletBalance || 0)), currency)} short of the total. Use the gateway or defer instead.</small>}
                    </span>
                  </label>
                  <label className={`eh-option ${method === 'GATEWAY' ? 'selected' : ''} ${info.gatewayAvailable ? '' : 'disabled'}`}>
                    <input type="radio" name="settle-method" disabled={!info.gatewayAvailable} checked={method === 'GATEWAY'} onChange={() => setMethod('GATEWAY')} />
                    <span>
                      <b><CreditCard size={14} /> Card via Paymob</b>
                      <small>You will be redirected to Paymob’s secure page to enter your card details. They are never shown or stored here.</small>
                      {!info.gatewayAvailable && <small className="eh-why">Card payment is unavailable at the moment. Pay from your wallet or add the amount to your next installment.</small>}
                    </span>
                  </label>
                  {!walletEnough && !info.gatewayAvailable && (
                    <button type="button" className="text-button" onClick={() => { setStep(1); pickOption('DEFER'); }}>Add to next installment instead</button>
                  )}
                </fieldset>
              )}

              {step === 2 && choice === 'DEFER' && (
                <div className="eh-fieldset">
                  <div className="drawer-section-title">DEFERRED TO</div>
                  {next ? (
                    <div className="eh-installment">
                      <b>{next.label}</b>
                      <span>Due {fullDate(next.deadline)}</span>
                      <small>{money(total, currency)} will be added to this installment. No payment is taken today.</small>
                    </div>
                  ) : (
                    <div className="api-error" role="alert">
                      <b>There is no upcoming installment to add this amount to.</b>
                      <span>Go back and choose “Pay now” instead.</span>
                      <button type="button" className="text-button" onClick={() => { setStep(1); pickOption('PAY_NOW'); }}>Pay now instead</button>
                    </div>
                  )}
                </div>
              )}

              {step === 3 && (
                <div className="eh-fieldset">
                  <div className="drawer-section-title">REVIEW AND CONFIRM</div>
                  <ItemizedTable items={items} total={total} currency={currency} />
                  <div className="extra-hours-eligibility-box">
                    {choice === 'DEFER' ? (
                      <span>Add {money(total, currency)} to <b>{next?.label}</b>, due {fullDate(next?.deadline)}. No payment is taken today.</span>
                    ) : method === 'WALLET' ? (
                      <span>Pay <b>{money(total, currency)}</b> from your wallet (balance {money(info.walletBalance, currency)}).</span>
                    ) : (
                      <span>Pay <b>{money(total, currency)}</b> by card. You will be redirected to Paymob’s secure page.</span>
                    )}
                  </div>
                </div>
              )}

              {actionError && (
                <ApiErrorPanel error={actionError.failure} onRetry={actionError.retry} />
              )}
            </>
          )}
        </div>

        <div className="extra-hours-modal-footer">
          {info && !done && !alreadySettled ? (
            <>
              <button type="button" className="subtle-button" onClick={close} disabled={Boolean(busy)}>Cancel</button>
              {step > 1 && <button type="button" className="subtle-button" onClick={goBack} disabled={Boolean(busy)}><ArrowLeft size={13} /> Back</button>}
              {step < 3 ? (
                <button type="button" className="btn-primary" onClick={goNext} disabled={nextDisabled}>Continue <ArrowRight size={13} /></button>
              ) : (
                <button type="button" className="btn-primary" onClick={confirm} disabled={confirmDisabled}>
                  {busy === 'confirm' ? 'Working…' : choice === 'DEFER' ? 'Confirm — add to next installment' : method === 'WALLET' ? `Confirm — pay ${money(total, currency)} from wallet` : 'Confirm — continue to card payment'}
                </button>
              )}
            </>
          ) : (
            <>
              {done?.kind === 'PAID' && <button type="button" className="btn-primary" onClick={() => { onClose(); onViewReceipt?.(requestId, 'Paid'); }}>View receipt</button>}
              {done?.kind === 'DEFERRED' && <button type="button" className="btn-primary" onClick={() => { onClose(); onViewReceipt?.(requestId, 'Deferred'); }}>View deferred-payment confirmation</button>}
              {alreadySettled && <button type="button" className="btn-primary" onClick={() => { onClose(); onViewReceipt?.(requestId, info.displayStatus); }}>{info.displayStatus === 'Paid' ? 'View receipt' : 'View deferred-payment confirmation'}</button>}
              <button type="button" className="subtle-button" onClick={close} disabled={done?.kind === 'REDIRECT'}>Close</button>
            </>
          )}
        </div>
      </div>
      <Toast toast={toast} />
    </WorkspacePage>
  );
}

// ------------------------------------------------------------------ Receipt / confirmation (Req 94)

export function ExtraHoursReceiptModal({ requestId, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    getExtraHoursReceipt(requestId, controller.signal)
      .then(setData)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); });
    return () => controller.abort();
  }, [requestId, attempt]);

  // Lets the print stylesheet show only the document (same idea as the transcript print in Req 56).
  useEffect(() => {
    document.documentElement.classList.add('receipt-print-root');
    return () => document.documentElement.classList.remove('receipt-print-root');
  }, []);
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const deferred = data?.kind === 'DEFERRED_CONFIRMATION';
  const title = deferred ? 'Deferred-payment confirmation' : 'Payment receipt';
  const currency = data?.currency || 'EGP';

  // Portalled to <body> so the print rules of the surrounding (print-hidden) requests card do not hide it.
  return createPortal(
    <WorkspacePage title="Payment receipt" onBack={onClose}>
      <div className="extra-hours-modal receipt-printable" aria-labelledby="eh-receipt-title" onClick={(e) => e.stopPropagation()}>
        <div className="extra-hours-modal-head">
          <div>
            <div className="eyebrow">GERMAN UNIVERSITY IN CAIRO · EXTRA CREDIT HOURS</div>
            <h3 id="eh-receipt-title">{data ? title : 'Loading document…'}</h3>
          </div>
          <button type="button" className="extra-hours-modal-close print-hide" onClick={onClose} aria-label="Close"><X size={17} /></button>
        </div>
        <div className="extra-hours-modal-body">
          {!data && !error && <div className="empty-state print-hide" role="status"><LoaderCircle size={20} /><b>Loading…</b></div>}
          {error && (
            <div className="print-hide">
              <ApiErrorPanel error={error} title={error.code === 'RECEIPT_NOT_AVAILABLE' ? 'No receipt is available yet' : 'Could not load the document'} onRetry={error.code === 'RECEIPT_NOT_AVAILABLE' ? null : () => setAttempt((n) => n + 1)} />
            </div>
          )}
          {data && (
            <>
              <div className="detail-grid eh-doc-grid">
                <div><small>STUDENT</small><b>{data.student?.fullName || '—'}{data.student?.studentId ? ` · ${data.student.studentId}` : ''}</b></div>
                {deferred ? (
                  <>
                    <div><small>REFERENCE</small><b>{data.reference || '—'}</b></div>
                    <div><small>INSTALLMENT</small><b>{data.installment?.label || '—'}</b></div>
                    <div><small>INSTALLMENT DEADLINE</small><b>{fullDate(data.installment?.deadline)}</b></div>
                    <div><small>AMOUNT DUE</small><b>{money(data.amountDue, currency)}</b></div>
                    <div><small>CONFIRMED ON</small><b>{fullDateTime(data.confirmedAt)}</b></div>
                  </>
                ) : (
                  <>
                    <div><small>RECEIPT NUMBER</small><b>{data.receiptNumber || '—'}</b></div>
                    <div><small>PAYMENT METHOD</small><b>{data.methodLabel || data.method || '—'}</b></div>
                    <div><small>TRANSACTION REFERENCE</small><b>{data.transactionReference || '—'}</b></div>
                    <div><small>AMOUNT PAID</small><b>{money(data.amount, currency)}</b></div>
                    <div><small>PAID ON</small><b>{fullDateTime(data.paidAt)}</b></div>
                  </>
                )}
              </div>

              {deferred && (
                <div className="extra-hours-eligibility-box">
                  <b><Info size={14} /> No payment has been taken yet</b>
                  <span>
                    This is not a receipt. {money(data.amountDue, currency)} will be added to {data.installment?.label || 'your next installment'}
                    {data.installment?.deadline ? ` and is due by ${fullDate(data.installment.deadline)}` : ''}.
                  </span>
                </div>
              )}

              <div>
                <div className="drawer-section-title" style={{ marginBottom: 8 }}>ITEMIZED COST</div>
                <ItemizedTable items={data.itemizedCost || []} total={data.totalCost} currency={currency} />
              </div>
            </>
          )}
        </div>
        <div className="extra-hours-modal-footer print-hide">
          <button type="button" className="subtle-button" onClick={onClose}>Close</button>
          {data && <button type="button" className="btn-primary" onClick={() => window.print()}><Printer size={13} /> Print / Save as PDF</button>}
        </div>
      </div>
    </WorkspacePage>,
    document.body
  );
}

// ------------------------------------------------------------------ Gateway return (Req 92-93)

const readReturnParams = () => {
  const search = window.location.search;
  const query = new URLSearchParams(search);
  return { search, requestId: query.get('settleRequest'), attemptId: query.get('attempt') };
};
export const hasSettlementReturn = () => {
  const { requestId, attemptId } = readReturnParams();
  return Boolean(requestId && attemptId);
};

// Opened by App.jsx when the payment provider sends the browser back with ?settleRequest=…&attempt=….
export function ExtraHoursPaymentReturn({ onClose }) {
  const [params] = useState(readReturnParams);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [receiptOpen, setReceiptOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError(null);
    getExtraHoursGatewayResult(params.requestId, params.attemptId, params.search, controller.signal)
      .then(setResult)
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure); })
      .finally(() => {
        if (controller.signal.aborted) return;
        // The provider's parameters are single-use: remove them so a refresh does not replay the callback.
        try { window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`); } catch { /* ignore */ }
      });
    return () => controller.abort();
  }, [params, attempt]);

  const retryPayment = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await retryExtraHoursGatewayPayment(params.requestId);
      redirectToCheckout(res.checkoutUrl);
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };

  const status = result?.status;
  const reason = result?.failureReason ? String(result.failureReason).slice(0, 300) : '';

  return (
    <WorkspacePage title="Payment result" onBack={onClose}>
      <div className="extra-hours-modal"  aria-labelledby="eh-return-title">
        <div className="extra-hours-modal-head">
          <div>
            <div className="eyebrow">EXTRA CREDIT HOURS · CARD PAYMENT</div>
            <h3 id="eh-return-title">Payment result</h3>
          </div>
        </div>
        <div className="extra-hours-modal-body" aria-busy={!result && !error}>
          {!result && !error && <div className="empty-state" role="status"><LoaderCircle size={20} /><b>Checking your payment…</b><span>This only takes a moment. Please do not pay again.</span></div>}

          {error?.code === 'PAID_ACTIVATION_PENDING' && (
            <div className="eh-result warn" role="status">
              <b><Info size={14} /> {error.message}</b>
              <span>{error.hint}</span>
            </div>
          )}
          {error && error.code !== 'PAID_ACTIVATION_PENDING' && (
            <ApiErrorPanel error={error} title="We could not confirm this payment" onRetry={params.attemptId && !busy ? () => setAttempt((n) => n + 1) : null} />
          )}

          {result && status === 'SUCCEEDED' && (
            <div className="eh-result success" role="status">
              <b><Check size={15} /> Payment successful</b>
              <span>{result.activationPending
                ? 'Your payment was received. Your extra hours will activate once your Advisor reopens the schedule. Do not pay again.'
                : 'Your payment was received and your extra hours are now active.'}</span>
            </div>
          )}
          {result && status === 'PENDING' && (
            <div className="eh-result warn" role="status">
              <b><Info size={14} /> Your payment is still being processed</b>
              <span>Wait a few seconds and check again. Do not pay a second time.</span>
            </div>
          )}
          {result && (status === 'FAILED' || status === 'CANCELLED') && (
            <div className="api-error" role="alert">
              <b>{status === 'FAILED' ? 'Payment failed' : 'Payment cancelled'}</b>
              <span>
                {status === 'FAILED' ? 'Nothing was charged to your card.' : 'You cancelled the payment, so nothing was charged.'}
                {reason ? ` Reason: ${reason}.` : ''}
                {result.retryAllowed !== false ? ' You can try again, or go back and pay from your wallet or defer to the next installment.' : ' Go back to your requests to choose another option.'}
              </span>
            </div>
          )}
        </div>
        <div className="extra-hours-modal-footer">
          {result && status === 'PENDING' && <button type="button" className="subtle-button" onClick={() => setAttempt((n) => n + 1)}>Check again</button>}
          {result && (status === 'FAILED' || status === 'CANCELLED') && result.retryAllowed !== false && (
            <button type="button" className="btn-primary" onClick={retryPayment} disabled={busy}>{busy ? 'Opening payment page…' : 'Retry payment'}</button>
          )}
          {result && status === 'SUCCEEDED' && <button type="button" className="subtle-button" onClick={() => setReceiptOpen(true)}>View receipt</button>}
          <button type="button" className="btn-primary" onClick={onClose} disabled={busy}>Back to my requests</button>
        </div>
      </div>
      {receiptOpen && <ExtraHoursReceiptModal requestId={params.requestId} onClose={() => setReceiptOpen(false)} />}
    </WorkspacePage>
  );
}

export default ExtraHoursSettlementModal;
