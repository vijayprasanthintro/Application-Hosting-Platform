const { spawn } = require('child_process');

function sanitizeSecrets(value) {
  let out = String(value ?? '');
  out = out.replace(/\b(AUTHORIZATION\s*:\s*(?:basic|bearer)\s+)\S+/gi, '$1[REDACTED]');
  out = out.replace(/\b(AUTHORIZATION\s*=\s*(?:basic|bearer)\s+)\S+/gi, '$1[REDACTED]');
  out = out.replace(/\b(AUTHORIZATION\s*:\s*(?!basic\b|bearer\b))\S+/gi, '$1[REDACTED]');
  out = out.replace(/\b(AUTHORIZATION\s*=\s*(?!basic\b|bearer\b))\S+/gi, '$1[REDACTED]');
  out = out.replace(/\bhttp\.extraheader\s*=\s*\S+/gi, 'http.extraheader=[REDACTED]');
  out = out.replace(/x-access-token:[^@\s]+/gi, 'x-access-token:[REDACTED]');
  out = out.replace(/\b(?:Bearer\s+)\S+/gi, 'Bearer [REDACTED]');
  out = out.replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED_GITHUB_TOKEN]');
  out = out.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED_GITHUB_TOKEN]');
  return out;
}

function runProcess(command, args, { cwd, onStdout, onStderr, timeoutMs = 15 * 60 * 1000, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...(env || {}) },
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${command} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      if (onStdout) text.split(/\r?\n/).filter(Boolean).forEach((line) => onStdout(sanitizeSecrets(line)));
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (onStderr) text.split(/\r?\n/).filter(Boolean).forEach((line) => onStderr(sanitizeSecrets(line)));
    });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr, code });
      else reject(new Error(`${command} exited with code ${code}\n${sanitizeSecrets(stderr.slice(-2000))}`));
    });
  });
}

module.exports = { runProcess };
