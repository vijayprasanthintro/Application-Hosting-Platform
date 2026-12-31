'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');
const { isIP } = require('node:net');
const { testIdentity } = require('./isolation');
const root = path.resolve(__dirname, '../../..');
if (process.env.NODE_ENV !== 'test') {
  for (const file of ['.env', 'server/.env']) dotenv.config({ path: path.join(root, file) });
}

function settings(env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';
  const check = (ok, name) => { if (!ok) throw new Error('Missing or invalid setting: ' + name); };
  check(['development', 'test', 'production'].includes(nodeEnv), 'NODE_ENV');
  const number = (key, fallback, max) => {
    const n = Number(env[key] || fallback);
    check(Number.isSafeInteger(n) && n > 0 && n <= max, key);
    return n;
  };
  const deployMode = env.VISABEL_DEPLOY_MODE || 'simulator';
  check(['simulator','docker'].includes(deployMode),'VISABEL_DEPLOY_MODE');
  check(deployMode !== 'docker' || !!env.WORKER_SHARED_SECRET,'WORKER_SHARED_SECRET');
  const port = number('PORT', 5050, 65535);
  const host = env.API_HOST || '127.0.0.1';
  check(isIP(host), 'API_HOST');
  const jwtExpiresIn = env.JWT_EXPIRES_IN || '7d';
  check(/^[1-9]\d{0,5}[smhd]$/.test(jwtExpiresIn), 'JWT_EXPIRES_IN');
  const cookieSecure = env.COOKIE_SECURE === 'true';
  check(!env.COOKIE_SECURE || ['true','false'].includes(env.COOKIE_SECURE), 'COOKIE_SECURE');
  const endpoint = (name, fallback, originOnly = false) => {
    let url;
    try { url = new URL(env[name] || fallback); } catch { check(false, name); }
    check(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
      !url.search && !url.hash && (!isProduction || url.protocol === 'https:') &&
      (!originOnly || url.pathname === '/'), name);
    return originOnly ? url.origin : url.href;
  };
  const clientOrigin = endpoint('CLIENT_ORIGIN','http://127.0.0.1:5173',true);
  const appUrl = endpoint('APP_URL','http://127.0.0.1:' + port,true);
  const githubClientId = (env.GITHUB_CLIENT_ID || '').trim();
  const githubClientSecret = (env.GITHUB_CLIENT_SECRET || '').trim();
  check(!!githubClientId === !!githubClientSecret, 'GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET');
  const ephemeral = () => crypto.randomBytes(32).toString('hex');
  for (const name of ['JWT_SECRET','WORKER_SHARED_SECRET','ENCRYPTION_KEY']) {
    if (isProduction || env[name]) check((env[name] || '').trim().length >= 32 &&
      !/^(replace|change|example|your[-_]|<)/i.test(env[name]), name);
  }
  if (isProduction) {
    check(cookieSecure, 'COOKIE_SECURE');
    check(new Set([env.JWT_SECRET, env.WORKER_SHARED_SECRET, env.ENCRYPTION_KEY]).size === 3, 'independent secrets');
    check(env.MONGODB_URI && env.MONGODB_DB_NAME, 'MONGODB_URI / MONGODB_DB_NAME');
  }
  const jwtSecret = env.JWT_SECRET || ephemeral();
  const workerSecret = env.WORKER_SHARED_SECRET || ephemeral();
  const encryptionKey = crypto.createHash('sha256').update(env.ENCRYPTION_KEY || jwtSecret).digest();
  const mongoUri = isTest ? testIdentity(env).uri : env.MONGODB_URI || 'mongodb://127.0.0.1:27017/visabel_dev';
  let parsed;
  try { parsed = new URL(mongoUri); } catch { check(false, 'MONGODB_URI'); }
  check(['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) && !!parsed.hostname, 'MONGODB_URI');
  const dbName = parsed.pathname.slice(1);
  check(/^[a-zA-Z0-9_-]{1,63}$/.test(dbName) && !['local','admin','config'].includes(dbName.toLowerCase()) &&
    (isTest || (!/^visabel_test/i.test(dbName) && (!env.MONGODB_DB_NAME || dbName === env.MONGODB_DB_NAME))), 'MONGODB_DB_NAME');
  const dnsServers = (env.VISABEL_DNS_SERVERS || '').split(',').map(v => v.trim()).filter(Boolean);
  check(!dnsServers.length || (nodeEnv === 'development' && dnsServers.every(v => isIP(v))), 'VISABEL_DNS_SERVERS');
  return {
    deployMode, nodeEnv, isProduction, isTest, host, port, mongoUri, dbName, dnsServers, jwtSecret, jwtExpiresIn,
    workerSecret, encryptionKey, clientOrigin, appUrl, cookieSecure,
    github: { clientId: githubClientId, clientSecret: githubClientSecret,
      callbackUrl: endpoint('GITHUB_CALLBACK_URL', appUrl + '/api/github/callback'), enabled: !!githubClientId },
    rateLimit: { authWindowMs: 900000, authMax: number('AUTH_RATE_LIMIT',30,100000),
      apiWindowMs: 60000, apiMax: number('API_RATE_LIMIT',600,1000000) },
  };
}
module.exports = settings(process.env);
module.exports.settings = settings;
