'use strict';

/**
 * Rule-based root cause analysis for failed deployments.
 *
 * The analyzer is intentionally deterministic and self-contained: it never calls an external
 * service and never invents evidence. Every diagnosis is derived from the Stage 1 category,
 * the deployment phase, the original error message, bounded log output, and the resolved
 * project configuration. When the available evidence does not support a diagnosis it returns
 * an honest `unknown` / `insufficient_evidence` result instead of guessing.
 */

const { redactLine } = require('./redaction');

const ANALYSIS_STATUSES = Object.freeze({
  COMPLETED: 'completed',
  INSUFFICIENT_EVIDENCE: 'insufficient_evidence',
  UNKNOWN: 'unknown',
});

const MAX_LOG_LINES = 300;
const MAX_LINE_LENGTH = 600;
const MAX_EVIDENCE_LINES = 6;
const MAX_TEXT_LENGTH = 800;

const ENV_HINT = /missing|required|not set|not defined|undefined|must be (?:set|defined)|is empty/i;

const ERRORISH_PATTERNS = [
  /\berror\b/i,
  /\bfail(?:ed|ure|ing)?\b/i,
  /\bfatal\b/i,
  /\bERR!/,
  /\bERR_[A-Z]+/,
  /\bcannot\b/i,
  /\bnot found\b/i,
  /\bundefined\b/i,
  /\bexception\b/i,
  /\bexit code\b/i,
  /\bdenied\b/i,
  /\bEADDRINUSE\b/,
  /\bEACCES\b/,
  /\bENOENT\b/,
  /\bcould not\b/i,
  /\bunable to\b/i,
  /\bmissing\b/i,
  /\brequired\b/i,
  /\breturned a non-zero\b/i,
];

