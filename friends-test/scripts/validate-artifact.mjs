import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';
import { checkAuth } from '../tests/passkeys.test.mjs';
import assert from 'node:assert/strict';
const mf = new Miniflare(
  convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: 'dist/worker.mjs',
    compatibilityDate: '2026-12-17',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  }),
);
try {
  const db = await mf.getD1Database('DB');
  for (const migration of ['0000_ride_groups', '0001_passkeys', '0002_safety']) {
    const sql = readFileSync('drizzle/' + migration + '.sql', 'utf8').replace(/^--.*$/gm, '');
    for (const statement of sql.split(';').filter((s) => s.trim())) await db.prepare(statement).run();
  }
  await checkAuth(async (req) =>
    mf.dispatchFetch(req.url, {
      method: req.method,
      headers: Object.fromEntries(req.headers),
      body: await req.text(),
    }),
  );
  for (const path of ['/', '/ui.js', '/passkeys.js', '/drive.svg', '/mark.svg']) {
    const res = await mf.dispatchFetch('https://carpool.example.test' + path);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.doesNotMatch(text, /chatgpt\.site|Sign in with ChatGPT/i);
    if (path.endsWith('.svg')) {
      assert.equal(res.headers.get('Content-Type'), 'image/svg+xml');
      assert.ok(text.startsWith('<svg'));
    }
    if (path === '/') {
      assert.match(text, /RideMates/);
      assert.doesNotMatch(text, /ACCOUNT_STATE|APP_STYLES|TYPEFACE/);
    }
    if (path === '/ui.js') assert.match(text, /practiceBoard/);
    if (path === '/passkeys.js') assert.match(text, /SimpleWebAuthnBrowser/);
  }
  console.log('Passkey, session and group test passed in workerd.');
} finally {
  await mf.dispose();
}
