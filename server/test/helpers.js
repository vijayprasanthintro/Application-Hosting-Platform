process.env.NODE_ENV = 'test';

const mongoose = require('mongoose');
const {verifyTestDatabase}=require('../src/config/isolation');
const config = require('../src/config/env');
const createApp = require('../src/app');
const { resetLimiters } = require('../src/middleware/rateLimit');

let server;
let baseUrl;

async function startTestServer() {
  await require('../src/config/db').connectDB();
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  return baseUrl;
}

async function stopTestServer() {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
}

async function resetDatabase() {
  await verifyTestDatabase(mongoose.connection, process.env);
  const collections = await mongoose.connection.db.collections();
  for (const collection of collections) await collection.deleteMany({});
  resetLimiters();
}

async function apiFetch(path, { method = 'GET', body, cookies = {}, headers = {} } = {}) {
  const jar = { ...cookies };
  const cookieHeader = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(jar.visabel_csrf ? { 'X-CSRF-Token': jar.visabel_csrf } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });

  const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const [pair] = raw.split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) jar[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }

  let json = null;
  const text = await response.text();
  if (text) { try { json = JSON.parse(text); } catch { json = { raw: text }; } }
  return { status: response.status, body: json, cookies: jar, headers: response.headers };
}

async function createUserClient({ name = 'Test User', email, password = 'Password123' } = {}) {
  const finalEmail = email || `user-${Date.now()}-${Math.floor(Math.random() * 1e6)}@visabel.test`;
  const csrfRes = await apiFetch('/api/auth/csrf');
  const cookies = csrfRes.cookies;
  const res = await apiFetch('/api/auth/register', {
    method: 'POST',
    body: { name, email: finalEmail, password },
    cookies,
  });
  if (res.status !== 201) throw new Error(`Registration failed: ${JSON.stringify(res.body)}`);
  return { user: res.body.user, cookies: res.cookies, email: finalEmail, password };
}

async function workerHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${config.workerSecret}`,
    'X-Visabel-Worker-Id': extra.workerId || `test-worker-${Math.floor(Math.random() * 1e6)}`,
  };
}

const leases = new Map();
async function workerFetch(path, { method = 'GET', body, workerId, leaseId, executor='docker' } = {}) {
  if (path.endsWith('/pending')) await workerFetch('/api/worker/v1/heartbeat',{method:'POST',workerId,body:{executor}});
  const headers = await workerHeaders({ workerId });
  const lease = leaseId ?? leases.get(workerId+'/'+path.split('/')[5]);
  if (lease) headers['X-Visabel-Lease']=lease;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  if (text) { try { json = JSON.parse(text); } catch { json = { raw: text }; } }
  if (json?.job?.leaseId) leases.set(workerId+'/'+json.payload.jobId,json.job.leaseId);
  return { status: response.status, body: json, workerId: headers['X-Visabel-Worker-Id'] };
}

module.exports = {
  startTestServer, stopTestServer, resetDatabase, apiFetch, createUserClient,
  workerFetch, workerHeaders, config, baseUrl: () => baseUrl,
};
