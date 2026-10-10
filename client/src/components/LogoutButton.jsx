import React, { useState } from 'react';
import { LogOut } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';

export default function LogoutButton() {
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleLogout() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await logout(); }
    catch (failure) { setError(`${failure.message} Logout was not confirmed. Please try again.`); }
    finally { setBusy(false); }
  }

  return <div className="identity-logout">
    <button className="subtle-button" type="button" disabled={busy} onClick={handleLogout}>
      <LogOut size={15}/>{busy ? 'Signing out…' : 'Log out'}
    </button>
    {error && <p className="identity-error identity-logout-error" role="alert">{error}</p>}
  </div>;
}
