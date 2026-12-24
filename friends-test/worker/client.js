const $ = (id) => document.getElementById(id);
const safe = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const paths = {
  people:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M22 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8',
  link: 'M10 13a5 5 0 0 0 7 .1l3-3a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7-.1l-3 3a5 5 0 0 0 7 7l2-2',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 2',
  plus: 'M12 5v14M5 12h14',
  cross: 'M6 6l12 12M6 18 18 6',
  route: 'M4 12h16M14 6l6 6-6 6',
  seat: 'M5 4v7a4 4 0 0 0 4 4h10 M7 21l2-6 M17 21l-2-6 M9 4v5a2 2 0 0 0 2 2h7a2 2 0 0 1 2 2v2',
  check: 'M21 6 9 18l-6-6',
  chat: 'M21 13a5 5 0 0 1-5 5H8l-5 3V8a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5z M8 9h8 M8 13h4',
};
const icon = (k) => `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="${paths[k]}"/></svg>`;
const btn = (act, label, cls = '', key = '') =>
  `<button type="button" class="${cls === 'text' ? 'text' : 'btn ' + cls}" data-act="${act}" data-key="${safe(key)}">${label}</button>`;
const stamp = (ms) =>
  new Date(ms).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const time = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const members = (n) => n + ' member' + (n === 1 ? '' : 's');
const gate = $('gate'),
  dialog = $('dialog'),
  board = $('board');
let state = null,
  tab = 'all',
  busy = false,
  polling = false,
  activeChat = '',
  toastTimer,
  offset = 0;
let auth = document.documentElement.dataset.auth === 'yes';
const validHash = (h) => /^#(join|g)=[0-9a-f]{32}$/.test(h);
const now = () => Date.now() + offset;
const person = (id) => state.people.find((p) => p.id === id)?.name ?? 'Former member';
Object.assign(paths, {
  calendar: 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4M8 15h2m4 0h2',
  car: 'M3 16V9l2-5h14l2 5v7H3ZM3 10h18M6 13h2m8 0h2M5 17v3m14-3v3',
  shield: 'M12 2 3 6v6q1 6 9 10 8-4 9-10V6ZM8 12l3 3 5-6',
  sun: 'M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  key: 'M11 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM10 11l10 10 2-2-2-2 1-1-2-2-2 1-4-4',
  play: 'M8 5 19 12 8 19z',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  ticket: 'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4ZM15 5v3m0 3v2m0 3v3',
  qr: 'M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm12 0h2v3h4v3M21 14v-1m-8 8h1',
  copy: 'M9 8h11v13H9zM5 16H3V3h11v2',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  swap: 'M3 7h17l-4-4M21 17H4l4 4',
  refresh: 'M20 6v5h-5M4 18v-5h5M20 11A8 8 0 0 0 5 8M4 13a8 8 0 0 0 15 3',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2Zm1 0V7a5 5 0 1 1 10 0v3m-5 4v3',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3h.01',
  minus: 'M5 12h14',
  more: 'm9 6 6 6-6 6',
});
let connection = 'Live',
  practice = null,
  query = '',
  onlyOpen = false,
  dayFilter = 'any';
const avatar = (name, i = 0) =>
  `<span class="avatar tone-${i % 5}" aria-hidden="true">${safe(Array.from(name)[0]?.toUpperCase())}</span>`;
