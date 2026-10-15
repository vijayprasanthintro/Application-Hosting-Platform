const ApiError = require('./ApiError');

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,59}$/;
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9/._-]{0,199}$/;
const REPO_URL_PATTERN = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?$/;
const PATH_PATTERN = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))^[A-Za-z0-9._\-/ ]*$/;

function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function isStrongPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) return false;
  return /[A-Za-z]/.test(value) && /[0-9]/.test(value);
}

function isEnvName(value) {
  return typeof value === 'string' && ENV_NAME_PATTERN.test(value) && value.length <= 128;
}

function isRepoUrl(value) {
  return typeof value === 'string' && REPO_URL_PATTERN.test(value.trim());
}

function normalizeRepoUrl(value) {
  let url = String(value || '').trim();
  if (!isRepoUrl(url)) return null;
  url = url.replace(/\/+$/, '');
  if (!url.endsWith('.git')) url += '.git';
  return url;
}

function ownerRepoFromUrl(repoUrl) {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(String(repoUrl || ''));
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}

function isRelativePath(value) {
  return typeof value === 'string' && PATH_PATTERN.test(value);
}

function isCommand(value) {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > 500) return false;
  return !/[\r\n\0]/.test(value);
}

function isPort(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function assertFields(body, rules) {
  const errors = [];
  const out = {};
  const source = body || {};
  for (const [field, rule] of Object.entries(rules)) {
    const raw = source[field];
    const value = raw === undefined ? undefined : raw;
    if (rule.required && (value === undefined || value === null || value === '')) {
      errors.push({ field, message: `${field} is required.` });
      continue;
    }
    if (value === undefined || value === null || value === '') {
      if (rule.default !== undefined) out[field] = rule.default;
      continue;
    }
    switch (rule.type) {
      case 'string': {
        if (typeof value !== 'string') { errors.push({ field, message: `${field} must be a string.` }); break; }
        const trimmed = rule.trim === false ? value : value.trim();
        if (rule.min !== undefined && trimmed.length < rule.min) { errors.push({ field, message: `${field} must be at least ${rule.min} characters.` }); break; }
        if (rule.max !== undefined && trimmed.length > rule.max) { errors.push({ field, message: `${field} must be at most ${rule.max} characters.` }); break; }
        if (rule.pattern && !rule.pattern.test(trimmed)) { errors.push({ field, message: rule.message || `${field} is not valid.` }); break; }
        out[field] = trimmed;
        break;
      }
      case 'enum': {
        if (!rule.values.includes(value)) { errors.push({ field, message: `${field} must be one of: ${rule.values.join(', ')}.` }); break; }
        out[field] = value;
        break;
      }
      case 'port': {
        if (!isPort(value)) { errors.push({ field, message: `${field} must be a valid port number (1-65535).` }); break; }
        out[field] = Number(value);
        break;
      }
      case 'boolean': {
        if (typeof value === 'boolean') { out[field] = value; break; }
        if (value === 'true') { out[field] = true; break; }
        if (value === 'false') { out[field] = false; break; }
        errors.push({ field, message: `${field} must be a boolean.` });
        break;
      }
      case 'array': {
        if (!Array.isArray(value)) { errors.push({ field, message: `${field} must be an array.` }); break; }
        out[field] = value;
        break;
      }
      default:
        out[field] = value;
    }
  }
  if (errors.length) throw ApiError.badRequest('Validation failed.', errors);
  return out;
}

module.exports = {
  NAME_PATTERN, ENV_NAME_PATTERN, BRANCH_PATTERN, REPO_URL_PATTERN,
  isEmail, isStrongPassword, isEnvName, isRepoUrl, normalizeRepoUrl,
  ownerRepoFromUrl, isRelativePath, isCommand, isPort, assertFields,
};
