import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { endpoints, setUnauthorizedHandler } from '../services/api';

const AuthContext = createContext(null);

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
        setLoadError(err.message || 'Could not load your account.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    setUnauthorizedHandler((err) => {
      setUser(null);
      if (err.code === 'SESSION_EXPIRED' || err.code === 'SESSION_INVALID') setSessionExpired(true);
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
