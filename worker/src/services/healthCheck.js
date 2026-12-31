async function healthCheck(url, { attempts = 5, delayMs = 2000, timeoutMs = 5000 } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal, redirect: 'manual' });
      clearTimeout(timer);
      if (response.status >= 200 && response.status < 300) {
        return { ok: true, status: 'healthy', code: response.status, attempt };
      }
      lastError = new Error(`Health check returned HTTP ${response.status}`);
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, delayMs));
  }
  return { ok: false, status: 'unhealthy', code: null, error: lastError ? lastError.message : 'Health check failed' };
}

module.exports = { healthCheck };
