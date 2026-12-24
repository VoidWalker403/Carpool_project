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
  const origin = 'https://carpool.example.test';
  const root = await mf.dispatchFetch(origin + '/');
  assert.match(root.headers.get('permissions-policy'), /geolocation=\(self\)/);
  assert.equal((await (await mf.dispatchFetch(origin + '/ready')).json()).ready, true);
  const map = await mf.dispatchFetch(origin + '/street-map');
  assert.match(map.headers.get('content-security-policy'), /sandbox allow-scripts/);
  const stopped = await mf.dispatchFetch(origin + '/sandbox-webhook', { method: 'POST', body: '{}' });
  assert.equal(stopped.status, 404);
  const route = await mf.dispatchFetch(origin + '/api', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-carpool': '1' },
    body: JSON.stringify({ action: 'autoQuote', points: [0, 1], service: 'Airport', split: 2 }),
  });
  assert.ok((await route.json()).options[0].share > 0);
  const photo = await mf.dispatchFetch(origin + '/jaipur.webp');
  assert.equal(photo.headers.get('content-type'), 'image/webp');
  const image = Buffer.from(await photo.arrayBuffer());
  assert.equal(image.toString('ascii', 8, 12), 'WEBP');
  assert.deepEqual(image, readFileSync('worker/jaipur.webp'));
  const manifest = await mf.dispatchFetch(origin + '/manifest.webmanifest');
  assert.equal((await manifest.json()).start_url, '/');
  const quote = await mf.dispatchFetch(origin + '/api', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-carpool': '1' },
    body: JSON.stringify({ action: 'estimate', metres: 12000, minutes: 30, split: 2, service: 'City' }),
  });
  assert.equal(quote.status, 200);
  assert.equal((await quote.json()).options[0].share, 11750);
  console.log('Passkey, session, group, assets and public estimate passed in workerd.');
} finally {
  await mf.dispose();
}
