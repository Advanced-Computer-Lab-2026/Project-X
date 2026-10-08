import React from 'react';
import { useAuth } from '../hooks/useAuth.js';
import LoginPage from '../pages/LoginPage.jsx';
import AuthLayout from './AuthLayout.jsx';

// The existing app uses state-based navigation; no router package is required.
export default function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <AuthLayout><div className="identity-card" role="status">Checking your session…</div></AuthLayout>;
  if (!user) return <LoginPage/>;
  return children;
}
