import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { endpoints, setUnauthorizedHandler } from '../services/api';

const AuthContext = createContext(null);

const SESSION_ERROR_CODES = new Set(['SESSION_EXPIRED', 'SESSION_INVALID', 'UNAUTHORIZED']);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await endpoints.me();
      setUser(data.user);
      setLoadError(null);
      setSessionExpired(false);
    } catch (err) {
      if (err.status === 401) {
        setUser(null);
        if (err.code === 'SESSION_EXPIRED' || err.code === 'SESSION_INVALID') setSessionExpired(true);
      } else {
        // Network / server errors must not log the user out.
        setLoadError(err.message || 'Could not load your account.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    setUnauthorizedHandler((err) => {
      // Only genuine session failures end the session. A 401 such as
      // INVALID_CREDENTIALS (wrong password) must not log the user out.
      if (err && err.code && !SESSION_ERROR_CODES.has(err.code)) return;
      setUser(null);
      if (err && (err.code === 'SESSION_EXPIRED' || err.code === 'SESSION_INVALID')) setSessionExpired(true);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const login = useCallback(async (credentials) => {
    const data = await endpoints.login(credentials);
    setUser(data.user);
    setSessionExpired(false);
    return data.user;
  }, []);

  const register = useCallback(async (payload) => {
    const data = await endpoints.register(payload);
    setUser(data.user);
    setSessionExpired(false);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try { await endpoints.logout(); } finally { setUser(null); }
  }, []);

  const value = useMemo(() => ({
    user, loading, loadError, sessionExpired, login, register, logout, refresh,
    updateUser: setUser,
    isAuthenticated: Boolean(user),
  }), [user, loading, loadError, sessionExpired, login, register, logout, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
