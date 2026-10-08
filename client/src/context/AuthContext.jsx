import React, { createContext, useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

export const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const token = localStorage.getItem('token');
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
  }, []);

  const login = useCallback(async (email, password) => {
    setError('');
    try {
      const { data } = await api.post('/auth/login', { email, password });
      localStorage.setItem('token', data.token);
      setUser(data.user);
      return data.user;
    } catch (failure) {
      setError(failure.message);
      throw failure;
    }
  }, []);

  return <AuthContext.Provider value={{ user, loading, error, login }}>{children}</AuthContext.Provider>;
}
