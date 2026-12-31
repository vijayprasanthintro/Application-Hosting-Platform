const SECRET_PATTERNS = [
  {re:/([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi,replacement:'$1[REDACTED]@'},
  {re:/("(?:[^"]*(?:password|secret|token|api_key|authorization))"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,replacement:'$1"[REDACTED]"'},
  {re:/-----BEGIN [A-Z ]*PRIVATE KEY-----[^]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,replacement:'[REDACTED]'},
  { re: /gh[pousr]_[A-Za-z0-9]{20,}/g, replacement: 'ghp_••••REDACTED••••' },
  { re: /github_pat_[A-Za-z0-9_]{20,}/g, replacement: 'github_pat_••••REDACTED••••' },
  { re: /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, replacement: '$1••••REDACTED••••' },
  { re: /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|authorization|private[_-]?key)\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|(?:basic|bearer)\s+\S+|\S+)/gi, replacement: '$1••••REDACTED••••' },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, replacement: '-----BEGIN REDACTED PRIVATE KEY-----' },
];

function redactLine(line, secrets = []) {
  let out = String(line ?? '');
  for (const secret of secrets) {
    if (!secret || String(secret).length < 4) continue;
    out = out.split(String(secret)).join('••••REDACTED••••');
  }
  for (const { re, replacement } of SECRET_PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out;
}

function redactLines(lines, secrets = []) {
  return lines.map((line) => redactLine(line, secrets));
}

module.exports = { redactLine, redactLines };
