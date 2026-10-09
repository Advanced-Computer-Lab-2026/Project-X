import React, { createContext, useCallback, useEffect, useState } from 'react';
import { api, onSessionInvalid } from '../api.js';

export const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sessionToken, setSessionToken] = useState(() => localStorage.getItem('token'));

  const clearSession = useCallback(() => {
    localStorage.removeItem('projectx-students');
    localStorage.removeItem('projectx-advisors');
    setUser(null);
    setError('');
    setLoading(false);
    setSessionToken(null);
  }, []);

  useEffect(() => onSessionInvalid((token) => {
    // A delayed response from an older login must not clear a newer session.
    if (localStorage.getItem('token') !== token) return;
    localStorage.removeItem('token');
    clearSession();
    setError('Your session is no longer valid. Please sign in again.');
  }), [clearSession]);

  useEffect(() => {
    function syncSession(event) {
      if (event.key !== 'token' && event.key !== null) return;
      if (!localStorage.getItem('token')) clearSession();
      else {
        setUser(null);
        setLoading(true);
        setSessionToken(localStorage.getItem('token'));
      }
    }
    window.addEventListener('storage', syncSession);
    return () => window.removeEventListener('storage', syncSession);
  }, [clearSession]);

  useEffect(() => {
    const token = sessionToken;
    if (!token) { setLoading(false); return undefined; }
    const controller = new AbortController();
    api.get('/auth/me', { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted && localStorage.getItem('token') === token) setUser(data.user);
      })
      .catch((failure) => {
        if (controller.signal.aborted || localStorage.getItem('token') !== token) return;
        if (failure.status === 401 || failure.status === 403) localStorage.removeItem('token');
        setUser(null);
        setError(failure.message);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [sessionToken]);

  const login = useCallback(async (email, password) => {
    setError('');
    try {
      const { data } = await api.post('/auth/login', { email, password });
      localStorage.setItem('token', data.token);
      setSessionToken(data.token);
      setUser(data.user);
      return data.user;
    } catch (failure) {
      setError(failure.message);
      throw failure;
    }
  }, []);

  const logout = useCallback(async () => {
    const token = localStorage.getItem('token');
    try {
      await api.post('/auth/logout');
    } catch (failure) {
      // A 401 means this token is already unusable (expired or revoked).
      // Network/database failures must leave the current login available to retry.
      if (failure.status !== 401) throw failure;
    }
    // Do not erase a different session established while this request was pending.
    if (localStorage.getItem('token') === token) {
      localStorage.removeItem('token');
      clearSession();
    }
  }, [clearSession]);

  return <AuthContext.Provider value={{ user, loading, error, login, logout }}>{children}</AuthContext.Provider>;
}
