import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import AuthLayout from '../components/AuthLayout.jsx';
import LogoutButton from '../components/LogoutButton.jsx';
import ProfileButton from '../components/ProfileButton.jsx';

const labels = { ADVISOR: 'Advisor', NORMAL_STUDENT: 'Normal Student', ADVISING_STUDENT: 'Advising Student' };

export default function SignedInPage() {
  const { user } = useAuth();
  return <AuthLayout><section className="identity-card identity-welcome" aria-labelledby="welcome-title">
    <span className="identity-icon"><ShieldCheck size={22}/></span>
    <div className="eyebrow">{labels[user.role] || user.role}</div>
    <h1 id="welcome-title">Welcome, {user.fullName}.</h1>
    <p className="identity-description">You’re signed in to Project-X.</p>
    <p className="identity-email">{user.email}</p>
    <div className="identity-account-actions"><ProfileButton/><LogoutButton/></div>
    <div className="modal-note">Your scheduling tools will appear here when they become available.</div>
  </section></AuthLayout>;
}
