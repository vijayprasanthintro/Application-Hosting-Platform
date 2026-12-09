'use strict';

/**
 * Deployment retry policy.
 *
 * Only genuinely transient failures are eligible for an automatic retry.
 * Permanent configuration, authentication and repository errors are never
 * retried — the user must fix the underlying problem first.
 */

const RETRYABLE_CATEGORIES = new Set([
  'worker_lease_expiry',
  'health_check',
]);

const PERMANENT_CLONE_KINDS = new Set(['auth', 'not_found', 'permission', 'unknown']);
const RETRYABLE_CLONE_KINDS = new Set(['network', 'timeout']);

const MAX_ATTEMPTS = {
  deploy: 2,
  stop: 1,
  restart: 1,
};

/**
 * Decide whether a failed deploy job may be requeued automatically.
 * @param {object} failure
 * @param {string} [failure.category] Stage 1 failure category
 * @param {string} [failure.kind] worker-reported sub-kind (e.g. clone kind)
 * @param {string} [failure.phase] deployment phase
 */
function isRetryableFailure(failure = {}) {
  const category = String(failure.category || '').toLowerCase();
  const kind = String(failure.kind || '').toLowerCase();
  const phase = String(failure.phase || '').toLowerCase();

  if (PERMANENT_CLONE_KINDS.has(kind)) return false;
  if (kind === 'auth' || kind === 'permission' || kind === 'not_found') return false;

  if (category === 'repository_clone') {
    // Network-level clone failures are the only clone errors worth retrying.
    return RETRYABLE_CLONE_KINDS.has(kind) || (!kind && /network|timeout|timed out|resolve host/i.test(String(failure.message || '')));
  }

  if (RETRYABLE_CATEGORIES.has(category)) return true;

  // Timeout/lease phases are transient by definition.
  if (phase === 'timeout' || category === 'worker_lease_expiry') return true;

  // Dependency installs, builds, docker image builds, config and auth errors
  // are deterministic — retrying them just wastes time and confuses logs.
  return false;
}

function maxAttemptsFor(type) {
  return MAX_ATTEMPTS[type] || 1;
}

module.exports = { isRetryableFailure, maxAttemptsFor, MAX_ATTEMPTS };
