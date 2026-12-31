const { redactLine } = require('./redaction');

const CATEGORIES = Object.freeze({
  REPOSITORY_CLONE: 'repository_clone',
  DEPENDENCY_INSTALL: 'dependency_install',
  BUILD_FAILURE: 'build_failure',
  ENVIRONMENT_CONFIGURATION: 'environment_configuration',
  DOCKER_IMAGE_BUILD: 'docker_image_build',
  CONTAINER_STARTUP: 'container_startup',
  HEALTH_CHECK: 'health_check',
  WORKER_LEASE_EXPIRY: 'worker_lease_expiry',
  INVALID_PROJECT_CONFIGURATION: 'invalid_project_configuration',
  DISK_SPACE_EXHAUSTED: 'DISK_SPACE_EXHAUSTED',
  DOCKER_STORAGE_EXHAUSTED: 'DOCKER_STORAGE_EXHAUSTED',
  BUILD_WORKSPACE_FULL: 'BUILD_WORKSPACE_FULL',
  INODE_EXHAUSTED: 'INODE_EXHAUSTED',
  STORAGE_PERMISSION_DENIED: 'STORAGE_PERMISSION_DENIED',
  UNKNOWN: 'unknown',
});

const STORAGE_PATTERNS = [
  /no space left on device/i,
  /\bENOSPC\b/,
  /disk quota exceeded/i,
  /not enough (?:free )?disk space/i,
  /insufficient (?:free )?disk space/i,
];

const CLONE_PATTERNS = [
  /fatal:\s*could not read/i,
  /authentication failed/i,
  /repository not found/i,
  /could not read from remote repository/i,
  /Permission denied \(publickey\)/i,
  /Invalid username or password/i,
  /git.*clone.*failed/i,
  /remote:.*not found/i,
];

const DEPENDENCY_PATTERNS = [
  /npm\s+err!/i,
  /pnpm.*err/i,
  /yarn.*error/i,
  /ENOENT.*package\.json/i,
  /no such file.*package\.json/i,
  /Cannot find module/i,
  /ERESOLVE/i,
  /install.*failed/i,
];

const ENV_PATTERNS = [
  /missing.*env/i,
  /environment.*required/i,
  /process\.env\.[A-Z_]+.*undefined/i,
  /JWT_SECRET.*required/i,
  /WORKER_SHARED_SECRET.*required/i,
  /ENCRYPTION_KEY.*required/i,
  /Invalid environment/i,
];

const DOCKER_BUILD_PATTERNS = [
  /docker.*build.*failed/i,
  /failed to build/i,
  /Step .* :.*ERROR/i,
];

const CONTAINER_PATTERNS = [
  /port.*already in use/i,
  /bind.*address already in use/i,
  /EADDRINUSE/i,
  /docker.*run.*failed/i,
  /container.*failed to start/i,
  /failed to start container/i,
];

function normalizeText(...parts) {
  const out = parts
    .filter((p) => p !== undefined && p !== null)
    .map((p) => String(p))
    .join('\n');
  return out;
}

function redactEvidence(text) {
  if (!text) return null;
  let out = String(text);
  out = redactLine(out, []);
  if (out.length > 500) out = out.slice(0, 497) + '...';
  return out;
}

function matchesAny(text, patterns) {
  return patterns.some((re) => re.test(text));
}

