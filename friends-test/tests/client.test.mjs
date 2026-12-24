import { issueSession } from '../worker/auth.js';
// Exercise the same UI script and Worker as the hosted site with isolated
// browser state and a simulated identity gateway. No real accounts or network.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import app from '../worker/index.js';
import { database } from '../scripts/local-db.mjs';
const origin = 'https://rides.test';
async function phone(DB, user, path = '/', storage = new Map()) {
  const url = new URL(path, origin);
  url.replace = (next) => {
    url.href = new URL(next, url).href;
  };
  const identity = user ? { cookie: (await issueSession(DB, user)).split(';')[0] } : {};
  const load = (p, opts = {}) =>
    app.fetch(new Request(new URL(p, url), { ...opts, headers: { ...identity, ...opts.headers, origin } }), {
      DB,
    });
  const home = await load('/');
  const html = await home.text();
  assert.equal(home.headers.get('cache-control'), 'no-store');
  assert(!html.includes('@example.invalid'));
  assert.match(html, user ? /data-auth="yes"/ : /data-auth="no"/);
  const source = await (await load('/ui.js')).text();
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id))
      elements.set(id, {
        innerHTML: '',
        hidden: false,
        open: false,
        classList: { add() {} },
        querySelector(q) {
          return q === '#shareURL' && this.innerHTML.includes('id="shareURL"') ? {} : null;
        },
        close() {
          this.open = false;
        },
        showModal() {
          this.open = true;
        },
        setAttribute() {},
        addEventListener() {},
      });
    return elements.get(id);
  };
  const sessionStorage = {
    setItem: (k, v) => storage.set(k, v),
    getItem: (k) => storage.get(k),
    removeItem: (k) => storage.delete(k),
  };
  const ctx = vm.createContext({
    document: {
      documentElement: { dataset: { auth: user ? 'yes' : 'no' } },
      getElementById: element,
      addEventListener() {},
    },
    navigator: {},
    sessionStorage,
    window: { scrollTo() {}, addEventListener() {} },
    location: url,
    history: {
      replaceState(a, b, next) {
        url.href = new URL(next, url).href;
      },
    },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    AbortSignal,
    crypto,
    URL,
    URLSearchParams,
    TextEncoder,
    fetch: load,
  });
  await vm.runInContext(source, ctx);
  return { url, element, storage, run: (code) => vm.runInContext(code, ctx) };
}
test('invite survives sign-in, seat changes reach the host, and access follows the account', async () => {
  const DB = database();
  const host = await phone(DB, 'driver');
  assert.match(host.element('gate').innerHTML, /Create group/);
  await host.run("change('create',{title:'Gate <A>',name:'Sam',sample:true})");
  assert.match(host.element('inside').innerHTML, /Copy link/);
  const url = host.element('inside').innerHTML.match(/value="(https:\/\/rides.test\/#join=[a-f0-9]{32})"/)[1];
  const signedOut = await phone(DB, null, url);
  assert.match(signedOut.element('gate').innerHTML, /Sign in with a passkey/);
  assert(!signedOut.element('gate').innerHTML.includes('Gate'));
  const guest = await phone(DB, 'guest', signedOut.url.href);
  assert.match(guest.element('gate').innerHTML, /Gate &lt;A&gt;/);
  assert.equal(guest.url.href, url);
  await guest.run("change('join',{invite:location.hash.slice(6),name:'Alex'})");
  assert.match(guest.element('board').innerHTML, /Book a seat/);
  assert(!guest.element('board').innerHTML.includes('Invite friends'));
  assert.equal(guest.url.href, host.url.href);
  await guest.run("change('book',{ride:state.rides[0].id})");
  assert.match(guest.element('board').innerHTML, /Your seat is booked/);
  await host.run('refresh()');
  assert.match(host.element('board').innerHTML, /2 of 3 seats left/);
  assert.match(host.element('board').innerHTML, /Passengers · Alex/);
  const anotherPhone = await phone(DB, 'guest', guest.url.href);
  assert.match(anotherPhone.element('board').innerHTML, /Your seat is booked/);
  const stranger = await phone(DB, 'outsider', guest.url.href);
  assert.equal(stranger.element('board').innerHTML, '');
  assert.match(stranger.element('gate').innerHTML, /Use the invite link/);
  await anotherPhone.run("change('withdraw',{ride:state.rides[0].id})");
  await host.run('refresh()');
  assert.match(host.element('board').innerHTML, /3 of 3 seats left/);
});
test('no group details before login and no sign-in redirect to another site', async () => {
  const visitor = await phone(database(), null, '/?return_to=https://other.invalid/#other');
  assert.match(visitor.element('gate').innerHTML, /Create a passkey/);
  assert.equal(visitor.element('board').innerHTML, '');
  assert(!visitor.element('gate').innerHTML.includes('other.invalid'));
});

