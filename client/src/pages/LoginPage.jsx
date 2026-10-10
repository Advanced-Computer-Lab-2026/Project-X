import React, { useState } from 'react';
import { ArrowRight, LockKeyhole, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import AuthLayout from '../components/AuthLayout.jsx';
import PasswordResetPage from './PasswordResetPage.jsx';

export default function LoginPage() {
  const { login, error: sessionError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [resetOpen, setResetOpen] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try { await login(email, password); }
    catch (failure) { setError(failure.message); }
    finally { setSubmitting(false); }
  }

  if (resetOpen) return <PasswordResetPage onBack={() => { setResetOpen(false); setPassword(''); setError(''); }}/>;
  const message = error ?? sessionError;
  return <AuthLayout>
    <section className="identity-intro"><div className="eyebrow">ACADEMIC SERVICES</div><h1>Your university.<br/><em>Your next step.</em></h1><p>Sign in to your university scheduling workspace.</p></section>
    <section className="identity-card" aria-labelledby="login-title">
      <span className="identity-icon"><ShieldCheck size={22}/></span>
      <h2 id="login-title">Welcome back.</h2><p className="identity-description">Use your existing GUC account to continue.</p>
      <form onSubmit={submit} aria-busy={submitting}>
        <label className="field-label" htmlFor="login-email">GUC email</label>
        <div className="email-input"><Mail size={17}/><input id="login-email" name="email" type="email" autoComplete="username" required value={email} onChange={(event) => { setEmail(event.target.value); setError(''); }} placeholder="Your GUC email" disabled={submitting}/></div>
        <label className="field-label" htmlFor="login-password">Password</label>
        <div className="email-input"><LockKeyhole size={17}/><input id="login-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} placeholder="Your password" disabled={submitting}/></div>
        {message && <p className="identity-error" role="alert">{message}</p>}
        <button className="btn-primary identity-submit" type="submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}<ArrowRight size={16}/></button>
      </form>
      <button className="subtle-button identity-forgot" type="button" disabled={submitting} onClick={() => setResetOpen(true)}>Forgot password?</button>
      <div className="modal-note"><ShieldCheck size={15}/><span>Students use @student.guc.edu.eg. Staff use @guc.edu.eg.</span></div>
    </section>
  </AuthLayout>;
}