function classify({ phase, message, errorMessage, logsSnippet } = {}) {
  const msg = normalizeText(phase, message, errorMessage);
  const logs = normalizeText(logsSnippet);
  const combined = normalizeText(msg, logs);

  if (phase === 'timeout' || /lease expired/i.test(combined)) {
    return {
      category: CATEGORIES.WORKER_LEASE_EXPIRY,
      explanation: 'Worker lease expired before job completion.',
      phase: phase || 'timeout',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  // Storage exhaustion is a direct fatal error and must never be classified as
  // a GitHub authentication / clone problem (it commonly happens *during* clone).
  if (matchesAny(combined, STORAGE_PATTERNS)) {
    const inode = /inode/i.test(combined) || /INODE_EXHAUSTED/.test(combined);
    const dockerStorage = /docker|buildkit|overlay|failed to solve|image/i.test(combined);
    const category = inode
      ? CATEGORIES.INODE_EXHAUSTED
      : (dockerStorage ? CATEGORIES.DOCKER_STORAGE_EXHAUSTED : CATEGORIES.BUILD_WORKSPACE_FULL);
    return {
      category,
      explanation: inode
        ? 'The build filesystem ran out of inodes.'
        : dockerStorage
          ? 'Docker storage (images/build cache) is exhausted.'
          : 'The build workspace filesystem is full.',
      phase: phase || 'clone',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }
  if (/EACCES|permission denied|read-only file system/i.test(combined)
    && /workspace|build root|visabel-builds|VISABEL_BUILD_DIR/i.test(combined)) {
    return {
      category: CATEGORIES.STORAGE_PERMISSION_DENIED,
      explanation: 'The build workspace is not writable by the worker process.',
      phase: phase || 'clone',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (phase === 'healthcheck' || /health check failed/i.test(combined)) {
    return {
      category: CATEGORIES.HEALTH_CHECK,
      explanation: 'Deployment failed health check after startup.',
      phase: phase || 'healthcheck',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (phase === 'config') {
    if (matchesAny(combined, ENV_PATTERNS)) {
      return {
        category: CATEGORIES.ENVIRONMENT_CONFIGURATION,
        explanation: 'Missing or invalid environment configuration.',
        phase: 'config',
        confidence: 'high',
        evidence: redactEvidence(message || errorMessage),
      };
    }
    return {
      category: CATEGORIES.INVALID_PROJECT_CONFIGURATION,
      explanation: 'Invalid or unsupported project/deployment configuration.',
      phase: 'config',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (matchesAny(combined, CLONE_PATTERNS)) {
    return {
      category: CATEGORIES.REPOSITORY_CLONE,
      explanation: 'Repository clone or access failed.',
      phase: phase || null,
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (matchesAny(combined, DOCKER_BUILD_PATTERNS) || (/docker.*build/i.test(combined) && /failed|error/i.test(combined))) {
    return {
      category: CATEGORIES.DOCKER_IMAGE_BUILD,
      explanation: 'Docker image build failed.',
      phase: phase || 'build',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (matchesAny(combined, CONTAINER_PATTERNS)) {
    return {
      category: CATEGORIES.CONTAINER_STARTUP,
      explanation: 'Container startup or port-binding failed.',
      phase: phase || 'deploying',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (matchesAny(combined, ENV_PATTERNS)) {
    return {
      category: CATEGORIES.ENVIRONMENT_CONFIGURATION,
      explanation: 'Missing or invalid environment configuration.',
      phase: phase || null,
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  // Dependency install errors
  if (/npm\s+err!/i.test(combined) || /pnpm.*err/i.test(combined) || /yarn.*error/i.test(combined) || /ERESOLVE/i.test(combined) || /Cannot find module/i.test(combined)) {
    // If it's clearly a build error (has build command and build-specific errors), be careful
    if (/npm run build.*err|build.*failed|tsc.*error/i.test(combined) && !/install|ci/i.test(combined.split(/npm run build/i)[0] || '')) {
      // might be build, but check - usually npm ERR! during build is build failure
      // but the test says "npm ERR! code ERESOLVE" should be dependency_install
      if (/ERESOLVE/i.test(combined)) {
        return {
          category: CATEGORIES.DEPENDENCY_INSTALL,
          explanation: 'Dependency installation failed.',
          phase: phase || 'build',
          confidence: 'high',
          evidence: redactEvidence(message || errorMessage),
        };
      }
    }
    // Default npm/pnpm/yarn errors during install context or resolution errors
    if (/ERESOLVE|peer dep|install/i.test(combined) || /npm\s+err!/i.test(combined)) {
      // If no explicit build command failure, classify as dependency install for resolution/install errors
      if (/ERESOLVE/i.test(combined)) {
        return {
          category: CATEGORIES.DEPENDENCY_INSTALL,
          explanation: 'Dependency installation failed.',
          phase: phase || 'build',
          confidence: 'high',
          evidence: redactEvidence(message || errorMessage),
        };
      }
    }
  }

  const hasInstallKeyword = matchesAny(combined, [/npm install/i, /pnpm install/i, /yarn install/i, /npm ci/i]);
  const hasBuildKeyword = matchesAny(combined, [/npm run build/i, /yarn build/i, /pnpm build/i, /tsc/i, /webpack/i, /vite build/i]);

  if (hasInstallKeyword && !hasBuildKeyword && (/failed|err!/i.test(combined) || matchesAny(combined, DEPENDENCY_PATTERNS))) {
    return {
      category: CATEGORIES.DEPENDENCY_INSTALL,
      explanation: 'Dependency installation failed.',
      phase: phase || 'build',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (hasBuildKeyword && /failed|error|exit code [1-9]/i.test(combined) && !/ERESOLVE/i.test(combined)) {
    return {
      category: CATEGORIES.BUILD_FAILURE,
      explanation: 'Application build failed.',
      phase: phase || 'build',
      confidence: 'high',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (/compil.*error|compile.*fail|syntax error/i.test(combined) && phase !== 'config') {
    return {
      category: CATEGORIES.BUILD_FAILURE,
      explanation: 'Application build or compilation failed.',
      phase: phase || 'build',
      confidence: 'medium',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  if (combined.trim()) {
    return {
      category: CATEGORIES.UNKNOWN,
      explanation: 'Deployment failed with unclassified error.',
      phase: phase || null,
      confidence: 'low',
      evidence: redactEvidence(message || errorMessage),
    };
  }

  return {
    category: CATEGORIES.UNKNOWN,
    explanation: 'Deployment failed with insufficient error evidence for classification.',
    phase: phase || null,
    confidence: 'low',
    evidence: null,
  };
}

module.exports = { classify, CATEGORIES };