function invitation(host) {
  const text = host.element('inside').innerHTML;
  const svg = text.match(/<svg class="invite-qr"[^]*?<\/svg>/)?.[0];
  const link = text.match(/id="shareURL" value="([^"]+)"/)?.[1];
  assert(svg && link, 'host sees both QR code and manual link');
  assert.match(link, /^https:\/\/rides.test\/#join=[a-f0-9]{32}$/);
  assert(!svg.includes('href=') && !svg.includes('<image'));
  assert.equal(svg, host.run('invitationQR(' + JSON.stringify(link) + ')'));
  return { link, svg };
}

test('host-only QR follows rotation across devices and old scans lose access', async () => {
  const DB = database(),
    host = await phone(DB, 'driver');
  await host.run("change('create',{title:'Campus <friends>',name:'Sam'})");
  const original = invitation(host);
  assert.match(host.element('inside').innerHTML, /Campus &lt;friends&gt;/);
  const second = await phone(DB, 'driver', host.url.href);
  second.run('invite()');
  assert.deepEqual(invitation(second), original);
  const guest = await phone(DB, 'rider', original.link);
  await guest.run("change('join',{invite:location.hash.slice(6),name:'Asha'})");
  guest.run('invite()');
  assert(!guest.element('inside').innerHTML.includes('invite-qr'));
  assert.equal(guest.run('state.invite'), undefined);
  await host.run("change('rotate',{})");
  const next = invitation(host);
  assert.notEqual(next.link, original.link);
  assert.notEqual(next.svg, original.svg);
  await second.run('refresh()');
  assert.deepEqual(invitation(second), next);
  const invalid = await phone(DB, 'newGuest', original.link);
  assert.match(invalid.element('gate').innerHTML, /expired, closed or been replaced/);
  const fresh = await phone(DB, 'newGuest', next.link);
  assert.match(fresh.element('gate').innerHTML, /Join group/);
  await guest.run('refresh()');
  assert.match(guest.element('board').innerHTML, /Asha/);
  await host.run("change('close',{})");
  const closed = await phone(DB, 'late', next.link);
  assert.match(closed.element('gate').innerHTML, /expired, closed or been replaced/);
});