function navigation() {
  $('nav').innerHTML = practice
    ? `<span class="pill">Demo mode</span>${btn('exit', 'Exit demo', 'alt small')}`
    : auth
      ? `<a class="text" href="/">My groups</a>${btn('logout', 'Sign out', 'alt small')}`
      : `${btn('tripGuide', 'Drive', 'text')}${btn('link', icon('qr') + '<span>Join with link</span>', 'text')}${btn('login', 'Sign in' + icon('route'), 'ink small')}`;
}
function welcome() {
  auth = false;
  document.documentElement.dataset.auth = 'no';
  navigation();
  const invited = validHash(location.hash) && location.hash.startsWith('#join=');
  if (!invited) return landingPage();
  $('home').className = 'landing';
  $('story').hidden = invited;
  const steps = [
    ['people', 'Create a group', 'Pick a nickname and invite friends with one private QR code or link.'],
    ['car', 'Plan a ride', 'Offer a pickup or book a seat. Everyone sees how many seats are left.'],
    ['chat', 'Meet up', 'Share pickup details in ride chat with just the driver and passengers.'],
  ];
  $('story').innerHTML = steps
    .map(
      ([symbol, title, txt], i) =>
        `<article><span class="tile t${i}">${icon(symbol)}</span><div><h3>${title}</h3><p>${txt}</p></div></article>`,
    )
    .join('');
  gate.innerHTML = `<div class="kicker">${icon(invited ? 'link' : 'people')} ${invited ? 'Private invitation' : 'Carpooling with friends'}</div>
    <h1>${invited ? 'You’re <em>invited.</em>' : 'Going places,<br><em>together.</em>'}</h1>
    <p class="lead">${invited ? 'Sign in to see the private group and choose the name your friends will see.' : 'Offer a ride, grab a seat and sort out pickup plans with people you know.'}</p>
    <div class="actions hero-actions">${btn('register', 'Create a passkey' + icon('route'), 'big')}
     ${invited ? btn('login', 'Sign in with a passkey', 'big alt') : btn('demo', icon('play') + 'Try the demo', 'big alt')}</div>
    <p id="signin-error" class="warn" role="alert" hidden></p>
    <p class="caption">${icon('lock')}<span>${invited ? 'New here? Use your phone’s screen lock to create a passkey.' : 'A passkey uses your device’s screen lock.'}</span></p>
    ${invited ? '<a class="text" href="/">Back to home</a>' : ''}`;
}
function openLink() {
  modal(
    'Join with a link',
    `<p class="sub">Paste the private link your host shared. You can also scan their QR code with your phone’s camera.</p>
    <form id="use-link"><label>Invite link<input type="url" name="url" required placeholder="${safe(location.origin)}/#join=…" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
    <button class="btn full">Open invitation ${icon('route')}</button></form>`,
  );
}
function parseInvitation(input) {
  try {
    const u = new URL(input.trim());
    if (
      u.origin === location.origin &&
      !u.username &&
      !u.password &&
      u.pathname === '/' &&
      !u.search &&
      /^#join=[a-f0-9]{32}$/.test(u.hash)
    )
      return '/' + u.hash;
  } catch {}
  return '';
}
function help() {
  modal(
    'How it works',
    `<ol class="guide">
    <li><b>Use a passkey</b><p>Choose Create a passkey and use your screen lock. Your PIN and biometrics stay on your device. Use your original passkey to return to your groups.</p></li>
    <li><b>Bring your friends</b><p>Create a group or scan your host’s QR code. Only share the invite privately. Anyone with the link can sign in and join.</p></li>
    <li><b>Choose a trip</b><p>Ask a friend to review you before offering a ride, or book a seat. Check the local departure time and use ride chat to agree on a public pickup point.</p></li>
    <li><b>Keep it private</b><p>Groups expire in 7 days by default, or 91 days for a long-term group. Use nicknames and sample trips. Driver checks are performed by group members. Settle directly after a trip. There is no emergency dispatch. Never post IDs, boarding codes or home addresses in chat.</p></li>
  </ol><div class="actions">${btn('tripHelp', 'Travel help · हिन्दी', 'alt small')}${btn('viewPlaces', 'Saved places', 'alt small')}</div><p class="sub">Trouble with a passkey? Open the link in your main browser, outside of messaging apps. Older passkeys may say Carpool Together.</p>`,
  );
}
// This state never goes to /api, localStorage, or the URL. Real accounts cannot join.
function practiceBoard() {
  const { id, MIN, WEEK, createTrip, publicView } = RideRules;
  const t = Date.now();
  const people = ['Anya', 'Kabir', 'Mira', 'Dev', 'Sam'].map((name) => ({ id: id(), name }));
  const me = people[4],
    g = { demo: true, title: 'Weekend crew', owner: people[0].id, people, rides: [] };
  const row = { id: id(), revision: 1, expires_at: t + WEEK };
  const sample = (index, from, to, when, seats, fare, note, passengers = []) => {
    const r = createTrip(
      g,
      people[index],
      { from, to, departure: t + when * MIN, seats, fare, note },
      t,
      row.expires_at,
    );
    r.passengers = passengers.map((p) => people[p].id);
    return r;
  };
  sample(0, 'Campus Gate', 'Central Station', 45, 3, 0, 'Meet by the blue sign.', [1]);
  sample(2, 'Library Steps', 'Market Square', 165, 4, 60, 'Pickup outside the main entrance.', [0, 3]);
  sample(1, 'Central Station', 'Campus Gate', 335, 2, 40, '', [2, 3]);
  sample(4, 'North Gate', 'City Park', 1500, 3, 0, '', [3]);
  const yesterday = sample(3, 'Airport', 'South Gate', 50, 2, 80, '', [4]);
  yesterday.status = 'completed';
  yesterday.departure -= 1440 * MIN;
  yesterday.started = yesterday.departure;
  yesterday.completed = yesterday.departure + 40 * MIN;
  g.requests = [
    {
      id: id(),
      from: 'Jaipur Junction',
      to: 'Jaipur International Airport',
      rider: people[1].id,
      departure: t + 110 * MIN,
      fare: 90,
      service: 'Airport',
      bags: 1,
      stops: [],
      status: 'waiting',
      note: 'Meet at the main entrance.',
    },
  ];
  practice = { g, me, row };
  navigation();
  enter(publicView(row, g, me));
}
function practiceAction(action, fields) {
  const { g, me, row } = practice;
  if (
    ![
      'book',
      'withdraw',
      'publish',
      'start',
      'complete',
      'cancel',
      'message',
      'payClaim',
      'riderRate',
      'takeRequest',
      'cancelRequest',
      'requestRide',
      'rate',
      'atPickup',
    ].includes(action)
  )
    throw new Error('Exit the demo to start a real group.');
  RideRules.mutate(g, me, row, { ...fields, action }, Date.now());
  row.revision++;
  return RideRules.publicView(row, g, me);
}
function modal(title, body) {
  stopView();
  activeChat = '';
  $('inside').innerHTML =
    `<div class="between"><h2 id="mt">${safe(title)}</h2><button type="button" class="close" aria-label="Close" data-act="dismiss">${icon('cross')}</button></div>${body}<div id="feedback" role="alert" class="warn" hidden></div>`;
  dialog.setAttribute('aria-labelledby', 'mt');
  if (!dialog.open) dialog.showModal();
  else $('inside').querySelector('.close')?.focus();
  dialog.scrollTop = 0;
}
function notify(message) {
  const el = dialog.open ? $('feedback') : $('toast');
  el.textContent = message;
  el.hidden = false;
  if (!dialog.open) {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($('toast').hidden = true), 4600);
  }
}
async function api(action, fields = {}) {
  if (practice) return practiceAction(action, fields);
  let response, data;
  try {
    response = await fetch('/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Carpool': '1' },
      cache: 'no-store',
      body: JSON.stringify({ action, ...fields }),
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(16000) : undefined,
    });
    data = await response.json();
  } catch {
    throw new Error('Connection interrupted. Refresh to check your changes.');
  }
  if (!response.ok)
    throw Object.assign(new Error(data.error || 'Please retry.'), { status: response.status });
  return data;
}
async function identity(action, response) {
  const r = await fetch('/auth', {
    method: 'POST',
    headers: { 'X-Carpool': '1', 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ action, response }),
  });
  const result = await r.json();
  if (!r.ok) throw new Error(result.error);
  return result;
}
async function login(mode, el) {
  if (busy) return;
  const label = el.innerHTML;
  busy = true;
  el.disabled = true;
  el.textContent = mode === 'logout' ? 'Signing out…' : 'Waiting for your device…';
  try {
    if (mode === 'logout') {
      stopGPS();
      await identity('logout');
      clearDraft();
      location.replace('/');
      return;
    }
    if (!window.SimpleWebAuthnBrowser?.browserSupportsWebAuthn()) {
      throw new Error('Open the invite in Safari, Chrome or Edge on a device with a screen lock.');
    }
    const { options } = await identity(mode);
    const method = mode !== 'register' ? 'startAuthentication' : 'startRegistration';
    const response = await window.SimpleWebAuthnBrowser[method]({ optionsJSON: options });
    await identity(mode === 'erase' ? 'confirmErase' : 'verify', response);
    if (mode === 'erase') {
      clearDraft();
      location.replace('/');
      return;
    }
    // Keep the invite fragment on this device until the signed-in join.
    location.reload();
  } catch (e) {
    const error = dialog.open ? $('feedback') : $('signin-error');
    const message =
      e.name === 'NotAllowedError'
        ? 'Sign-in cancelled. If you’re new, choose Create a passkey.'
        : e.name === 'Error' && e.message.length < 110
          ? e.message
          : 'Check your connection and open the link in your main browser to try again.';
    if (error) {
      error.textContent = message;
      error.hidden = false;
    } else notify(message);
  } finally {
    busy = false;
    el.disabled = false;
    el.innerHTML = label;
  }
}
function home() {
  stopGPS(true);
  stopView();
  dialog.close();
  state = null;
  navigation();
  $('story').hidden = true;
  board.innerHTML = '';
  board.hidden = true;
  $('home').hidden = false;
  $('home').className = 'account';
  $('toast').hidden = true;
}
function lost(error) {
  home();
  if (error.status === 401) {
    welcome();
    return;
  }
  gate.innerHTML = `<h2>Couldn’t open this page</h2><p class="lead">${safe(error.message)}</p>
    <div class="actions detail"><a class="btn" href="/">My groups</a>${btn('retry', 'Try again', 'alt')}</div>`;
}
const nickname =
  '<label>Your nickname<input name="name" required maxlength="24" placeholder="e.g. Arjun" autocomplete="nickname"></label>';
