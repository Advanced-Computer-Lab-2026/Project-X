import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, LockKeyhole, Mail, ShieldCheck } from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import { api } from '../api.js';

export default function PasswordResetPage({ onBack }) {
  const [stage, setStage] = useState('request');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [resendAt, setResendAt] = useState(0);

  async function sendCode(event) {
    event?.preventDefault();
    if (busy) return;
    if (Date.now() < resendAt) {
      setError(`Wait ${Math.ceil((resendAt - Date.now()) / 1000)} seconds before requesting another code.`);
      return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      const { data } = await api.post('/auth/password-reset/request', { email });
      setEmail(email.trim().toLowerCase());
      setOtp(''); setPassword('');
      setResendAt(Date.now() + 60000);
      setMessage(data.message); setStage('confirm');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function confirm(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const { data } = await api.post('/auth/password-reset/confirm', { email, otp, newPassword: password });
      setOtp(''); setPassword(''); setMessage(data.message); setStage('success');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <AuthLayout><section className="identity-card" aria-labelledby="reset-title">
    <span className="identity-icon"><ShieldCheck size={22}/></span>
    <h2 id="reset-title">{stage === 'success' ? 'Password reset.' : 'Reset your password.'}</h2>
    {stage === 'success' ? <>
      <p className="identity-description" role="status">{message}</p>
      <button className="btn-primary identity-submit" type="button" onClick={onBack}>Back to login<ArrowRight size={16}/></button>
    </> : <>
      <p className="identity-description">{stage === 'request' ? 'Enter your GUC email to request a one-time reset code.' : `Enter the code sent to ${email} and choose your new password.`}</p>
      {message && <p className="identity-description" role="status">{message}</p>}
      <form onSubmit={stage === 'request' ? sendCode : confirm} aria-busy={busy}>
        {stage === 'request' ? <>
          <label className="field-label" htmlFor="reset-email">GUC email</label>
          <div className="email-input"><Mail size={17}/><input id="reset-email" name="email" type="email" autoComplete="username" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy}/></div>
        </> : <>
          <label className="field-label" htmlFor="reset-otp">Six-digit code</label>
          <div className="email-input"><ShieldCheck size={17}/><input id="reset-otp" name="otp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={otp} onChange={(event) => setOtp(event.target.value)} disabled={busy}/></div>
          <label className="field-label" htmlFor="reset-password">New password</label>
          <div className="email-input"><LockKeyhole size={17}/><input id="reset-password" name="newPassword" type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy}/></div>
          <p className="identity-description">At least 12 characters, up to 72 UTF-8 bytes. Codes expire after 10 minutes and allow five attempts. A new code replaces the previous one.</p>
        </>}
        {error && <p className="identity-error" role="alert">{error}</p>}
        <button className="btn-primary identity-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : stage === 'request' ? 'Send reset code' : 'Reset password'}<ArrowRight size={16}/></button>
      </form>
      <div className="identity-reset-actions">
        {stage === 'confirm' && <>
          <button className="subtle-button" type="button" disabled={busy} onClick={sendCode}>Resend code</button>
          <button className="subtle-button" type="button" disabled={busy} onClick={() => { setStage('request'); setOtp(''); setPassword(''); setError(''); setMessage(''); }}>Change email</button>
        </>}
        <button className="subtle-button" type="button" disabled={busy} onClick={onBack}><ArrowLeft size={15}/>Back to login</button>
      </div>
    </>}
  </section></AuthLayout>;
}