test('QR matrix matches the independently decoded test vector and preserves the quiet zone', async () => {
  const { createHash } = await import('node:crypto');
  const client = await phone(database(), 'driver');
  const url = 'https://rides.test/#join=' + '0123456789abcdef'.repeat(2);
  const svg = client.run('invitationQR(' + JSON.stringify(url) + ')');
  const width = Number(svg.match(/viewBox="0 0 (\d+) /)[1]);
  const path = svg.match(/<path [^>]*d="([^"]+)"/)[1];
  // Rasterized at 210, 245 and 320 pixels and decoded with ZBar.
  assert.equal(
    createHash('sha256').update(path).digest('hex'),
    '7691e2ed5e85ce8378fe7092c135708a9ff486b45ccad12f7abc58f2607b2ca3',
  );
  for (const [, x, y, length] of path.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
    assert(Number(x) >= 4 && Number(y) >= 4);
    assert(Number(x) + Number(length) <= width - 4 && Number(y) < width - 4);
  }
});

test('manual private invitation is available when QR rendering fails', async () => {
  const client = await phone(database(), 'driver');
  client.run("invitationQR=()=>{throw new Error('test')}");
  await client.run("change('create',{title:'Friends',name:'Sam'})");
  assert.match(client.element('inside').innerHTML, /QR code unavailable/);
  assert.match(client.element('inside').innerHTML, /Copy link/);
  assert.match(
    client.element('inside').innerHTML,
    /id="shareURL" value="https:\/\/rides.test\/#join=[a-f0-9]{32}"/,
  );
});

test('demo is isolated and supports searching, booking, cancelling and resetting', async () => {
  const app = await phone(database(), null);
  app.run("fetch=()=>{throw new Error('demo used network')};practiceBoard()");
  assert.equal(app.url.hash, '');
  assert.equal(app.run('state.owner'), false);
  assert.doesNotMatch(app.element('board').innerHTML, /Invite friends/);
  app.run("query='mIRA';onlyOpen=true");
  assert.match(app.run('rideList()'), /Market Square/);
  assert.doesNotMatch(app.run('rideList()'), /Central Station/);
  await app.run("change('book',{ride:state.rides[1].id})");
  assert.match(app.element('inside').innerHTML, /Demo seat booked/);
  assert.equal(app.run('state.rides[1].available'), 1);
  assert.equal(app.run('state.rides[1].booked'), true);
  assert.equal(app.run('tab'), 'mine');
  await app.run("change('withdraw',{ride:state.rides[1].id})");
  assert.equal(app.run('state.rides[1].available'), 2);
  app.run('practiceBoard()');
  assert.equal(app.run('state.rides.length'), 5);
  assert.equal(app.run('state.rides.some(r=>r.booked&&!done(r))'), false);
  assert.equal(app.url.hash, '');
});

test('pasted invites must be exact and same-origin', async () => {
  const guest = await phone(database(), null);
  const hash = '#join=' + 'a'.repeat(32);
  const parse = (v) => guest.run('parseInvitation(' + JSON.stringify(v) + ')');
  assert.equal(parse(origin + '/' + hash), '/' + hash);
  for (const base of [
    'https://invalid.example/',
    'https://victim@rides.test/',
    'http://rides.test/',
    origin + '/else',
    origin + '/?other=1',
    'javascript:',
  ]) {
    assert.equal(parse(base + hash), '');
  }
  assert.equal(parse(origin + '/' + hash + '1'), '');
  assert.equal(parse(origin + '/' + hash.replace('join', 'g')), '');
});

test('local calendar export escapes text, folds long UTF-8 lines and excludes private data', async () => {
  const guest = await phone(database(), null);
  const item = {
    id: 'b'.repeat(32),
    from: 'North, Gate; 1',
    to: '電車'.repeat(22) + '\r\nLOCATION:other',
    departure: Date.UTC(2027, 0, 1, 9),
    note: 'private note',
    invite: 'private token',
  };
  const ics = guest.run('calendarEvent(' + JSON.stringify(item) + ',0)');
  assert.match(ics, /DTSTART:20270101T090000Z/);
  assert.ok(ics.includes('LOCATION:North\\, Gate\\; 1'));
  assert.doesNotMatch(ics, /private note|private token|\r\nLOCATION:other/);
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.ok(ics.replaceAll('\r\n ', '').includes('電車'.repeat(22)));
});

test('direct demo route opens an isolated practice group without membership', async () => {
  const db = database();
  const guest = await phone(db, null, '/#demo');
  assert.match(guest.element('board').innerHTML, /Weekend crew/);
  await guest.run("change('book',{ride:state.rides[0].id})");
  assert.equal(guest.run('state.rides[0].booked'), true);
  assert.equal(guest.url.hash, '#demo');
  const fresh = await phone(db, null, '/#demo');
  assert.equal(fresh.run('state.rides[0].booked'), false);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM ride_groups').bind().first()).n, 0);
});

test('driver check, private boarding and sharing keep invites and codes out of public text', async () => {
  const DB = database(),
    host = await phone(DB, 'driver');
  await host.run("change('create',{title:'Group',name:'Rae',sample:true})");
  const { link } = invitation(host);
  const guest = await phone(DB, 'friend', link);
  await guest.run("change('join',{invite:location.hash.slice(6),name:'Alex'})");
  await host.run('refresh()');
  host.run('offer()');
  assert.match(host.element('inside').innerHTML, /Submit vehicle/);
  await guest.run("change('book',{ride:state.rides[0].id})");
  const code = guest.run('state.rides[0].ticket.code');
  assert.ok(guest.element('inside').innerHTML.includes(code));
  const share = guest.run('tripText(state.rides[0])');
  assert.match(share, /Campus Gate/);
  assert.ok(!share.includes(link) && !share.includes('#join') && !share.includes(code + '\n'));
  await host.run('refresh()');
  host.run('boarding(state.rides[0])');
  assert.match(host.element('inside').innerHTML, /Boarding code/);
  assert.equal(host.run('state.rides[0].ticket'), undefined);
  guest.run('safetyPanel(state.rides[0])');
  assert.match(guest.element('inside').innerHTML, /tel:112/);
  assert.match(guest.element('inside').innerHTML, /Report a concern/);
});

test('guest planner keeps stop names out of estimates and discards expired drafts', async () => {
  const guest = await phone(database(), null);
  assert.match(guest.element('gate').innerHTML, /Estimate cost/);
  guest.run(
    "draft={from:'Secret stop',to:'Airport',service:'City'};quoteForm();const send=fetch;let body;fetch=(url,opts)=>{body=JSON.parse(opts.body);return send(url,opts)}",
  );
  await guest.run("calculate({km:'12',minutes:'30',split:2,service:'City'},{})");
  assert.deepEqual(JSON.parse(guest.run('JSON.stringify(body)')), {
    action: 'estimate',
    metres: 12000,
    minutes: 30,
    split: 2,
    service: 'City',
  });
  assert.match(guest.element('inside').innerHTML, /117.5 each/);
  guest.run('openPlan()');
  assert.equal(guest.run('readDraft().from'), 'Secret stop');
  guest.storage.set('ride-plan', JSON.stringify({ from: 'old', expires: Date.now() - 10 }));
  assert.equal(guest.run('readDraft()'), null);
  assert(!guest.storage.has('ride-plan'));
});
test('demo handles driver acceptance, history and rating without network traffic', async () => {
  const guest = await phone(database(), null, '/#demo');
  guest.run("fetch=()=>{throw new Error('demo used network')}");
  assert.match(guest.run('requestCards()'), /Jaipur Junction/);
  await guest.run("change('takeRequest',{request:state.requests[0].id,publicStop:true})");
  assert.equal(guest.run('state.rides.at(-1).available'), 0);
  assert.equal(guest.run('state.rides.at(-1).driver===state.me'), true);
  assert.equal(guest.run('state.requests.length'), 0);
  assert.equal(guest.run('tab'), 'mine');
  await guest.run("change('rate',{ride:state.rides.find(r=>r.status==='completed').id,stars:4})");
  assert.match(guest.element('inside').innerHTML, /Your rating · 4/);
  assert.match(guest.element('inside').innerHTML, /Print or save PDF/);
  assert.doesNotMatch(guest.element('inside').innerHTML, /Share trip status/);
});
