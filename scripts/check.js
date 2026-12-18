'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const files = ['server.js', 'index.html', 'admin.html', 'showcase.html', 'sw.js'];
let failed = false;
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.js')) {
    try { new vm.Script(source, { filename: file }); console.log(`PASS ${file}`); }
    catch (error) { failed = true; console.error(`FAIL ${file}: ${error.message}`); }
    continue;
  }
  const scripts = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  let inlineCount = 0;
  for (const [, attrs, body] of scripts) {
    if (/\bsrc\s*=/.test(attrs) || !body.trim()) continue;
    inlineCount++;
    try { new vm.Script(body, { filename: `${file}#inline-${inlineCount}` }); }
    catch (error) { failed = true; console.error(`FAIL ${file} inline script ${inlineCount}: ${error.message}`); }
  }
  console.log(`PASS ${file} (${inlineCount} inline script${inlineCount === 1 ? '' : 's'})`);
}
if (failed) process.exitCode = 1;

const home = fs.readFileSync('index.html', 'utf8');
if (!home.includes('.assistant-panel{position:fixed!important') || !home.includes('#riouxThemeDock{position:fixed!important')) throw new Error('V23.7 floating widget positioning regression');
console.log('PASS V23.7 floating widget positioning');
const sw = fs.readFileSync('sw.js', 'utf8');
if (!sw.includes('rioux-v23-7-ai-admin-showcase-fix')) throw new Error('V23.7 service-worker cache version is stale');
const admin = fs.readFileSync('admin.html', 'utf8');
if (/id="user"[^>]*value=/.test(admin)) throw new Error('Admin username must not be hardcoded in the login form');
if (!admin.includes('ADMIN_USERNAME')) throw new Error('Admin username configuration hint is missing');
if (!fs.readFileSync('server.js', 'utf8').includes('RIOUX V23.7.0 running on port')) throw new Error('Server startup version banner is stale');
console.log('PASS V23.7 cache version, configurable admin login and startup banner');
