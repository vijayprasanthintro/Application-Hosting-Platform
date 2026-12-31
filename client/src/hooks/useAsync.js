import { useCallback, useEffect, useRef, useState } from 'react';

export function useAsync(asyncFn, deps = [], { immediate = true } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(immediate);
  const sequence=useRef(0);
  const mounted = useRef(true);
  const fnRef = useRef(asyncFn);
  fnRef.current = asyncFn;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const run = useCallback(async () => {
    const request=++sequence.current;
    setLoading(true);
    setError(null);
    try {
      const result = await fnRef.current();
      if (mounted.current && request===sequence.current) setData(result);
      return result;
    } catch (err) {
      if (err.name !== 'AbortError' && mounted.current && request===sequence.current) setError(err);
      return null;
    } finally {
      if (mounted.current && request===sequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setData(null);
    ++sequence.current;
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
    let stopped=false, timer, misses=0;
    const tick=async()=>{
      if(stopped)return;
      if(document.visibilityState!=='hidden'){
        try {
          const result=await savedCallback.current();
          misses=result===null ? Math.min(4,misses+1) : 0;
        }catch{misses=Math.min(4,misses+1);}
      }
      if(!stopped)timer=setTimeout(tick,Math.min(intervalMs*2**misses,60000));
    };
    if(runImmediately)tick();
    else timer=setTimeout(tick,intervalMs);
    return ()=>{ stopped=true;clearTimeout(timer); };
  }, [enabled, intervalMs, runImmediately]);
}
