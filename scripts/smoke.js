'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rioux-v23-1-smoke-'));
  const probe = require('node:net').createServer();
  await new Promise((resolve, reject) => probe.listen(0, '127.0.0.1', resolve).once('error', reject));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const env = { ...process.env, PORT: String(port), DATA_DIR: dataDir,
    ADMIN_USERNAME: 'smoke-admin', ADMIN_PASSWORD: 'Smoke_Test_Pass_2026!' };
  const child = spawn(process.execPath, ['server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => logs += chunk);
  child.stderr.on('data', chunk => logs += chunk);
  const base = `http://127.0.0.1:${port}`;
  const call = async (route, method = 'GET', body, cookie = '') => {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    const response = await fetch(base + route, { method, headers,
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null),
      cookie: response.headers.get('set-cookie') || '' };
  };
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) throw new Error(`Server exited early: ${logs}`);
      try { const r = await fetch(base + '/api/public/status'); if (r.ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    assert.ok(ready, `Server did not become ready: ${logs}`);
    const status = await call('/api/public/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.version, '23.7.0');
    for (const page of ['/', '/admin.html', '/showcase.html']) {
      const r = await fetch(base + page); assert.equal(r.status, 200, `${page} should load`);
    }
    for (const file of ['/server.js', '/package.json', '/.env.example', '/data/rioux.sqlite']) {
      const r = await fetch(base + file); assert.equal(r.status, 404, `${file} must remain private`);
    }
    const ai = await call('/api/assistant/chat', 'POST', { message: 'How can I order a website?' });
    assert.equal(ai.status, 200); assert.ok(ai.body.answer); assert.equal(ai.body.mode, 'site');
    assert.equal((await call('/api/admin/data')).status, 401);
    assert.equal((await call('/api/admin/login', 'POST', { username: 'wrong', password: 'wrong' })).status, 401);
    const admin = await call('/api/admin/login', 'POST', { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD });
    assert.equal(admin.status, 200);
    const adminCookie = admin.cookie.split(';')[0];
    assert.equal((await call('/api/admin/session', 'GET', undefined, adminCookie)).status, 200);
    assert.equal((await call('/api/admin/data', 'GET', undefined, adminCookie)).status, 200);
    assert.equal((await call('/api/admin/portfolio', 'POST', { title: 'Smoke portfolio', image: 'javascript:alert(1)' }, adminCookie)).status, 400);
    assert.equal((await call('/api/admin/portfolio', 'POST', { title: 'Smoke portfolio', image: 'https://example.test/image.png' }, adminCookie)).status, 201);
    const adminData = await call('/api/admin/data', 'GET', undefined, adminCookie);
    assert.ok(adminData.body.portfolio.some(item => item.title === 'Smoke portfolio'));

    const registered = await call('/api/client/register', 'POST',
      { name: 'Smoke User', email: 'smoke@example.test', password: 'Client_Test_Pass_2026!' });
    assert.equal(registered.status, 201);
    const clientCookie = registered.cookie.split(';')[0];
    assert.equal((await call('/api/client/session', 'GET', undefined, clientCookie)).status, 200);
    assert.equal((await call('/api/client/dashboard', 'GET', undefined, clientCookie)).status, 200);

    const order = await call('/api/orders', 'POST',
      { name: 'Smoke User', phone: '0550000000', service: 'Website check', email: 'smoke@example.test' }, clientCookie);
    assert.equal(order.status, 201);
    const reference = order.body.reference;
    assert.match(reference, /^RX-[A-F0-9]{8}$/);
    assert.equal((await call('/api/track?ref=' + encodeURIComponent(reference))).status, 200);
    assert.equal((await call('/api/track?ref=RX-INVALID')).status, 404);
    assert.equal((await call('/api/admin/orders', 'PATCH',
      { reference, status: 'working' }, adminCookie)).status, 200);
    const tracked = await call('/api/track?ref=' + encodeURIComponent(reference));
    assert.equal(tracked.body.status, 'working');
    assert.equal(tracked.body.statusLabel, 'قيد التنفيذ');
    console.log('PASS isolated HTTP smoke tests: pages, API version, admin auth, client auth, order creation/tracking/update, private-file protection');
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve).unref());
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})().catch(error => { console.error('FAIL smoke test:', error); process.exitCode = 1; });
