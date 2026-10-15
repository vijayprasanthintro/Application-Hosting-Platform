import { useCallback, useEffect, useRef, useState } from 'react';

export function useAsync(asyncFn, deps = [], { immediate = true } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(immediate);
  const mounted = useRef(true);
  const fnRef = useRef(asyncFn);
  fnRef.current = asyncFn;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fnRef.current();
      if (mounted.current) setData(result);
      return result;
    } catch (err) {
      if (err.name !== 'AbortError' && mounted.current) setError(err);
      return null;
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (immediate) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, reload: run, setData };
}

export function usePolling(callback, intervalMs, { enabled = true, runImmediately = false } = {}) {
  const savedCallback = useRef(callback);
  savedCallback.current = callback;

  useEffect(() => {
    if (!enabled || !intervalMs) return undefined;
    let cancelled = false;
    if (runImmediately) savedCallback.current();
    const timer = setInterval(() => {
      if (!cancelled && document.visibilityState !== 'hidden') savedCallback.current();
    }, intervalMs);
    return () => { cancelled = true; clearInterval(timer); };
  }, [enabled, intervalMs, runImmediately]);
}
