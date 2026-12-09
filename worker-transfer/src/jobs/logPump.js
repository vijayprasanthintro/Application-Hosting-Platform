function createLogPump(client, jobId) {
  const queue = [];
  let flushing = false;
  let stopped = false;

  async function flush() {
    if (flushing || queue.length === 0) return;
    flushing = true;
    const batch = queue.splice(0, 200);
    try {
      await client.appendLogs(jobId, batch);
    } catch (err) {
      // Never lose more than the batch; push it back for the next flush.
      queue.unshift(...batch);
      throw err;
    } finally {
      flushing = false;
    }
  }

  const timer = setInterval(() => { flush().catch(() => {}); }, 900);

  return {
    push(stream, line) {
      if (stopped) return;
      queue.push({ stream: stream === 'stderr' ? 'stderr' : stream === 'system' ? 'system' : 'stdout', line: String(line).slice(0, 4000) });
    },
    async close() {
      stopped = true;
      clearInterval(timer);
      for (let i = 0; i < 10 && queue.length > 0; i += 1) {
        try { await flush(); } catch { await new Promise((r) => setTimeout(r, 500)); }
      }
    },
  };
}

module.exports = { createLogPump };
