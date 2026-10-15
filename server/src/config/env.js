const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

const rootDir = path.resolve(__dirname, '..', '..', '..');
const rootEnvFile = path.join(rootDir, '.env');
if (fs.existsSync(rootEnvFile)) dotenv.config({ path: rootEnvFile });
dotenv.config({ path: path.join(rootDir, 'server', '.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

function warn(message) {
  if (!isTest) console.warn(`[visabel:env] ${message}`);
}

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (isProduction) throw new Error('JWT_SECRET is required when NODE_ENV=production');
  jwtSecret = crypto.randomBytes(32).toString('hex');
  warn(`JWT_SECRET not set — generated an ephemeral development secret. Sessions reset on restart; add JWT_SECRET to .env.`);
}

let workerSecret = process.env.WORKER_SHARED_SECRET;
if (!workerSecret) {
  if (isProduction) throw new Error('WORKER_SHARED_SECRET is required when NODE_ENV=production');
  workerSecret = 'visabel-dev-worker-secret-do-not-use-in-production';
  warn('WORKER_SHARED_SECRET not set — using the built-in development secret.');
}

let encryptionMaterial = process.env.ENCRYPTION_KEY;
if (!encryptionMaterial) {
  if (isProduction) throw new Error('ENCRYPTION_KEY is required when NODE_ENV=production');
  encryptionMaterial = jwtSecret;
  warn('ENCRYPTION_KEY not set — deriving the encryption key from JWT_SECRET (development only).');
}

const port = Number(process.env.PORT || 5000);

const githubClientId = (process.env.GITHUB_CLIENT_ID || '').trim();
const githubClientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();

const config = {
  nodeEnv,
  isProduction,
  isTest,
  port,
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/visabel',
  testMongoUri: process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/visabel_test',
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  workerSecret,
  encryptionKey: crypto.createHash('sha256').update(String(encryptionMaterial)).digest(),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  appUrl: process.env.APP_URL || `http://localhost:${port}`,
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  github: {
    clientId: githubClientId,
    clientSecret: githubClientSecret,
    callbackUrl: process.env.GITHUB_CALLBACK_URL || `http://localhost:${port}/api/github/callback`,
    enabled: Boolean(githubClientId && githubClientSecret),
  },
  rateLimit: {
    authWindowMs: 15 * 60 * 1000,
    authMax: Number(process.env.AUTH_RATE_LIMIT || 30),
    apiWindowMs: 60 * 1000,
    apiMax: Number(process.env.API_RATE_LIMIT || 600),
  },
};

module.exports = config;