function newGroup(back = false) {
  gate.innerHTML = `<div class="kicker">${icon('lock')} Private carpool</div><h1>Start a group</h1><p class="lead">Invite up to 29 friends. Choose how long your group stays open.</p>
    <form id="create">
    <label>Group name<input name="title" required maxlength="38" placeholder="e.g. Weekend carpool"></label>
    ${nickname}
    <label>Group lifetime<select name="life"><option value="short">7 days · weekend trips</option><option value="extended">91 days · book up to 90 days ahead</option></select></label>
    <label class="check"><input type="checkbox" name="sample" checked><span>Start with a sample ride<small>3 seats from Campus Gate in about an hour</small></span></label>
    <button class="btn full">Create group</button></form>${back ? '<a class="text" href="/">Back to groups</a>' : ''}
    <p class="caption">${btn('eraseAccount', 'Delete my account', 'text')}</p>
    <p class="caption">Joining a friend? ${btn('link', 'Paste an invite link', 'text')}</p>`;
}
async function init() {
  home();
  if (/^#track=[a-f0-9]{32}\.[a-f0-9]{64}$/.test(location.hash)) return track();
  if (location.hash === '#demo') return practiceBoard();
  if (!auth) {
    welcome();
    return;
  }
  const hash = location.hash;
  gate.innerHTML = '<h2>Checking your groups…</h2>';
  try {
    if (hash && !validHash(hash)) throw new Error('Open the complete link from your host.');
    if (hash.startsWith('#g=')) return enter(await api('sync', { room: hash.slice(3) }));
    if (hash.startsWith('#join=')) {
      const invite = hash.slice(6);
      const info = await api('peek', { invite });
      if (info.member) return enter(await api('join', { invite }));
      $('home').classList.add('join-mode');
      gate.innerHTML = `<div class="kicker">${icon('link')} Private invitation</div><h1>Join ${safe(info.title)}</h1><p class="lead">Choose the name your friends will see in this group.</p>
       <form id="join">${nickname}<button class="btn full">Join group</button></form>
       <p class="small detail">Only join groups you recognise. <a href="/">My groups</a></p>`;
      return;
    }
    const { groups } = await api('groups');
    if (!groups.length) return newGroup();
    $('home').classList.add('groups-mode');
    gate.innerHTML = `<div class="kicker">${icon('people')} Your carpools</div><h1>My groups</h1><div class="stack detail">${groups.map((g) => `<a class="entry" href="/#g=${g.id}">${avatar(g.title, 1)}<span>${safe(g.title)}<span class="sub">${members(g.total)} · Until ${stamp(g.expires)}</span></span></a>`).join('')}
      ${btn('new', icon('plus') + 'New group', 'full')}</div><p class="small detail">${btn('link', icon('link') + 'Join with an invite link', 'text')}</p>`;
  } catch (e) {
    lost(e);
  }
}
function enter(data) {
  resetFilters();
  connection = 'Live';
  if (!practice) history.replaceState(null, '', '/#g=' + data.room);
  $('home').hidden = true;
  board.hidden = false;
  tab = 'all';
  accept(data);
  window.scrollTo(0, 0);
}
function accept(data) {
  if (data.same) {
    offset = data.now - Date.now();
    state.now = data.now;
    return;
  }
  if (state && state.room === data.room && data.rev < state.rev) return;
  // An invite may have been replaced by this host on another device.
  const renew = dialog.open && state?.invite !== data.invite && $('inside').querySelector('#shareURL');
  if (
    broadcaster &&
    !data.rides.some((t) => t.id === broadcaster.ride && t.status === 'running' && t.driver === data.me)
  )
    stopGPS(true);
  if (
    viewer &&
    !data.rides.some(
      (t) => t.id === viewer.ride && t.status === 'running' && (t.booked || t.driver === data.me),
    )
  ) {
    stopView();
    dialog.close();
  }
  state = data;
  offset = data.now - Date.now();
  draw();
  if (renew) invite();
  const sheet = dialog.open && $('inside').querySelector('#boarding');
  if (sheet) {
    const r = state.rides.find((t) => t.id === sheet.dataset.ride);
    if (!r || !involved(r) || r.status !== 'open' || !r.valid || paused()) dialog.close();
    else if (sheet.dataset.snapshot !== JSON.stringify([r.ticket, r.checkins])) boarding(r);
  }
  const details = dialog.open && $('inside').querySelector('#tripSheet');
  if (details) {
    const r = state.rides.find((t) => t.id === details.dataset.ride);
    if (!r || !involved(r)) dialog.close();
    else if (r.status !== 'completed' || !$('rate') || r.stars) tripPanel(r);
  }
  const ticket = dialog.open && $('inside').querySelector('#receipt');
  if (ticket) {
    const r = state.rides.find((t) => t.id === ticket.dataset.ride);
    if (
      !r?.booked ||
      r.status !== 'open' ||
      !r.valid ||
      paused() ||
      ticket.dataset.code !== (r.ticket?.code ?? '')
    ) {
      dialog.close();
      notify('Your ride has changed. Check My rides for the latest status.');
    }
  }
}
function done(r) {
  return ['completed', 'cancelled'].includes(r.status);
}
function involved(r) {
  return r.driver === state.me || r.booked;
}
const dateLabel = (ms) => {
  const d = new Date(now()),
    date = new Date(ms).toDateString();
  if (d.toDateString() === date) return 'Today';
  d.setDate(d.getDate() + 1);
  if (d.toDateString() === date) return 'Tomorrow';
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};
const fareLabel = (r) => (r.fare ? '₹' + r.fare + ' est. per seat' : 'Free ride');
const canBook = (r) =>
  r.status === 'open' &&
  r.valid &&
  !paused() &&
  !involved(r) &&
  r.available > 0 &&
  r.departure > now() &&
  !overlaps(r);
const overlaps = (r) =>
  state.rides.some(
    (t) => r.id !== t.id && !done(t) && involved(t) && Math.abs(t.departure - r.departure) < 1800000,
  );
function route(r) {
  return `<span class="route"><span>${safe(r.from)}</span><span class="sr">to</span><span>${safe(r.to)}</span></span>`;
}
function card(r) {
  const driver = r.driver === state.me,
    mine = involved(r),
    open = r.status === 'open',
    late = now() >= r.departure;
  const status = done(r)
    ? r.status === 'completed'
      ? 'Completed'
      : 'Cancelled'
    : !open
      ? 'In progress'
      : late
        ? 'Booking closed'
        : !r.available
          ? 'Full'
          : r.seats === 1
            ? '1 seat left'
            : r.available + ' of ' + r.seats + ' seats left';
  const actions = [];
  if (open && driver) {
    if (now() < r.departure + 3600000 && r.valid && !paused())
      actions.push(
        practice
          ? btn('start', 'Start ride', 'small', r.id)
          : btn(
              'boarding',
              icon('ticket') +
                'Boarding · ' +
                r.checkins.filter((t) => t.checked).length +
                '/' +
                r.passengers.length,
              'small',
              r.id,
            ),
      );
    actions.push(btn('cancel', 'Cancel ride', 'small red-line', r.id));
  }
  if (r.status === 'running' && driver) actions.push(btn('complete', 'Finish ride', 'small', r.id));
  if (canBook(r)) actions.push(btn('book', icon('ticket') + 'Book a seat', 'small', r.id));
  if (!practice && r.booked && r.ticket && open && r.valid && !paused())
    actions.push(
      btn('boarding', icon('ticket') + (r.ticket.checked ? 'Checked in' : 'Boarding code'), 'small', r.id),
    );
  if (!practice && mine && ['running', 'completed'].includes(r.status) && !r.arrived.includes(state.me))
    actions.push(btn('arrive', 'I arrived', 'small alt', r.id));
  if (open && r.booked) actions.push(btn('withdraw', 'Cancel booking', 'small red-line', r.id));
  if (mine)
    actions.push(
      btn(
        'chat',
        icon('chat') + 'Ride chat' + (r.chat.length ? ' (' + r.chat.length + ')' : ''),
        'small alt',
        r.id,
      ),
    );
  if (driver && r.status !== 'cancelled')
    actions.push(btn('return', icon('swap') + 'Offer return', 'text', r.id));
  if (open && mine && !late && !practice)
    actions.push(btn('calendar', icon('calendar') + 'Calendar', 'text', r.id));
  if (mine && !practice && !done(r)) actions.push(btn('callHelp', 'SOS', 'red-line small', r.id));
  if (mine && !practice) actions.push(btn('safety', icon('shield') + 'Trip safety', 'text', r.id));
  if (!mine && !practice && r.contacts.length)
    actions.push(btn('reportForm', 'Report a concern', 'text', r.id));
  if (
    driver &&
    open &&
    r.valid &&
    !paused() &&
    r.passengers.length &&
    !r.pickupAt &&
    now() < r.departure + 3600000 &&
    (practice || r.sample || now() >= r.departure - 1800000)
  )
    actions.push(btn('pickupNow', 'At pickup', 'small alt', r.id));
  if (mine && r.status !== 'cancelled')
    actions.push(
      btn(
        'tripInfo',
        r.status === 'completed' ? (r.booked && !r.stars ? 'Receipt & rating' : 'Receipt') : 'Trip details',
        'text',
        r.id,
      ),
    );
  if (mine && r.status === 'running' && !practice && r.passengers.length)
    actions.unshift(btn('openLocation', driver ? 'Share GPS' : 'Live GPS', 'small amber-btn', r.id));
  if (mine && r.status === 'completed' && r.payment)
    actions.unshift(
      btn('payment', practice || r.sample ? 'Practice payments' : 'Payments', 'small alt', r.id),
    );
  if (mine && r.status === 'cancelled') actions.push(btn('rebook', 'Request again', 'text', r.id));
  const role = driver ? 'You’re the driver' : done(r) ? 'Passenger' : 'Your seat is booked';
  const limited = done(r) || (open && (late || !r.available));
  return `<article class="card ${mine ? 'mine' : ''}">
    <div class="between"><span class="date">${icon('clock')}${dateLabel(r.departure)} · ${time(r.departure)}</span>
    <span class="pill ${limited ? 'dim' : ''}">${status}</span></div>
    <div class="trip"><h3>${route(r)}</h3><div class="fare">${fareLabel(r)}</div></div>
    <div class="driver">${avatar(
      person(r.driver),
      state.people.findIndex((m) => m.id === r.driver),
    )}<span>${safe(person(r.driver))} · Driver${r.score ? ' · ★ ' + r.score.average + ' (' + r.score.count + ')' : ''}</span>
    ${mine ? `<strong>${icon('check')}${role}</strong>` : ''}</div>
    ${extrasText(r)}
    ${mine && open && r.pickupAt ? `<p class="assurance">Driver at pickup · ${time(r.pickupAt)}</p>` : ''}
    ${carDetails(r)}
    ${r.arrived?.length ? `<p class="sub">Arrived · ${r.arrived.map((id) => safe(person(id))).join(', ')}</p>` : ''}
    ${r.note ? `<p class="note">${icon('pin')}${safe(r.note)}</p>` : ''}
    ${mine ? `<p class="sub">Passengers · ${r.passengers.length ? r.passengers.map((id) => safe(person(id))).join(', ') : 'None yet'}</p>` : ''}
    ${!mine && open && !late && r.available && overlaps(r) ? '<p class="note amber">You have a ride within 30 minutes of this one.</p>' : ''}
    ${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}
    </article>`;
}
function rideList() {
  if (tab === 'requests') return requestCards();
  const term = query.trim().toLocaleLowerCase();
  const filtered = !!term || onlyOpen || dayFilter !== 'any';
  const rides = state.rides
    .filter((r) => {
      if (tab === 'past' ? !done(r) : done(r) || (tab === 'mine' && !involved(r))) return false;
      if (dayFilter !== 'any' && dateLabel(r.departure) !== dayFilter) return false;
      if (onlyOpen && !canBook(r)) return false;
      return [r.from, r.to, ...r.stops, r.service, person(r.driver)].some((val) =>
        val.toLocaleLowerCase().includes(term),
      );
    })
    .sort((a, b) => (tab === 'past' ? -1 : 1) * (a.departure - b.departure));
  const empty = filtered
    ? 'Try another stop or clear your filters.'
    : tab === 'past'
      ? 'Finished and cancelled rides will appear here.'
      : tab === 'mine'
        ? 'Book a seat or offer a ride to see it here.'
        : 'Offer the first ride for your group.';
  return rides.length
    ? rides.map(card).join('')
    : `<div class="card empty"><span class="tile t0">${icon('car')}</span>
    <h3>${filtered ? 'No matching rides' : 'No rides here yet'}</h3><p class="sub">${empty}</p>
    ${filtered ? btn('clear', 'Clear filters', 'alt small') : tab === 'past' ? '' : btn('offer', 'Offer a ride', 'small')}</div>`;
}
function resetFilters() {
  query = '';
  onlyOpen = false;
  dayFilter = 'any';
}
function draw() {
  const g = state;
  const upcoming = g.rides.filter((r) => !done(r));
  const my = upcoming.filter(involved);
  const count = {
    requests: g.requests.filter((q) => q.status === 'waiting' && q.departure > now()).length,
    all: upcoming.length,
    mine: my.length,
    past: g.rides.length - upcoming.length,
  };
  const focused = document.activeElement,
    focusId = focused?.id,
    focusPos = focused?.selectionStart;
  const focusEnd = focused?.selectionEnd;
  const inBoard = focused && board.contains(focused);
  const bookable = g.rides.filter(canBook).length;
  board.innerHTML = `
    ${practice ? `<div class="demo-line">${icon('play')}<span>Practice with sample rides. Changes stay here until you exit.</span>${btn('reset', 'Reset', 'text')}</div>` : ''}
    <div class="group">
      <div class="summary">
        <div class="overline">${icon(practice ? 'play' : 'lock')}${practice ? 'Demo group' : 'Private group'}</div>
        <h1>${safe(g.title)}</h1>
        <p>${members(g.people.length)}<span class="expiry">${practice ? 'Sample itinerary' : 'Ends ' + stamp(g.expires)}</span></p>
        <div class="actions">${btn('newRequest', 'Request seat', 'amber-btn')}${btn('offer', icon('plus') + 'Offer ride', 'ink')}${g.owner ? btn('invite', icon('qr') + 'Invite friends', 'alt') : ''}</div>
      </div>
    </div>
    ${!practice && readDraft() ? `<div class="safety-strip"><b>Route ready in this tab</b>${btn('newRequest', 'Use planned route', 'small', 'draft')}${btn('removeDraft', 'Forget route', 'text')}</div>` : ''}
    ${practice ? '' : safetyStrip()}
    ${liveBanner()}${alertsPanel()}
    <div class="board-grid">
      <section class="rides" aria-label="Rides">
        <div class="tabs">${Object.entries({
          all: 'Rides',
          requests: 'Requests',
          mine: 'My rides',
          past: 'History',
        })
          .map(
            ([key, label]) =>
              `<button data-act="tab" data-key="${key}" aria-pressed="${tab === key}">${label}<span>${count[key]}</span></button>`,
          )
          .join('')}</div>
        <div class="tools" ${tab === 'requests' ? 'hidden' : ''}>
          <div class="finder">${icon('search')}<input id="find" type="search" aria-label="Search by stop or driver" placeholder="Search stops or drivers" autocomplete="off" value="${safe(query)}"></div>
          <select id="when" aria-label="Departure day">${['any', 'Today', 'Tomorrow'].map((day) => `<option value="${day}" ${dayFilter === day ? 'selected' : ''}>${day === 'any' ? 'All days' : day}</option>`).join('')}</select>
          ${tab === 'all' ? `<button class="filter" data-act="available" aria-pressed="${onlyOpen}">${icon(onlyOpen ? 'check' : 'seat')} Bookable</button>` : ''}
        </div>
        <div class="stack" id="results">${rideList()}</div>
        <p class="sub detail">Times use your device’s time zone. One seat per member per ride.</p>
      </section>
      <aside>
        <div class="box">
          <div class="between"><h3>Overview</h3>${practice ? '<span class="pill dim">Demo</span>' : `<div class="row"><span class="live ${connection === 'Live' ? '' : 'off'}" id="live" role="status">${connection}</span>${btn('refresh', icon('refresh') + '<span class="sr">Refresh</span>', 'text')}</div>`}</div>
          <div class="metrics"><div><b>${my.length}</b>My trips</div><div><b>${bookable}</b>Bookable</div><div><b>${g.people.length}</b>Members</div></div>
          <div class="stack trip-links">${practice ? '' : btn('parcels', 'Group parcels', 'full alt') + btn('trusted', 'Trusted people', 'full alt')}${btn('costs', 'My payments', 'full alt')}${btn('viewPlaces', 'Saved places', 'full alt')}${btn('tripHelp', 'Travel help · हिन्दी', 'text')}</div>
          ${btn('planner', icon('car') + 'Estimate cost', 'full alt', 'City')}
          ${practice ? `<p class="sub">Ready to invite friends? Create your own private group with a passkey.</p>${btn('exit', 'Back to home', 'alt full')}` : ''}
        </div>
        <div class="box"><h3>Members</h3><div class="roster">
        ${g.people.map((p, i) => `<div class="person">${avatar(p.name, i)}<span>${safe(p.name)}</span><small>${[i === 0 ? 'Host' : '', p.id === g.me ? 'You' : ''].filter(Boolean).join(' · ')}</small></div>`).join('')}
        </div>${practice ? '' : `<div class="actions">${g.owner ? btn('close', 'Close group', 'text') : btn('leave', 'Leave group', 'text')}</div>`}
        </div>
      </aside>
    </div>`;
  if (inBoard && !dialog.open) {
    const next = focusId
      ? $(focusId)
      : Array.from(board.querySelectorAll('[data-act]')).find(
          (b) => b.dataset.act === focused.dataset.act && b.dataset.key === focused.dataset.key,
        );
    next?.focus({ preventScroll: true });
    if (next?.type === 'search' && focusPos != null) next.setSelectionRange(focusPos, focusEnd);
  }
  if (activeChat && dialog.open) updateChat();
}
function localInput(ms) {
  const d = new Date(ms);
  return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function offer(back) {
  if (!practice && paused()) return notify('Offers are paused.');
  if (!practice && !driverReady()) return driverPanel();
  const first = Math.ceil((now() + 60000) / 60000) * 60000,
    last = practice
      ? state.expires - 61000
      : Math.min(state.expires - 7200000, state.application.until - 1000, now() + 90 * 86400000);
  if (first >= last)
    return notify(
      'Too little time before the driver check or group expires. Check again or start another group.',
    );
  const prev = state.rides.find((r) => r.id === back && r.driver === state.me);
  const suggested = Math.max(now() + 7200000, (prev?.departure ?? 0) + 7200000);
  if (prev && suggested > last)
    return notify('There’s too little time for a return before the group expires.');
  const pickupList = [...new Set([...landmarks, ...places(), ...state.rides.flatMap((r) => [r.from, r.to])])];
  modal(
    prev ? 'Offer a return ride' : 'Offer a ride',
    `<form id="publish">
    <datalist id="places">${pickupList.map((p) => `<option value="${safe(p)}"></option>`).join('')}</datalist>
    <div class="stops"><label>Pickup point<input name="from" list="places" required maxlength="48" placeholder="Campus Gate" value="${safe(prev?.to)}"></label>
      ${btn('swap', icon('swap') + '<span class="sr">Swap pickup and destination</span>', 'alt small')}
      <label>Destination<input name="to" list="places" required maxlength="48" placeholder="Central Station" value="${safe(prev?.from)}"></label></div>
    ${extras(prev ? { ...prev, stops: [...prev.stops].reverse() } : {})}
    <label>Departure · local time<input name="departure" type="datetime-local" required min="${localInput(first)}" max="${localInput(last)}" value="${localInput(Math.min(last, Math.ceil(suggested / 300000) * 300000))}"></label>
    <div class="quick">${[30, 60, 120]
      .filter((m) => now() + m * 60000 < last)
      .map((m) => btn('later', m === 30 ? 'In 30 min' : 'In ' + m / 60 + ' hr', 'alt small', m))
      .join('')}</div>
    ${shareFields()}<div class="cols"><label>Available seats<select name="seats">${[1, 2, 3, 4, 5, 6, 7, 8]
      .slice(0, passengerLimit())
      .map(
        (n) =>
          `<option ${n === Math.min(passengerLimit(), prev?.seats ?? 3) ? 'selected' : ''}>${n}</option>`,
      )
      .join('')}</select></label>
    <label>₹ per seat<input name="fare" value="${prev?.fare ?? 0}" required type="number" min="0" max="9999" inputmode="numeric"></label></div>
    <label>Pickup note (optional)<input name="note" maxlength="120" placeholder="Meet beside the ticket office"></label>
    ${practice ? '' : hidden('application', state.application.id) + checkField('publicStop', 'I chose public, accessible stops where it is safe to pull over.')}
    <p class="sub">Use a public stop. Set ₹0 for a free ride. Leave 30 minutes between trips. Settle directly after the trip.</p>
    <button class="btn full">${practice ? 'Publish demo ride' : 'Publish ride'} ${icon('route')}</button>
  </form>`,
  );
}
// Give camera apps the very same URL as Copy link. No network request or
// storage is needed to render the SVG. Include a four-module white quiet zone.
function invitationQR(url) {
  const matrix = encodeQR(url);
  const margin = 4,
    side = matrix.length + margin * 2;
  const runs = [];
  for (let y = 0; y < matrix.length; y++) {
    const row = matrix[y];
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      const left = x;
      while (x < row.length && row[x]) x++;
      runs.push(
        'M' + (left + margin) + ' ' + (y + margin) + 'h' + (x - left) + 'v1H' + (left + margin) + 'z',
      );
    }
  }
  return `<svg class="invite-qr" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Private group invitation QR code" viewBox="0 0 ${side} ${side}" width="${side * 5}" height="${side * 5}" shape-rendering="crispEdges">
    <rect width="100%" height="100%" fill="white"/><path fill="#081b18" d="${runs.join('')}"/></svg>`;
}
function invite() {
  if (!state?.owner || !state.invite) return;
  const url = location.origin + '/#join=' + state.invite;
  let code = '';
  try {
    code = `<div class="scan">
      <p><strong>Scan to join ${safe(state.title)}</strong></p>
      ${invitationQR(url)}
      <p class="sub">Open your phone’s camera, scan the code and sign in with a passkey.</p>
    </div>`;
  } catch {
    code = '<p class="sub">QR code unavailable. Share the private link below.</p>';
  }
  modal(
    'Invite friends',
    `<div class="stack invite-options">
   ${code}
   <label>Private invite link<input id="shareURL" value="${safe(url)}" readonly></label>
   <div class="actions">${btn('copy', 'Copy link')}${navigator.share ? btn('share', 'Share…', 'alt') : ''}</div>
   <p id="copied" role="status" class="sub">Keep both private. Anyone with the code or link can sign in and join.</p>
   ${code.includes('invite-qr') ? btn('download', icon('download') + 'Save QR image', 'alt') : ''}
   ${btn('rotate', 'Replace QR code and link', 'text')}</div>`,
  );
}
function updateChat() {
  const r = state.rides.find((r) => r.id === activeChat),
    feed = $('chat');
  if (!r?.chat || !feed) {
    dialog.close();
    return;
  }
  const pinned = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
  feed.innerHTML =
    r.chat
      .map(
        (m) =>
          `<div class="msg ${m.by === state.me ? 'me' : ''}"><div class="small">${safe(person(m.by))} · ${time(m.at)}</div>${safe(m.text)}</div>`,
      )
      .join('') || '<p class="sub">No messages yet.</p>';
  if (pinned) feed.scrollTop = feed.scrollHeight;
  $('chat-form').hidden = done(r);
  $('closed').hidden = !done(r);
}
function chat(id) {
  modal(
    'Ride chat',
    `<p class="sub">Only the driver and passengers on board when a message is sent can see it. Keep personal details private.</p>
   <div id="chat" role="log" class="detail"></div>
   <form id="chat-form"><input name="text" aria-label="Message" placeholder="Message" required maxlength="350" autocomplete="off"><button class="btn">Send</button></form>
   <p id="closed" class="small detail" hidden>This conversation has ended.</p>`,
  );
  activeChat = id;
  updateChat();
}
const decisions = {
  start: ['Start ride', 'This closes bookings and locks the passenger list.'],
  cancel: ['Cancel ride', 'All reservations on this ride will be cancelled.'],
  complete: ['Finish ride', 'This moves the ride to History and closes the chat.'],
  withdraw: ['Cancel booking', 'Your seat will be released and you will lose access to the ride chat.'],
  rotate: [
    'Replace QR code and link',
    'The previous QR code and link will stop working. Current members keep their access.',
  ],
  close: [
    'Close group',
    'This permanently deletes the group, rides and messages for everyone. Private safety reports are retained separately.',
  ],
  leave: ['Leave group', 'Your rides will no longer appear in My groups. You’ll need an invite to return.'],
  book: ['Book a seat', 'Reserve one seat for yourself. Settle directly after the trip.'],
};
function confirmChoice(act, key) {
  const [title, details] = decisions[act];
  const ride = state.rides.find((r) => r.id === key);
  const name = ride
    ? `${safe(ride.from)} to ${safe(ride.to)}<br>${stamp(ride.departure)} · ${fareLabel(ride)}`
    : safe(state.title);
  const bad = ['cancel', 'close', 'leave', 'withdraw'].includes(act);
  modal(
    title + '?',
    `<div class="stack"><p><b>${name}</b></p><p>${details}</p>
    ${act === 'book' ? carDetails(ride) : ''}
    <div class="actions">${btn('dismiss', 'Go back', 'alt')}${btn('confirm', title, bad ? 'red' : '', act + '|' + key)}</div></div>`,
  );
}
async function refresh(manual = false) {
  if (!state || practice || polling || busy) return;
  polling = true;
  const snapshot = state;
  const previous = snapshot.now;
  try {
    const data = await api('sync', {
      room: snapshot.room,
      rev: snapshot.rev,
      sitePaused: snapshot.sitePaused,
      strict: snapshot.strict,
      asOf: snapshot.now,
    });
    if (state !== snapshot || busy) return;
    if (!data.same) {
      const changed = data.rides.filter((r) =>
        snapshot.rides.some(
          (w) =>
            w.id === r.id &&
            (w.driver === snapshot.me || w.booked) &&
            (w.status !== r.status || w.available !== r.available || w.pickupAt !== r.pickupAt),
        ),
      );
      if (changed.length && !manual && !dialog.open)
        notify('Ride updated · ' + changed[0].from + ' to ' + changed[0].to);
    }
    if (
      !data.same &&
      !dialog.open &&
      data.requests.some(
        (q) =>
          q.rider === data.me &&
          q.status === 'matched' &&
          snapshot.requests.some((p) => p.id === q.id && p.status === 'waiting'),
      )
    )
      notify('A driver accepted your request. Check My rides.');
    accept(data);
    if (data.same && state.alerts?.some((a) => previous < a.at + 3600000 && a.at + 3600000 <= now())) draw();
    if (
      data.same &&
      (localInput(previous).slice(0, 10) !== localInput(now()).slice(0, 10) ||
        state.requests.some((q) => previous < q.departure && q.departure <= now()) ||
        state.rides.some(
          (r) =>
            r.status === 'open' &&
            [r.departure - 1800000, r.departure, r.departure + 3600000].some(
              (t) => previous < t && t <= now(),
            ),
        ))
    )
      draw();
    $('live').className = 'live';
    $('live').textContent = connection = 'Live';
    if (manual) notify('Rides updated.');
  } catch (e) {
    if (state !== snapshot || busy) return;
    if ([401, 403, 404].includes(e.status)) return lost(e);
    $('live').className = 'live off';
    $('live').textContent = connection = 'Reconnecting';
    if (manual) notify(e.message);
  } finally {
    polling = false;
  }
}
async function change(action, fields, button) {
  if (busy) return;
  busy = true;
  const oldLabel = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.textContent = 'Please wait…';
  }
  if ($('feedback')) $('feedback').hidden = true;
  let retry = false;
  try {
    const data = await api(action, { room: state?.room, ...fields });
    if (data.closed) {
      location.replace('/');
      return;
    }
    if (action === 'create' || action === 'join') {
      enter(data);
      if (action === 'create') invite();
      return;
    }
    if (action !== 'message') dialog.close();
    if (action === 'requestRide') {
      tab = 'requests';
      if (!practice) clearDraft();
      resetFilters();
    }
    if (action === 'takeRequest') {
      tab = 'mine';
      resetFilters();
    }
    if (action === 'complete') {
      tab = 'past';
      resetFilters();
    }
    if (action === 'publish' || (action === 'book' && onlyOpen)) {
      tab = action === 'publish' ? 'all' : 'mine';
      resetFilters();
    }
    accept(data);
    if (parcelActions.includes(action)) {
      parcelList();
      if (data.wrongParcel) notify('Incorrect code. Five unsuccessful attempts lock the code.');
    } else if (
      ['sandboxLink', 'payee', 'payClaim', 'payDispute', 'payReceive', 'riderRate'].includes(action)
    ) {
      paymentPanel(state.rides.find((t) => t.id === fields.ride));
    } else if (['makeLink', 'revokeLink', 'rate'].includes(action)) {
      const current = state.rides.find((x) => x.id === fields.ride);
      if (current && involved(current)) tripPanel(current);
    } else if (['checkin', 'resetCode'].includes(action)) {
      const ride = state.rides.find((r) => r.id === fields.ride);
      if (ride?.status === 'open' && involved(ride)) boarding(ride);
      if (data.incorrect)
        notify(
          data.remaining
            ? 'Incorrect code. ' + data.remaining + ' attempts left.'
            : 'Code locked. Ask the passenger to reset it.',
        );
    } else if (action === 'rotate') invite();
    else if (action === 'book') {
      const trip = state.rides.find((r) => r.id === fields.ride);
      if (trip) receipt(trip);
    } else if (action === 'message') {
      const form = $('chat-form');
      if (form) {
        form.reset();
        form.elements.text.focus();
        $('chat').scrollTop = $('chat').scrollHeight;
      }
    } else
      notify(
        {
          contacts: 'Trusted people saved.',
          helpAlert: 'Alert is visible to your trusted people.',
          safeAgain: 'Alert ended.',
          requestRide: 'Your request is visible to the group.',
          takeRequest: 'Request accepted and seat reserved.',
          cancelRequest: 'Request withdrawn.',
          atPickup: 'Passengers can see you are at pickup.',
          applyDriver: 'Vehicle sent for review.',
          reviewDriver: 'Driver decision saved.',
          arrive: 'Arrival shared with your ride.',
          pauseGroup: state.paused ? 'Group bookings paused.' : 'Group pause lifted.',
          book: 'Your seat is booked.',
          withdraw: 'Booking cancelled.',
          cancel: 'Ride cancelled.',
          publish: 'Ride published.',
          start: 'Ride started.',
          complete: 'Ride completed.',
        }[action] || 'Saved.',
      );
  } catch (e) {
    if ([401, 404].includes(e.status)) {
      lost(e);
      return;
    }
    retry = !!state;
    notify(e.message);
  } finally {
    busy = false;
    if (button) {
      button.disabled = false;
      button.innerHTML = oldLabel;
    }
    if (retry) refresh();
  }
}
document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const fields = Object.fromEntries(new FormData(form));
  let action = form.id;
  if (action === 'deleteAccount') return login('erase', event.submitter);
  if (action === 'contacts' || parcelActions.includes(action.split('-')[0]))
    return handoffSubmit(form, fields, event.submitter);
  if (action === 'savePlace') {
    const stop = fields.stop.trim();
    if (!stop || places().includes(stop) || places().length >= 12)
      return notify('Enter a new place. Up to 12 can be saved.');
    if (savePlaces([...places(), stop])) placesPanel();
    return;
  }
  if (
    action === 'payClaim' ||
    action === 'payee' ||
    action.startsWith('rider-') ||
    action.startsWith('verify-')
  )
    return travelSubmit(action, fields, event.submitter);
  if (action === 'plan' || action === 'planDialog') {
    const from = fields.from.trim().replace(/\s+/gu, ' '),
      to = fields.to.trim().replace(/\s+/gu, ' ');
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) return notify('Enter two different stops.');
    draft = { from, to, service: fields.service };
    return quoteForm();
  }
  if (action === 'calculate') return calculate(fields, event.submitter || form.querySelector('button'));
  if (action === 'rate') fields.stars = Number(fields.stars);
  if (action === 'use-link') {
    const dest = parseInvitation(fields.url);
    if (dest) location.assign(dest);
    else notify('Paste the complete RideMates invitation from this site.');
    return;
  }
  if (
    ['applyDriver', 'reviewDriver', 'preflight', 'report'].includes(action) ||
    action.startsWith('pin-') ||
    action.startsWith('resolve-')
  )
    return safetySubmit(action, fields, event.submitter);
  if (action === 'create') {
    fields.sample = fields.sample === 'on';
    fields.extended = fields.life === 'extended';
  }
  if (action === 'join') fields.invite = location.hash.slice(6);
  if (action === 'publish' || action === 'requestRide') {
    Object.assign(fields, form.autoPrice || {});
    fields.bags = Number(fields.bags ?? 0);
    fields.publicStop = fields.publicStop === 'on';
    if (action === 'publish') fields.seats = Number(fields.seats);
    fields.fare = Number(fields.fare);
    fields.departure = new Date(fields.departure).getTime();
  }
  if (action === 'chat-form') {
    action = 'message';
    fields.ride = activeChat;
  }
  change(action, fields, event.submitter || form.querySelector('button'));
});
document.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-act]');
  if (!el || busy) return;
  const { act, key } = el.dataset;
  if (act === 'eraseAccount')
    return modal(
      'Delete your account?',
      `<form id="deleteAccount"><p>This permanently removes your server passkey account and signs out every device. The passkey in your device settings, previous trip records, saved places and safety reports are separate.</p>${checkField('understood', 'I understand this cannot be undone.')}<button class="btn red">Verify with my passkey and delete</button></form>`,
    );
  if (['register', 'login', 'logout'].includes(act)) return login(act, el);
  if (act === 'skip') return (state ? board : $('home')).focus();
  if (act === 'link') return openLink();
  if (act === 'toHub') return planModal({ service: 'City', to: landmarks[Number(key)] });
  if (groupActions.includes(act)) return handoffClick(act, key, el);
  if (travelActs.includes(act)) return travelClick(act, key, el);
  if (journeyBtns.includes(act)) return journeyClick(act, key, el);
  if (act === 'demo' || act === 'reset') {
    dialog.close();
    history.replaceState(null, '', '/#demo');
    $('toast').hidden = true;
    return practiceBoard();
  }
  if (act === 'exit') {
    if (location.hash === '#demo') history.replaceState(null, '', '/');
    practice = null;
    offset = 0;
    window.scrollTo(0, 0);
    return init();
  }
  if (act === 'help') return help();
  if (safetyButtons.includes(act)) return safetyClick(act, key, el);
  if (act === 'dismiss') return dialog.close();
  if (act === 'retry') return location.reload();
  if (act === 'new') return newGroup(true);
  if (!state) return;
  if (act === 'tab') {
    tab = key;
    resetFilters();
    draw();
    return;
  }
  if (act === 'clear') {
    resetFilters();
    draw();
    return;
  }
  if (act === 'available') {
    onlyOpen = !onlyOpen;
    draw();
    return;
  }
  if (act === 'return') return offer(key);
  if (act === 'swap') {
    const { from, to } = $('publish').elements;
    [from.value, to.value] = [to.value, from.value];
    return;
  }
  if (act === 'later') {
    const input = $('publish').elements.departure;
    const target = localInput(Math.ceil((now() + Number(key) * 60000) / 60000) * 60000);
    input.value = target > input.max ? input.max : target;
    return;
  }
  if (act === 'download') return downloadQR();
  if (act === 'calendar') return saveEvent(key);
  if (act === 'refresh') return refresh(true);
  if (act === 'offer') return offer();
  if (act === 'invite') return invite();
  if (act === 'copy' || act === 'share') {
    const field = $('shareURL');
    try {
      if (act === 'share') await navigator.share({ title: 'RideMates', url: field.value });
      else {
        await navigator.clipboard.writeText(field.value);
        $('copied').textContent = 'Copied. Send the invite to your friends.';
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        field.focus();
        field.select();
        $('copied').textContent = 'Select and copy the link above.';
      }
    }
    return;
  }
  if (act === 'chat') return chat(key);
  if (Object.hasOwn(decisions, act)) return confirmChoice(act, key);
  if (act === 'confirm') {
    const [action, ride] = key.split('|');
    return change(action, { ride }, el);
  }
});
dialog.addEventListener('close', () => {
  if (!dialog.open) {
    activeChat = '';
    $('inside').innerHTML = '';
  }
});
dialog.addEventListener('cancel', (e) => {
  if (busy) e.preventDefault();
});
window.addEventListener('hashchange', () => location.reload());
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});
window.addEventListener('online', () => refresh());
setInterval(() => {
  if (!document.hidden && state) refresh();
}, 8000);
document.addEventListener('input', (event) => {
  if (event.target.id === 'find' && state) {
    query = event.target.value;
    $('results').innerHTML = rideList();
  }
});
document.addEventListener('change', (event) => {
  if (event.target.id === 'when' && state) {
    dayFilter = event.target.value;
    $('results').innerHTML = rideList();
  }
});
window.addEventListener('offline', () => {
  if (state && !practice) {
    $('live').className = 'live off';
    $('live').textContent = connection = 'Offline';
  }
});
async function downloadQR() {
  if (!state?.owner) return;
  const url = $('shareURL')?.value;
  if (!url) return;
  const src = URL.createObjectURL(new Blob([invitationQR(url)], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = image.naturalWidth * 4;
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    if (!dialog.open || $('shareURL')?.value !== url) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'RideMates-invite.png';
    a.click();
    $('copied').textContent = 'Keep the saved QR private. Replacing the invite invalidates this image.';
  } catch {
    notify('Could not save the QR image. Copy the invite link instead.');
  } finally {
    URL.revokeObjectURL(src);
  }
}

// Generate a single local calendar event. No invite tokens, people or messages leave the board.
function calendarEvent(ride, created) {
  const utc = (ms) =>
    new Date(ms)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
  const escape = (s) =>
    s
      .replace(/\\/g, '\\\\')
      .replace(/\r\n?|\n/g, '\\n')
      .replace(/[;,]/g, '\\$&');
  const utf8 = new TextEncoder();
  const fold = (line) => {
    let bytes = 0,
      out = '';
    for (const ch of line) {
      const n = utf8.encode(ch).length;
      if (bytes + n > 75) {
        out += '\r\n ';
        bytes = 1;
      }
      out += ch;
      bytes += n;
    }
    return out;
  };
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RideMates//Ride//EN',
    'BEGIN:VEVENT',
    'UID:' + ride.id + '@ridemates',
    'DTSTAMP:' + utc(created),
    'DTSTART:' + utc(ride.departure),
    'SUMMARY:Ride to ' + escape(ride.to),
    'LOCATION:' + escape(ride.from),
    'CLASS:PRIVATE',
    'DESCRIPTION:Check RideMates for changes before leaving.',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n');
}
function saveEvent(key) {
  const ride = state.rides.find((r) => r.id === key);
  if (practice || !ride || !involved(ride) || ride.status !== 'open' || ride.departure <= now())
    return notify('Check the latest ride details first.');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([calendarEvent(ride, now())], { type: 'text/calendar;charset=utf-8' }),
  );
  a.download = 'RideMates.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  notify('Open the .ics file in your calendar. Changes won’t sync automatically.');
}
function receipt(r) {
  modal(
    practice ? 'Demo seat booked' : 'Your seat is booked',
    `
    <div id="receipt" data-ride="${r.id}" data-code="${r.ticket?.code ?? ''}">
      <p class="date">${icon('ticket')} ${stamp(r.departure)}</p>
      <h3>${route(r)}</h3>
      <p>${safe(person(r.driver))} · ${fareLabel(r)}</p>
      ${carDetails(r)}${ticketBody(r)}
      ${r.note ? `<p class="sub">${safe(r.note)}</p>` : ''}
    </div>
    <p class="sub detail">${practice ? 'This is a sample booking. Exit the demo to start a private group.' : 'Find this booking under My rides. Confirm the pickup point with your driver in ride chat.'}</p>
    <div class="actions">${btn('chat', icon('chat') + 'Ride chat', '', r.id)}${practice ? '' : btn('calendar', icon('calendar') + 'Calendar', 'alt', r.id)}${btn('dismiss', 'Done', 'text')}</div>`,
  );
}
