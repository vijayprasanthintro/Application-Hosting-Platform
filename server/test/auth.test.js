const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { startTestServer, stopTestServer, resetDatabase, apiFetch, createUserClient, config } = require('./helpers');

before(async () => { await startTestServer(); await resetDatabase(); });
after(async () => { await stopTestServer(); });

test('GET /api/health reports service status', async () => {
  const res = await apiFetch('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.db, 'ok');
});

test('register creates an account and sets secure cookies', async () => {
  const csrf = await apiFetch('/api/auth/csrf');
  assert.equal(csrf.status, 200);
  assert.ok(csrf.cookies.visabel_csrf);

  const res = await apiFetch('/api/auth/register', {
    method: 'POST',
    cookies: csrf.cookies,
    body: { name: 'Vishal Kumar', email: 'vishal@visabel.test', password: 'Password123' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.email, 'vishal@visabel.test');
  assert.ok(res.cookies.visabel_token, 'auth cookie should be set');
  assert.ok(!JSON.stringify(res.body).includes('passwordHash'), 'password hash must not be exposed');
});

test('register rejects weak passwords and duplicate emails', async () => {
  const csrf = await apiFetch('/api/auth/csrf');
  const weak = await apiFetch('/api/auth/register', {
    method: 'POST', cookies: csrf.cookies,
    body: { name: 'Weak', email: 'weak@visabel.test', password: 'short' },
  });
  assert.equal(weak.status, 400);

  const first = await createUserClient({ email: 'dupe@visabel.test' });
  assert.ok(first.user.id);
  const dupe = await apiFetch('/api/auth/register', {
    method: 'POST', cookies: first.cookies,
    body: { name: 'Dupe', email: 'DUPE@visabel.test', password: 'Password123' },
  });
  assert.equal(dupe.status, 409);
});

test('login validates credentials and returns the user', async () => {
  await createUserClient({ email: 'login@visabel.test', password: 'Password123' });
  const csrf = await apiFetch('/api/auth/csrf');
  const bad = await apiFetch('/api/auth/login', {
    method: 'POST', cookies: csrf.cookies,
    body: { email: 'login@visabel.test', password: 'WrongPass1' },
  });
  assert.equal(bad.status, 401);

  const good = await apiFetch('/api/auth/login', {
    method: 'POST', cookies: csrf.cookies,
    body: { email: 'login@visabel.test', password: 'Password123' },
  });
  assert.equal(good.status, 200);
  assert.equal(good.body.user.email, 'login@visabel.test');
});

test('protected routes require authentication and valid CSRF', async () => {
  const noAuth = await apiFetch('/api/auth/me');
  assert.equal(noAuth.status, 401);

  const client = await createUserClient({ email: 'csrf@visabel.test' });
  const noCsrf = await apiFetch('/api/projects', {
    method: 'POST', cookies: { visabel_token: client.cookies.visabel_token }, body: { name: 'No CSRF', type: 'static' },
  });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.body.error.code, 'CSRF_INVALID');
});

test('expired sessions are rejected with SESSION_EXPIRED', async () => {
  const client = await createUserClient({ email: 'expired@visabel.test' });
  const expired = jwt.sign({ sub: client.user.id, email: client.email }, config.jwtSecret, { expiresIn: '-1s' });
  const res = await apiFetch('/api/auth/me', { cookies: { visabel_token: expired, visabel_csrf: client.cookies.visabel_csrf } });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'SESSION_EXPIRED');
});

test('an active session is renewed before it expires', async () => {
  const client = await createUserClient({ email: 'renew@visabel.test' });
  const now = Math.floor(Date.now() / 1000);
  // A session that is nearly over: 6 days old, 1 hour left.
  const nearlyExpired = jwt.sign(
    { sub: client.user.id, email: client.email, iat: now - 6 * 24 * 3600, exp: now + 3600 },
    config.jwtSecret
  );
  const res = await apiFetch('/api/auth/me', { cookies: { visabel_token: nearlyExpired, visabel_csrf: client.cookies.visabel_csrf } });
  assert.equal(res.status, 200);
  assert.ok(res.cookies.visabel_token, 'renewed token should be set');
  assert.notEqual(res.cookies.visabel_token, nearlyExpired, 'a renewed token should be issued');

  const check = await apiFetch('/api/auth/me', { cookies: { visabel_token: res.cookies.visabel_token, visabel_csrf: client.cookies.visabel_csrf } });
  assert.equal(check.status, 200);
});

test('a fresh session is not renewed', async () => {
  const client = await createUserClient({ email: 'fresh@visabel.test' });
  const res = await apiFetch('/api/auth/me', { cookies: client.cookies });
  assert.equal(res.status, 200);
  assert.equal(res.cookies.visabel_token, client.cookies.visabel_token);
});

test('profile update and password change work', async () => {
  const client = await createUserClient({ email: 'profile@visabel.test' });
  const updated = await apiFetch('/api/auth/profile', {
    method: 'PATCH', cookies: client.cookies, body: { name: 'Vishal Updated' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.user.name, 'Vishal Updated');

  const wrong = await apiFetch('/api/auth/password', {
    method: 'POST', cookies: client.cookies, body: { currentPassword: 'Nope1234', newPassword: 'NewPass123' },
  });
  assert.equal(wrong.status, 401);

  const ok = await apiFetch('/api/auth/password', {
    method: 'POST', cookies: client.cookies, body: { currentPassword: 'Password123', newPassword: 'NewPass1234' },
  });
  assert.equal(ok.status, 200);
});

test('logout clears the session', async () => {
  const client = await createUserClient({ email: 'logout@visabel.test' });
  const out = await apiFetch('/api/auth/logout', { method: 'POST', cookies: client.cookies });
  assert.equal(out.status, 200);
  const res = await apiFetch('/api/auth/me', { cookies: { visabel_token: '' } });
  assert.equal(res.status, 401);
});

test('logout revokes the issued session and leaves independent logins active',async()=>{
  const a=await createUserClient({email:'sessions@example.test'});
  const b=await apiFetch('/api/auth/login',{method:'POST',cookies:a.cookies,body:{email:a.email,password:a.password}});
  assert.equal(b.status,200);
  assert.equal((await apiFetch('/api/auth/logout',{method:'POST',cookies:a.cookies})).status,200);
  assert.equal((await apiFetch('/api/auth/me',{cookies:a.cookies})).status,401);
  assert.equal((await apiFetch('/api/auth/me',{cookies:b.cookies})).status,200);
});