const MISSING_SCRIPT_PATTERNS = [
  /\bmissing script:\s*["']?([A-Za-z0-9:_-]+)/i,
  /\bscript\s+["']([^"']+)["']\s+(?:is\s+)?not found/i,
  /\bnpm run ([A-Za-z0-9:_-]+)[^\n]*(?:missing script|not found)/i,
];

const PACKAGE_JSON_MISSING_PATTERNS = [
  /ENOENT[^\n]*package\.json/i,
  /no such file or directory[^\n]*package\.json/i,
  /Could not read package\.json/i,
  /package\.json does not exist/i,
];

const MODULE_PATTERNS = [
  /Cannot find module ['"]([^'"]+)['"]/i,
  /Cannot find module\s+([^\s,'"]+)/i,
  /ERR_MODULE_NOT_FOUND[^\n]*['"]([^'"]+)['"]/i,
  /Failed to resolve import ['"]([^'"]+)['"]/i,
  /Could not resolve ['"]([^'"]+)['"]/i,
  /No matching version found for\s+(@?[^\s,'"]+)/i,
  /404\s+['"]?(@?[\w./-]+)['"]?\s+is not in/i,
];

const PEER_DEPENDENCY_PATTERNS = [
  /ERESOLVE/i,
  /unable to resolve dependency tree/i,
];

// Hard disk / tmpfs exhaustion. These fatal errors must be diagnosed as disk
// space, never as a GitHub authentication or repository-access problem.
const DISK_SPACE_PATTERNS = [
  /no space left on device/i,
  /\bENOSPC\b/,
  /disk quota exceeded/i,
  /not enough (?:free )?disk space/i,
  /insufficient (?:free )?disk space/i,
];

const NGINX_PERMISSION_PATTERNS = [
  /nginx: mkdir\(\).*"var\/cache\/nginx\/client_temp"/i,
  /nginx: mkdir\(.*Permission denied/i,
  /Failed to create.*client_temp.*Permission denied/i,
  /mkdir\(\) ".+client_temp".*13\:/i,
];

const PORT_PATTERNS = [
  /EADDRINUSE/i,
  /address already in use/i,
  /port[^\n]*already in use/i,
  /(?:cannot|failed to)\s+(?:bind|listen)[^\n]*(?:port|address)/i,
  /listen[^\n]*(?:EADDRINUSE|EACCES)/i,
  /(?:bind|listen)[^\n]*EACCES/i,
];

const CLONE_AUTH_PATTERNS = [
  /authentication failed/i,
  /invalid credentials/i,
  /invalid username or password/i,
  /permission denied \(publickey\)/i,
  /could not read (?:username|password)/i,
  /access denied/i,
  /terminal prompts disabled/i,
  /remote:\s*(?:invalid|error:.*403|forbidden)/i,
];

const CLONE_PERMISSION_PATTERNS = [
  /permission to [^\n]* denied/i,
  /permission denied/i,
  /403 forbidden/i,
  /forbidden/i,
];

const CLONE_NOT_FOUND_PATTERNS = [
  /repository not found/i,
  /remote:.*not found/i,
  /repository .* does not exist/i,
];

const CLONE_NETWORK_PATTERNS = [
  /could not resolve host/i,
  /network is unreachable/i,
  /connection refused/i,
  /unable to access/i,
  /failed to connect/i,
];

const CLONE_TIMEOUT_PATTERNS = [
  /git timed out/i,
  /clone.*timed?\s*out/i,
  /timed?\s*out after \d+s/i,
];

const DOCKER_STEP_PATTERN = /Step\s+(\d+)\/(\d+)\s*:\s*(.+)/i;
const DOCKER_SOLVE_PATTERN = /ERROR:\s*failed to solve:[^\n]*process\s+"\/bin\/sh -c ([^"]+)"[^\n]*exit code:\s*(\d+)/i;
const DOCKER_COPY_PATTERN = /(?:COPY failed[^\n]*|failed to compute cache key[^\n]*)(?:not found|no such file|does not exist)/i;

const TYPESCRIPT_ERROR_PATTERN = /\berror TS\d+:/;

const GENERIC_INSUFFICIENT_MESSAGE = /^deployment failed with insufficient error evidence for classification\.?$/i;

// First worker release whose Docker executor supports frontend+backend
// (full-stack) deployments. Keep in sync with worker/package.json.
const FULLSTACK_WORKER_MIN_VERSION = '0.2.0';

function parseVersion(value) {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(String(value || ''));
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (va[i] !== vb[i]) return va[i] - vb[i];
  }
  return 0;
}

function clampConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function truncate(value, limit = MAX_TEXT_LENGTH) {
  const text = String(value ?? '');
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 3))}...`;
}

/**
 * Redaction is applied to every piece of free text returned by the analyzer. We combine the
 * generic secret patterns from the shared redaction service with the actual decrypted project
 * secret values supplied by the deployment service.
 */
function makeRedactor(secrets) {
  const values = (Array.isArray(secrets) ? secrets : [])
    .map((secret) => String(secret ?? ''))
    .filter((secret) => secret.length >= 4);

  return (value) => {
    let out = redactLine(String(value ?? ''), values);
    // Connection strings sometimes carry credentials that are not in the project's secret list.
    out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s/@]+)@/gi, '$1••••REDACTED••••@');
    return out.slice(0, MAX_LINE_LENGTH);
  };
}

function normalizeLogs(logs, logsSnippet) {
  const source = [];
  if (typeof logs === 'string') source.push(...logs.split(/\r?\n/));
  else if (Array.isArray(logs)) source.push(...logs);

  if (logsSnippet !== undefined && logsSnippet !== null) {
    if (typeof logsSnippet === 'string') source.push(...logsSnippet.split(/\r?\n/));
    else if (Array.isArray(logsSnippet)) source.push(...logsSnippet);
  }

  const normalized = [];
  for (const entry of source) {
    let stream = 'stdout';
    let line = '';
    if (typeof entry === 'string') {
      line = entry;
    } else if (entry && typeof entry === 'object') {
      stream = entry.stream || 'stdout';
      line = entry.line ?? entry.text ?? '';
    } else {
      continue;
    }
    line = String(line).replace(/\r/g, '');
    if (!line.trim()) continue;
    normalized.push({ stream, line: line.slice(0, MAX_LINE_LENGTH) });
  }
  return normalized.slice(-MAX_LOG_LINES);
}

function messageLines(message) {
  if (!message) return [];
  return String(message)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ stream: 'error', line }));
}

function firstCapture(text, patterns) {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return match[1] || null;
  }
  return null;
}

function extractEnvName(text) {
  if (!ENV_HINT.test(text)) return null;

  const patterns = [
    /(?:missing|required|not set|not defined|undefined)[^\n]*?(?:environment\s*variable|environment|env\s*var)[^\n]*?([A-Z][A-Z0-9_]{1,})/i,
    /(?:environment\s*variable|environment|env\s*var)[^\n]*?(?:missing|required|not set|not defined|undefined)[^\n]*?([A-Z][A-Z0-9_]{1,})/i,
    /(?:^|[\s"'])["']?([A-Z][A-Z0-9_]{2,})["']?\s+(?:is|are)\s+(?:required|missing|not set|not defined|undefined)/i,
    // "MONGODB_URI (or legacy alias MONGO_URI) is not set"
    /([A-Z][A-Z0-9_]{2,})\s*\((?:[^)]*)\)\s*(?:is|are)\s+(?:required|missing|not set|not defined|undefined)/i,
    /process\.env\.([A-Z][A-Z0-9_]+)/i,
    /variable[:\s]+["']?([A-Z][A-Z0-9_]{1,})/i,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const name = match[1];
    if (name) return name;
  }
  return null;
}

function extractPort(text, fallback) {
  const wordMatch = text.match(/\bport\s*[:#]?\s*(\d{2,5})\b/i);
  if (wordMatch) return Number(wordMatch[1]);

  const colonMatches = [...text.matchAll(/:(\d{2,5})\b/g)].map((match) => Number(match[1]));
  if (colonMatches.length) return colonMatches[colonMatches.length - 1];

  return fallback ? Number(fallback) : null;
}

function isBareSpecifier(name) {
  if (!name) return false;
  const value = String(name);
  if (value.startsWith('.') || value.startsWith('/') || value.startsWith('~') || value.startsWith('#')) return false;
  if (value.startsWith('node:') || value.startsWith('data:') || value.startsWith('http:') || value.startsWith('https:')) return false;
  return true;
}

function extractEnvNames(project) {
  const names = new Set();
  for (const entry of (project && Array.isArray(project.env) ? project.env : [])) {
    if (entry && entry.name) names.add(String(entry.name));
  }
  return names;
}

function buildResult({ status, rootCause, confidence, evidence, suggestedFix, redact }) {
  const match=(evidence || []).join('\n').match(/(?:^|[\s(])((?:(?:client|server|app|src|lib|pages|components)\/)?(?:[\w-]+\/)*[\w.-]+\.(?:[cm]?[jt]sx?|json|css|vue)):(\d{1,6})(?::\d+)?(?:\b|$)/m);
  const location=match && !match[1].includes('node_modules/') && Number(match[2])>0?{file:match[1],line:Number(match[2])}:{};
  return {
    ...location,assessment:status===ANALYSIS_STATUSES.COMPLETED?'probable':'insufficient',
    rootCause: truncate(redact(rootCause)),
    confidence: clampConfidence(confidence),
    evidence: Array.isArray(evidence) ? evidence.filter(Boolean).slice(0, MAX_EVIDENCE_LINES) : [],
    suggestedFix: truncate(redact(suggestedFix)),
    analysisStatus: status,
  };
}

function uniqueEvidence(entries, redact, limit = MAX_EVIDENCE_LINES) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    const raw = entry && typeof entry === 'object' ? entry.line : entry;
    const text = redact(raw);
    if (!text || !text.trim()) continue;
    const key = text.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

function pickEvidence(lines, patterns, redact, { fallback = [], tail = false, limit = MAX_EVIDENCE_LINES } = {}) {
  const matched = lines.filter((entry) => patterns.some((pattern) => pattern.test(entry.line)));
  const source = matched.length ? matched : fallback;
  const sliced = tail ? source.slice(-limit) : source.slice(0, limit);
  return uniqueEvidence(sliced, redact, limit);
}

function genericErrorEvidence(lines, redact, { fallback = [], limit = 4 } = {}) {
  const matched = lines.filter((entry) => ERRORISH_PATTERNS.some((pattern) => pattern.test(entry.line)));
  const source = matched.length ? matched : (lines.length ? lines.slice(-limit) : fallback);
  return uniqueEvidence(source.slice(-limit), redact, limit);
}

function analyze(input = {}) {
  let error = input.error;
  if (typeof error === 'string') error = { message: error };
  if (!error || typeof error !== 'object') error = {};

  const phase = input.phase ?? error.phase ?? null;
  const component = error.component || input.component || null;
  const message = String(input.message ?? error.message ?? '').trim();
  const category = String(input.category ?? error.category ?? '').trim().toLowerCase();
  const config = input.config || input.configSnapshot || null;
  const project = input.project || null;
  const redact = makeRedactor(input.secrets);

  const logs = normalizeLogs(input.logs, input.logsSnippet);
  const lines = logs;
  const fallback = messageLines(message);
  const combined = [message, ...logs.map((entry) => entry.line)].filter(Boolean).join('\n');
  const envNames = extractEnvNames(project);

  const completed = (rootCause, confidence, evidence, suggestedFix) => buildResult({
    status: ANALYSIS_STATUSES.COMPLETED,
    rootCause,
    confidence,
    evidence,
    suggestedFix,
    redact,
  });

  const insufficient = (rootCause, confidence, evidence, suggestedFix) => buildResult({
    status: ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE,
    rootCause,
    confidence,
    evidence,
    suggestedFix,
    redact,
  });

  const unknown = (rootCause, confidence, evidence, suggestedFix) => buildResult({
    status: ANALYSIS_STATUSES.UNKNOWN,
    rootCause,
    confidence,
    evidence,
    suggestedFix,
    redact,
  });

  // No message and no logs: there is genuinely nothing to analyse.
  if (!message && logs.length === 0) {
    return insufficient(
      'There is not enough evidence to determine a root cause: no error message or log output was captured for this failure.',
      0,
      [],
      'Re-run the deployment with full log capture, then review the build and runtime output.'
    );
  }

  // Stage 1 can explicitly report that it lacked evidence.
  if (GENERIC_INSUFFICIENT_MESSAGE.test(message) && logs.length === 0) {
    return insufficient(
      'The deployment failed, but neither the error message nor the captured logs contain enough detail to identify a cause.',
      0,
      fallback,
      'Capture the full build and runtime logs, then retry the deployment so the failure can be diagnosed.'
    );
  }

  // 0. Storage exhaustion / permission failures. Direct fatal errors that must
  // win over the downstream symptoms they cause (git clone failures, build
  // errors, ...). Never classified as a GitHub authentication problem.
  const STORAGE_CATEGORIES = new Set([
    'DISK_SPACE_EXHAUSTED', 'DOCKER_STORAGE_EXHAUSTED', 'BUILD_WORKSPACE_FULL',
    'INODE_EXHAUSTED', 'STORAGE_PERMISSION_DENIED',
  ]);
  const kind = String(input.storageKind || input.kind || error.kind || '').toUpperCase();
  const storageKind = STORAGE_CATEGORIES.has(kind)
    ? kind
    : (STORAGE_CATEGORIES.has(category.toUpperCase()) ? category.toUpperCase() : '');
  const proxy=/API proxy verification failed|API returned the frontend shell/i;
  const dns=/querySrv.*(?:ECONNREFUSED|ENOTFOUND|ETIMEOUT).*mongodb/i;
  const database=/Mongo(?:Network|ServerSelection|Timeout)Error|MongooseServerSelectionError/i;
  if(proxy.test(message))return completed('The required API response was not verified through the frontend proxy.',95,
    pickEvidence(lines,[proxy],redact,{fallback}),'Check the internal backend port, the /api/ prefix, the protected route and the API readiness response.');
  if(dns.test(combined))return completed('MongoDB service discovery failed during the DNS SRV lookup.',96,
    pickEvidence(lines,[dns],redact,{fallback}),'Verify the cluster name and SRV support on the development resolver before retrying. Check VISABEL_DNS_SERVERS on the platform API.');
  if(database.test(combined))return completed('The application could not establish a MongoDB connection.',80,
    pickEvidence(lines,[database],redact,{fallback}),'Check database availability, network policy and the backend database configuration.');
  const diskEvidence = DISK_SPACE_PATTERNS.some((pattern) => pattern.test(combined));
  const storagePermission = storageKind === 'STORAGE_PERMISSION_DENIED'
    || combined.split('\n').some(l=>/EACCES|permission denied|read-only file system/i.test(l) && /workspace|build root|visabel-builds/i.test(l) && !/nginx/i.test(l));
  if (storagePermission) {
    return completed(
      'The build workspace filesystem is not writable by the worker process (storage permission denied), so the repository could not be cloned or built.',
      88,
      pickEvidence(lines, [/EACCES|permission denied|read-only file system/i, /workspace|build root|visabel-builds/i], redact, { fallback }),
      'Have the operator verify the private workspace is writable by its owner and has available quota before retrying.'
    );
  }
  if (storageKind === 'INODE_EXHAUSTED' || (diskEvidence && /inode/i.test(combined))) {
    return completed(
      'The build filesystem ran out of inodes, so new files could not be created even though bytes may still be free. This typically means a huge number of small files (node_modules, old workspaces, Docker layers) accumulate on the filesystem.',
      90,
      pickEvidence(lines, [/inode/i, ...DISK_SPACE_PATTERNS], redact, { fallback }),
      'Remove abandoned build workspaces and unused Docker data on that filesystem (the worker prunes stale workspaces automatically), or move VISABEL_BUILD_DIR to a filesystem with more inodes, then redeploy.'
    );
  }
  if (storageKind === 'DOCKER_STORAGE_EXHAUSTED' || (diskEvidence && /docker|buildkit|overlay|failed to solve/i.test(combined))) {
    return completed(
      'Docker storage is exhausted: the Docker data root ran out of disk space while building the deployment image.',
      88,
      pickEvidence(lines, [...DISK_SPACE_PATTERNS, /docker|buildkit|overlay|failed to solve/i], redact, { fallback }),
      'Reclaim Docker space on the worker: docker builder prune, docker image prune (dangling images only), or move Docker data-root to a larger disk. Never remove volumes or running containers. Then redeploy.'
    );
  }
  if (diskEvidence || storageKind) {
    return completed(
      'The deployment failed because the build workspace ran out of disk space while cloning or building the project.',
      92,
      pickEvidence(lines, DISK_SPACE_PATTERNS, redact, { fallback }),
      'Free disk space on the worker (abandoned workspaces and Docker build cache are pruned automatically) or set VISABEL_BUILD_DIR to a larger persistent volume, then redeploy.'
    );
  }

  // 1. Missing build script (npm/pnpm/yarn "Missing script").
  const missingScript = firstCapture(combined, MISSING_SCRIPT_PATTERNS);
  if (missingScript) {
    return completed(
      `The build command failed because the package.json used for the build does not define the "${missingScript}" script.`,
      92,
      pickEvidence(lines, MISSING_SCRIPT_PATTERNS, redact, { fallback }),
      `Add a "${missingScript}" script to the project's package.json, or correct the configured build command so it references an existing script, then redeploy.`
    );
  }

  // 2. Missing environment variable.
  const envName = extractEnvName(combined);
  if (envName) {
    const configured = envNames.has(envName);
    const scopeHint = configured
      ? ' The variable is listed in project settings, so verify that its scope matches the component being deployed.'
      : ' It is not configured for this project.';
    return completed(
      `The application required the environment variable "${envName}" at runtime, but it was not available to the process.${scopeHint}`,
      configured ? 82 : 88,
      pickEvidence(lines, [new RegExp(escapeRegExp(envName)), /missing|required|not set|undefined|environment|process\.env\./i], redact, { fallback }),
      `Add or correct "${envName}" in the project's environment variables (and confirm it is enabled for this component), then redeploy.`
    );
  }
  if (category === 'environment_configuration' || (phase === 'config' && /environment|env/i.test(combined))) {
    return insufficient(
      'The deployment failed because required environment configuration is missing or invalid, but the captured output does not name the specific variable.',
      45,
      genericErrorEvidence(lines, redact, { fallback }),
      'Review the project environment variables, confirm each required name and scope, then redeploy.'
    );
  }

  // 3a. Selected component root directory has no package.json (worker-side check).
  const rootDirPkgMatch = /selected (frontend|backend) root directory '([^']+)' does not contain a package\.json/i.exec(combined);
  if (rootDirPkgMatch) {
    const component = rootDirPkgMatch[1];
    const dir = rootDirPkgMatch[2];
    return completed(
      `The selected ${component} root directory '${dir}' does not contain a package.json file.`,
      95,
      pickEvidence(lines, [/does not contain a package\.json|root directory/i], redact, { fallback }),
      `Select the directory containing the ${component} application's package.json file, then redeploy.`
    );
  }

  // 3b. Configured frontend output directory was not produced by the build.
  const outputDirMatch = /configured build output directory '([^']+)' was not produced/i.exec(combined);
  if (outputDirMatch) {
    return completed(
      `The frontend build finished but did not produce the configured output directory '${outputDirMatch[1]}'.`,
      90,
      pickEvidence(lines, [/output directory|was not produced|build output/i], redact, { fallback }),
      `Check the build output directory setting — it must match the folder the build actually writes (for example "dist" for Vite or "build" for Create React App) — then redeploy.`
    );
  }

  // 3. package.json missing from the build directory.
  if (PACKAGE_JSON_MISSING_PATTERNS.some((pattern) => pattern.test(combined))) {
    return completed(
      'The install/build command ran in a directory that does not contain a package.json, so dependencies could not be resolved.',
      86,
      pickEvidence(lines, PACKAGE_JSON_MISSING_PATTERNS, redact, { fallback }),
      'Verify the configured root directory points at the folder containing package.json, or commit a package.json to the repository, then redeploy.'
    );
  }

  // 4. Missing package/module.
  const moduleName = firstCapture(combined, MODULE_PATTERNS);
  if (moduleName) {
    if (isBareSpecifier(moduleName)) {
      return completed(
        `The build could not resolve the "${moduleName}" package. It is either missing from the project's dependencies or the dependency install step did not complete.`,
        88,
        pickEvidence(lines, [new RegExp(escapeRegExp(moduleName)), /cannot find module|module_not_found|failed to resolve|could not resolve|no matching version|is not in/i], redact, { fallback }),
        `Add "${moduleName}" to package.json dependencies (or fix the install command), run the install again, then redeploy.`
      );
    }
    return completed(
      `The build could not resolve the local module "${moduleName}". The referenced file may be missing, renamed, or resolved from a different working directory.`,
      80,
      pickEvidence(lines, [new RegExp(escapeRegExp(moduleName)), /cannot find module|failed to resolve|could not resolve/i], redact, { fallback }),
      `Check the import path for "${moduleName}" and confirm the file exists in the repository at the configured root directory.`
    );
  }

  // 4b. Build tool executable missing (e.g. "sh: 1: vite: not found").
  const missingTool = /(?:^|\n)\s*(?:sh: \d+: )?(vite|tsc|webpack|react-scripts|next|ng|rollup|esbuild|nodemon|pm2): (?:not found|command not found)/i.exec(combined);
  if (missingTool) {
    const tool = missingTool[1];
    return completed(
      `The ${tool} executable was not available when the build command ran. This usually means build-time devDependencies were not installed in the selected workspace (for example because NODE_ENV=production made npm omit them) or the build ran in a directory that has no package.json.`,
      90,
      pickEvidence(lines, [new RegExp(`${escapeRegExp(tool)}: (?:not found|command not found)`, 'i'), /npm (?:warn|err)/i], redact, { fallback }),
      `Ensure ${tool} is listed in the component's devDependencies and that the install step installs devDependencies (VISABEL installs them with --include=dev for npm). Verify the root directory points at the package.json that defines the build script, then redeploy.`
    );
  }

  // 5a. Nginx container permission error — mkdir() "/var/cache/nginx/client_temp" failed (13: Permission denied).
  if (NGINX_PERMISSION_PATTERNS.some((pattern) => pattern.test(combined))) {
    return completed(
      'Nginx cannot create its temporary client-body directory because the directory is not writable by the Nginx process.',
      88,
      pickEvidence(lines, NGINX_PERMISSION_PATTERNS, redact, { fallback }),
      'Fix the Nginx container volume permissions or adjust the Dockerfile to allow writing to /var/cache/nginx/client_temp, then redeploy.'
    );
  }

  // 5. Peer dependency / resolution conflicts.
  if (PEER_DEPENDENCY_PATTERNS.some((pattern) => pattern.test(combined))) {
    return completed(
      'Dependency resolution failed because of a peer dependency conflict in the project dependency tree.',
      86,
      pickEvidence(lines, PEER_DEPENDENCY_PATTERNS, redact, { fallback }),
      'Resolve the peer dependency conflict shown in the logs (align the conflicting package versions) and redeploy. Use --legacy-peer-deps only if the conflict is understood and acceptable.'
    );
  }

  // 6. Port / listening configuration failure.
  if (PORT_PATTERNS.some((pattern) => pattern.test(combined))) {
    const port = extractPort(combined, config && config.backend ? config.backend.port : null);
    const permissionError = /EACCES|permission denied/i.test(combined);
    if (permissionError) {
      return completed(
        `The application could not bind to${port ? ` port ${port}` : ' its configured port'} because the process lacked permission.`,
        84,
        pickEvidence(lines, PORT_PATTERNS, redact, { fallback }),
        'Use a non-privileged port (1024 or higher) or adjust the container/user permissions, then redeploy.'
      );
    }
    return completed(
      `The application tried to bind to${port ? ` port ${port}` : ' a port'} but that port was already in use in the deployment environment.`,
      86,
      pickEvidence(lines, PORT_PATTERNS, redact, { fallback }),
      `Free the conflicting port${port ? ` ${port}` : ''} or change the configured port so only one process binds to it, then redeploy.`
    );
  }

  // 7. Repository clone / access failure.
  const cloneRelated = category === 'repository_clone' || /clone|repository|remote|git/i.test(combined);
  const cloneTimeout = CLONE_TIMEOUT_PATTERNS.some((pattern) => pattern.test(combined));
  if (cloneRelated && (cloneTimeout
      || CLONE_AUTH_PATTERNS.some((pattern) => pattern.test(combined))
      || CLONE_PERMISSION_PATTERNS.some((pattern) => pattern.test(combined))
      || CLONE_NOT_FOUND_PATTERNS.some((pattern) => pattern.test(combined))
      || CLONE_NETWORK_PATTERNS.some((pattern) => pattern.test(combined)))) {
    const authEvidence = pickEvidence(lines, [...CLONE_AUTH_PATTERNS, ...CLONE_PERMISSION_PATTERNS], redact, { fallback });
    if (/invalid credentials|authentication failed|invalid username or password|could not read (?:username|password)|terminal prompts disabled/i.test(combined)) {
      return completed(
        'GitHub repository clone authentication was rejected. The supplied credential is invalid or does not have sufficient repository access.',
        90,
        authEvidence,
        'Verify the GitHub credential, check whether the token is expired or revoked, verify access to the selected repository, check private repository permissions, reconnect GitHub if necessary, update the credential and redeploy.'
      );
    }
    if (CLONE_PERMISSION_PATTERNS.some((pattern) => pattern.test(combined))) {
      return completed(
        'The GitHub credential authenticated but was denied permission to read this repository. The account likely lacks access to this private or organization repository.',
        86,
        authEvidence,
        'Confirm the connected GitHub account has been granted access to this repository (repository permissions or organization approval), reconnect GitHub with the required scopes if needed, then redeploy.'
      );
    }
    if (CLONE_NOT_FOUND_PATTERNS.some((pattern) => pattern.test(combined))) {
      return completed(
        'The repository could not be found at the configured URL and branch. GitHub returns "not found" both for missing repositories and for credentials without access.',
        82,
        pickEvidence(lines, CLONE_NOT_FOUND_PATTERNS, redact, { fallback }),
        'Confirm the repository URL and branch exist and that the connected GitHub account can see it, then redeploy.'
      );
    }
    if (cloneTimeout) {
      return completed(
        'The git clone did not finish within the worker\'s time limit. The repository may be very large, the worker\'s network to github.com may be extremely slow, or git may have been waiting on input that never arrived.',
        78,
        pickEvidence(lines, CLONE_TIMEOUT_PATTERNS, redact, { fallback }),
        'Verify the worker has stable outbound access to github.com, confirm the repository and branch exist, then redeploy. If the repository is very large, the shallow clone may still exceed the limit — consider a smaller repository or a worker with faster connectivity.'
      );
    }
    if (CLONE_NETWORK_PATTERNS.some((pattern) => pattern.test(combined))) {
      return completed(
        'The repository clone failed because the worker could not reach the Git remote (network or DNS failure).',
        82,
        pickEvidence(lines, CLONE_NETWORK_PATTERNS, redact, { fallback }),
        'Verify the worker has outbound network access to github.com, then redeploy once connectivity is restored.'
      );
    }
    return completed(
      'The repository could not be cloned because GitHub rejected the request. The captured output does not isolate a single cause.',
      70,
      authEvidence,
      'Check the repository URL, branch and GitHub connection permissions, then redeploy.'
    );
  }

  // 8. Project / deployment configuration rejected before execution.
  if (/frontend-only or backend-only|full-stack containers/i.test(combined)) {
    const evidence = pickEvidence(lines, [/frontend-only or backend-only|full-stack component|both/i], redact, { fallback });
    const worker = input.worker || null;
    const workerVersion = worker && worker.version ? String(worker.version) : null;
    const workerId = worker && worker.workerId ? String(worker.workerId) : null;
    const workerIsCurrent = workerVersion
      ? (compareVersions(workerVersion, FULLSTACK_WORKER_MIN_VERSION) ?? -1) >= 0
      : false;
    if (workerId || workerVersion) {
      evidence.unshift(`Worker record: ${workerId || 'unknown id'}${workerVersion ? ` reported version ${workerVersion}` : ' (no version reported)'}${worker && worker.executor ? ` (${worker.executor} executor)` : ''}.`);
    } else {
      evidence.unshift('No worker version was recorded for this deployment.');
    }
    if (workerIsCurrent) {
      return insufficient(
        `The reported error matches the old Docker-executor guard that rejected full-stack (frontend+backend) projects, but the recorded worker version (${workerVersion}) is ${FULLSTACK_WORKER_MIN_VERSION}+ where the repository code includes full-stack Docker support. The evidence is contradictory, so the real cause cannot be confirmed from available logs alone.`,
        30,
        evidence,
        'Confirm which worker process actually handled this job and restart it from the latest repository code (git pull && npm install in the worker directory, then restart). If the error persists after a confirmed restart, capture the worker startup log and deployment logs for diagnosis.'
      );
    }
    if (workerVersion) {
      return completed(
        `The worker rejected the deployment because both frontend and backend components were enabled. The reported error matches the Docker executor guard present in worker builds before full-stack support (pre-v${FULLSTACK_WORKER_MIN_VERSION}); the recorded worker version is v${workerVersion}, which predates that support.`,
        88,
        evidence,
        'Update the worker machine to the latest VISABEL code (git pull && npm install in the worker directory), restart the worker process/service, confirm it reports a version >= ' + FULLSTACK_WORKER_MIN_VERSION + ', then redeploy.'
      );
    }
    return insufficient(
      'The worker rejected the deployment because both frontend and backend components were enabled. The reported error matches the old Docker executor guard used before full-stack Docker support was added, but no worker version was recorded for this deployment, so it cannot be confirmed which worker build handled the job.',
      55,
      evidence,
      'Restart the worker from the latest VISABEL code (git pull && npm install in the worker directory, then restart the worker service/process). After restart, confirm the worker heartbeat shows the current version, then redeploy. If it still fails, capture the worker startup log and the new deployment logs.'
    );
  }
  if (/no deployable component|no frontend or backend component/i.test(combined)) {
    return completed(
      'The deployment configuration does not enable a frontend or backend component, so there is nothing to build or run.',
      92,
      pickEvidence(lines, [/no deployable component|no frontend or backend component/i], redact, { fallback }),
      'Enable the frontend or backend component in project settings, set its install/build/start commands, then redeploy.'
    );
  }
  if (/root directory escapes|escapes the repository|invalid .*root/i.test(combined)) {
    return completed(
      'A configured component root directory points outside the repository, so the deployment configuration was rejected.',
      90,
      pickEvidence(lines, [/root directory|escapes|outside the repository/i], redact, { fallback }),
      'Set the component root directory to a relative path inside the repository (for example "client" or "server") and redeploy.'
    );
  }
  if (category === 'invalid_project_configuration' || phase === 'config') {
    return completed(
      'The deployment configuration was rejected before the build could start, so no application code was executed.',
      68,
      pickEvidence(lines, [/config|invalid|unsupported|required/i], redact, { fallback }),
      'Review the project type, component settings, commands, ports and paths, correct the invalid value, then redeploy.'
    );
  }

  // 9. Docker image build failure.
  // Docker evidence must be explicit build output — worker status lines like
  // "docker executor ... starting build" must never trigger this branch.
  const dockerRelated = category === 'docker_image_build'
    || (/dockerfile|docker build|buildkit|failed to solve|step \d+\/\d+|docker image|image build/i.test(combined)
        && /failed|error|exit code/i.test(combined));
  if (dockerRelated) {
    if (DOCKER_COPY_PATTERN.test(combined)) {
      return completed(
        'The Docker image build failed because a file or directory expected by a COPY instruction was not produced.',
        85,
        pickEvidence(lines, [DOCKER_COPY_PATTERN, /COPY failed|failed to compute cache key|not found|no such file/i], redact, { fallback }),
        'Confirm the configured build output directory matches what the build actually produces, then redeploy.'
      );
    }

    const solve = DOCKER_SOLVE_PATTERN.exec(combined);
    if (solve) {
      const command = solve[1];
      const exitCode = solve[2];
      return completed(
        `The Docker image build failed while running image step "${truncate(command, 180)}" (exit code ${exitCode}).`,
        85,
        pickEvidence(lines, [DOCKER_SOLVE_PATTERN, DOCKER_STEP_PATTERN, /exit code|ERROR|failed/i], redact, { fallback }),
        `Fix the failing image step ("${truncate(command, 140)}") and redeploy. Run the same command locally to see the full error.`
      );
    }

    const steps = [...combined.matchAll(new RegExp(DOCKER_STEP_PATTERN.source, 'gi'))];
    const lastStep = steps.length ? steps[steps.length - 1] : null;
    if (lastStep) {
      const command = lastStep[3];
      return completed(
        `The Docker image build failed during step ${lastStep[1]}/${lastStep[2]} ("${truncate(command, 160)}").`,
        84,
        pickEvidence(lines, [DOCKER_STEP_PATTERN, /returned a non-zero|exit code|ERROR|failed/i], redact, { fallback }),
        `Fix the failing Docker build step ("${truncate(command, 140)}") and redeploy. Reproduce the step locally for the full error output.`
      );
    }

    return completed(
      'The Docker image could not be built from the repository contents. The captured output does not isolate a single Dockerfile instruction.',
      70,
      pickEvidence(lines, [/docker|dockerfile|buildkit|error|failed/i], redact, { fallback }),
      'Review the Docker build output in the logs, fix the reported failing instruction, then redeploy.'
    );
  }

  // 10. Health check failure.
  if (category === 'health_check' || phase === 'healthcheck' || /health check failed/i.test(combined)) {
    const isFrontend = component === 'frontend' || (!component && !(config && config.backend));
    const backend = config && config.backend ? config.backend : null;
    const port = backend && backend.port ? Number(backend.port) : null;
    const checkPath = backend && backend.healthCheckPath ? backend.healthCheckPath : '/';
    const runtimeEvidence = lines.filter((entry) => /\[runtime\]|\[frontend\]|\[backend\]|EADDR|ECONNREFUSED|error|exception|exited|listen|panic|fatal/i.test(entry.line));
    const evidence = uniqueEvidence((runtimeEvidence.length ? runtimeEvidence : lines).slice(-MAX_EVIDENCE_LINES), redact);
    const finalEvidence = evidence.length ? evidence : uniqueEvidence(fallback, redact);
    const hasRuntimeMessages = runtimeEvidence.length > 0;

    if (isFrontend) {
      return completed(
        'The frontend container started, but the web server did not answer the health check in time. The built static files may be missing, or nginx may have failed to start.',
        hasRuntimeMessages ? 82 : 76,
        finalEvidence,
        'Confirm the build produces the configured output directory and that index.html exists in it, then redeploy.'
      );
    }

    return completed(
      backend
        ? `The ${component ? `${component} ` : ''}container started, but the application did not answer the health check at "${checkPath}" on port ${port || 'configured port'} in time. It may still be starting, may listen on a different port or host, or may have crashed after startup.`
        : 'The deployed web server did not answer the health check in time. The built static files may be missing, or the web server may have failed to start.',
      hasRuntimeMessages ? 82 : 76,
      finalEvidence,
      backend
        ? `Verify that the backend start command, port (${port || 'configured port'}) and health check path ("${checkPath}") match the application, and that it listens on 0.0.0.0 inside the container, then redeploy.`
        : 'Confirm the build produces the configured output directory and that the web server can serve index.html, then redeploy.'
    );
  }

  // 11. Application build / compilation failure.
  if (category === 'build_failure' || /npm run build|yarn build|pnpm build|tsc|webpack|vite build/i.test(combined)) {
    const typeScriptErrors = lines.filter((entry) => TYPESCRIPT_ERROR_PATTERN.test(entry.line));
    if (typeScriptErrors.length) {
      return completed(
        'The TypeScript compiler rejected the project source, so the build could not complete.',
        84,
        uniqueEvidence(typeScriptErrors.slice(0, MAX_EVIDENCE_LINES), redact),
        'Fix the TypeScript errors listed in the logs (types, imports and compiler settings), then redeploy.'
      );
    }

    const detailed = genericErrorEvidence(lines, redact, { fallback });
    const hasOnlyGenericError = !logs.length || !lines.some((entry) => ERRORISH_PATTERNS.some((pattern) => pattern.test(entry.line))
      && !/npm run build failed with exit code/i.test(entry.line));

    if (hasOnlyGenericError) {
      return insufficient(
        'The build command exited with a non-zero status, but the captured output does not identify the specific build or compiler error.',
        38,
        detailed,
        'Re-run the build with full log capture and fix the first compiler/bundler error shown in the output.'
      );
    }

    return completed(
      'The application build or compilation step failed. The captured output contains the build error that stopped it.',
      72,
      detailed,
      'Fix the first build/compiler error shown in the logs and redeploy.'
    );
  }

  // 12. Worker lease expiry / timeout.
  if (category === 'worker_lease_expiry' || phase === 'timeout' || /lease expired/i.test(combined)) {
    return completed(
      'The worker stopped renewing the deployment job lease before it finished, so the server marked the deployment as failed.',
      82,
      pickEvidence(lines, [/lease|worker|timeout|expired/i], redact, { fallback }),
      'Check that the worker process is running and can reach the API, then retry the deployment once the worker is healthy.'
    );
  }

  // 13. Category-level fallbacks where the specific evidence is missing.
  if (category === 'dependency_install') {
    return insufficient(
      'Dependency installation failed, but the captured output does not identify the specific package, version or install command that caused it.',
      40,
      genericErrorEvidence(lines, redact, { fallback }),
      'Re-run the install with full output, check package.json and the lockfile for invalid or conflicting entries, then redeploy.'
    );
  }

  if (category === 'container_startup') {
    return insufficient(
      'The application container failed to start or remain running, but the captured output does not show a specific startup error.',
      42,
      genericErrorEvidence(lines, redact, { fallback }),
      'Inspect the container and runtime logs, check the start command and port mapping, then redeploy.'
    );
  }

  if (category === 'repository_clone') {
    return completed(
      'The repository could not be cloned, but the output does not distinguish between missing access, a missing repository and a network problem.',
      70,
      genericErrorEvidence(lines, redact, { fallback }),
      'Confirm the repository URL and branch exist, verify the GitHub connection has access, then redeploy.'
    );
  }

  // 14. Anything else is honestly unknown.
  const trimmedMessage = truncate(message, 300);
  return unknown(
    trimmedMessage
      ? `A specific root cause could not be determined from the available evidence. The reported failure ("${trimmedMessage}") did not match any known diagnosis rule.`
      : 'A specific root cause could not be determined: the captured evidence did not match any known diagnosis rule.',
    15,
    genericErrorEvidence(lines, redact, { fallback }),
    'Review the full deployment logs and the original error above. No rule-based diagnosis matched this failure, so the exact cause is unconfirmed.'
  );
}

module.exports = {
  analyze,
  ANALYSIS_STATUSES,
  MAX_LOG_LINES,
};
