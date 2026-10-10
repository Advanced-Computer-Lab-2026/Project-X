import React, { useState } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import AuthLayout from '../components/AuthLayout.jsx';
import BrandMark from '../components/shared/BrandMark.jsx';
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
  return <AuthLayout showBrand={false}>
    <form className="login-card" onSubmit={submit} aria-labelledby="login-title" aria-busy={submitting}>
      <a className="brand login-brand" href="#home" aria-label="Project-X home">
        <BrandMark/><span className="brand-copy"><strong>PROJECT-X</strong><small>STUDENT &amp; ADVISOR SERVICES</small></span>
      </a>
      <div className="eyebrow">WELCOME BACK</div>
      <h2 id="login-title">Sign in to continue<span className="title-period">.</span></h2>
      <p>Use the GUC account already assigned to you.</p>
      <label className="field-label" htmlFor="login-email">GUC email</label>
      <input id="login-email" className="login-field" name="email" type="email" autoComplete="username" required value={email} onChange={(event) => { setEmail(event.target.value); setError(''); }} placeholder="name@guc.edu.eg" disabled={submitting}/>
      <label className="field-label" htmlFor="login-password">Password</label>
      <input id="login-password" className="login-field" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} placeholder="Your password" disabled={submitting}/>
      {message && <div className="form-error" role="alert">{message}</div>}
      <button className="btn-primary login-submit" type="submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'} <ArrowRight size={16}/></button>
      <button className="subtle-button identity-forgot" type="button" disabled={submitting} onClick={() => setResetOpen(true)}>Forgot password?</button>
      <div className="login-note"><ShieldCheck size={15}/><span>Students use @student.guc.edu.eg. Staff use @guc.edu.eg. Only active GUC accounts may sign in.</span></div>
    </form>
  </AuthLayout>;
}
