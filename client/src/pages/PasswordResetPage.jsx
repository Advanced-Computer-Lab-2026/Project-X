import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import { api } from '../api.js';

export default function PasswordResetPage({ onBack }) {
  const [stage, setStage] = useState('request');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [visible, setVisible] = useState(false);
  const [passwordLengthMet, setPasswordLengthMet] = useState(false);
  const passwordRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const titleRef = useRef(null), codeRef = useRef(null);
  const step = stage === 'request' ? 0 : stage === 'confirm' ? 1 : 2;
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));
  useEffect(() => {
    if (!resendAt) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAt]);
  useEffect(() => {
    titleRef.current?.focus();
    setPasswordLengthMet(false);
    setVisible(false);
    if (stage !== 'password') return undefined;
    // Some password managers fill the DOM without dispatching input events.
    const sync = () => setPasswordLengthMet((passwordRef.current?.value.length || 0) >= 12);
    const timer = setInterval(sync, 250);
    return () => clearInterval(timer);
  }, [stage]);

  async function sendCode(event) {
    event?.preventDefault();
    if (busy) return;
    if (Date.now() < resendAt) { setError(`Wait ${Math.ceil((resendAt - Date.now()) / 1000)} seconds before requesting another code.`); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const { data } = await api.post('/auth/password-reset/request', { email });
      setEmail(email.trim().toLowerCase()); setOtp(''); setVerificationToken(''); setVisible(false);
      setResendAt(Date.now() + 60000); setNow(Date.now()); setMessage(data.message); setStage('confirm');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function continueToPassword(event) {
    event.preventDefault();
    if (!/^[0-9]{6}$/.test(otp)) { setError('Enter the six-digit code from your email.'); return; }
    if (busy) return;
    setBusy(true); setError('');
    try {
      const { data } = await api.post('/auth/password-reset/verify', { email, otp });
      setVerificationToken(data.verificationToken); setStage('password');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function confirm(event) {
    event.preventDefault();
    if (busy) return;
    // Browser password generation can update the DOM without a React change event.
    // Read the actual fields before changing busy state or sending the request.
    const fields = new FormData(event.currentTarget);
    const newPassword = String(fields.get('newPassword') || '');
    const confirmation = String(fields.get('confirmPassword') || '');
    if (newPassword.length < 12 || new TextEncoder().encode(newPassword).length > 72) { setError('Use at least 12 characters. Try a shorter passphrase if it exceeds the password limit.'); return; }
    if (newPassword !== confirmation) { setError('Your passwords don’t match. Enter the same password in both fields.'); return; }
    setBusy(true); setError('');
    try {
      const { data } = await api.post('/auth/password-reset/confirm', { email, otp, verificationToken, newPassword });
      setOtp(''); setVerificationToken(''); setVisible(false); setMessage(data.message); setStage('success');
    } catch (failure) {
      setError(failure.message);
      if (failure.status === 400 && /reset code/i.test(failure.message)) {
        setVerificationToken(''); setVisible(false); setStage('confirm');
      }
    }
    finally { setBusy(false); }
  }
  const titles = { request: 'Forgot your password?', confirm: 'Check your inbox.', password: 'Create a new password.', success: 'You’re all set.' };
  function changeEmail() { setStage('request'); setOtp(''); setVerificationToken(''); setVisible(false); setError(''); setMessage(''); }
  return <AuthLayout>
    <section className="identity-card reset-card" aria-labelledby="reset-title">
      {stage !== 'success' && <button type="button" className="reset-back" disabled={busy} onClick={onBack}><ArrowLeft size={15}/>Back to login</button>}
      <span className={`identity-icon ${stage === 'success' ? 'reset-success-icon' : ''}`}>{stage === 'success' ? <CheckCircle2 size={28}/> : stage === 'request' ? <Mail size={23}/> : stage === 'confirm' ? <ShieldCheck size={23}/> : <LockKeyhole size={23}/>}</span>
      <div className="reset-kicker">{stage === 'success' ? 'PASSWORD UPDATED' : `STEP 0${step + 1} OF 03`}</div>
      <h2 id="reset-title" ref={titleRef} tabIndex={-1}>{titles[stage]}</h2>
      {stage === 'success' ? <>
        <p className="identity-description" role="status">{message}</p><p className="reset-help">Sign in with your new password to continue.</p>
        <button className="btn-primary identity-submit" type="button" onClick={onBack}>Back to login<ArrowRight size={16}/></button>
      </> : <>
        <p className="identity-description">{stage === 'request' ? 'Enter the email associated with your GUC account. We’ll help you reset your password.' : stage === 'confirm' ? 'If your account is eligible, a six-digit reset code will arrive at:' : 'Enter your new password.'}</p>
        {stage !== 'request' && <div className="reset-recipient"><Mail size={15}/><span>{email}</span><button type="button" onClick={changeEmail} disabled={busy}>Change</button></div>}
        <form key={stage} onSubmit={stage === 'request' ? sendCode : stage === 'confirm' ? continueToPassword : confirm} aria-busy={busy}>
          {stage === 'request' ? <>
            <label className="field-label" htmlFor="reset-email">GUC email</label>
            <div className="email-input"><Mail size={17}/><input id="reset-email" name="email" type="email" autoComplete="username" maxLength={254} required value={email} onChange={(event) => { setEmail(event.target.value); setError(''); }} placeholder="you@student.guc.edu.eg" disabled={busy}/></div>
            <p className="reset-help">Use the email you normally sign in with.</p>
          </> : stage === 'confirm' ? <>
            <label className="field-label" htmlFor="reset-otp">Six-digit code</label>
            <div className="reset-code-wrap" onClick={() => codeRef.current?.focus()}>
              <div className="reset-code-slots" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <span key={index} className={otp[index] ? 'filled' : ''}>{otp[index] || '·'}</span>)}</div>
              <input ref={codeRef} id="reset-otp" className="reset-code-input" name="otp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={otp} onChange={(event) => { setOtp(event.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }} disabled={busy} aria-describedby="reset-code-help"/>
            </div><p id="reset-code-help" className="reset-help">Paste the full code. It expires after 10 minutes.</p>
          </> : <>
            <label className="field-label" htmlFor="reset-password">New password</label>
            <div className="email-input"><LockKeyhole size={17}/><input ref={passwordRef} id="reset-password" name="newPassword" type={visible ? 'text' : 'password'} autoComplete="new-password" minLength={12} required onInput={(event) => { setError(''); setPasswordLengthMet(event.currentTarget.value.length >= 12); }} disabled={busy} aria-describedby="reset-password-help"/><button className="reset-reveal" type="button" disabled={busy} aria-label={visible ? 'Hide passwords' : 'Show passwords'} aria-pressed={visible} aria-controls="reset-password reset-confirm-password" onPointerDown={(event) => event.preventDefault()} onClick={() => setVisible((value) => !value)}>{visible ? <Eye size={18}/> : <EyeOff size={18}/>}</button></div>
            <p id="reset-password-help" className={`reset-help reset-password-rule ${passwordLengthMet ? 'met' : ''}`}><CheckCircle2 size={14} aria-hidden="true"/>At least 12 characters.</p>
            <label className="field-label" htmlFor="reset-confirm-password">Confirm password</label>
            <div className="email-input"><LockKeyhole size={17}/><input id="reset-confirm-password" type={visible ? 'text' : 'password'} name="confirmPassword" autoComplete="new-password" required onInput={() => setError('')} disabled={busy}/></div>
          </>}
          {error && <p className="identity-error" role="alert">{error}</p>}
          <button className="btn-primary identity-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : stage === 'request' ? 'Send reset code' : stage === 'confirm' ? 'Continue' : 'Reset password'}<ArrowRight size={16}/></button>
        </form>
        {stage === 'confirm' && <div className="reset-delivery-help"><span>Didn’t receive a code? Check your spam folder.</span><button className="reset-text-button" type="button" disabled={busy || remaining > 0} onClick={sendCode}>{remaining > 0 ? `Resend in ${remaining}s` : 'Resend code'}</button></div>}
      </>}
    </section>
  </AuthLayout>;
}
