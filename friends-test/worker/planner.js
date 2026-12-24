// Public planning, private requests and participant tools.
const landmarks = RideRules.hubs.map((h) => h[0]);
const modes = ['City', 'Airport', 'Intercity'];
const selection = (items, current) =>
  items.map((x) => `<option ${x === current ? 'selected' : ''}>${safe(x)}</option>`).join('');
const placesList = (source) =>
  `<datalist id="${source}">${[...new Set([...landmarks, ...places(), ...(state?.rides ?? []).flatMap((r) => [r.from, r.to])])].map((x) => `<option value="${safe(x)}"></option>`).join('')}</datalist>`;
const airport = landmarks[1];
const rupees = (p) => '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const journeyBtns = [
  'planner',
  'planSwap',
  'airportPlan',
  'tripGuide',
  'example',
  'backPlan',
  'editQuote',
  'planNext',
  'newRequest',
  'cancelAsk',
  'takeAsk',
  'confirmAsk',
  'tripInfo',
  'rebook',
  'pickupNow',
  'makeStatus',
  'revokeStatus',
  'copyStatus',
  'printTrip',
  'refreshStatus',
  'removeDraft',
];
let draft = null,
  trackerTimer;
function readDraft() {
  try {
    const d = JSON.parse(sessionStorage.getItem('ride-plan'));
    if (d?.expires > Date.now()) return d;
    if (d) clearDraft();
    return null;
  } catch {
    return null;
  }
}
function clearDraft() {
  try {
    sessionStorage.removeItem('ride-plan');
  } catch {}
}
function directionLink(r, label = 'Directions') {
  const params = new URLSearchParams({ api: '1', origin: r.from, destination: r.to, travelmode: 'driving' });
  if (r.stops?.length) params.set('waypoints', r.stops.join('|'));
  return `<a href="https://www.google.com/maps/dir/?${safe(params.toString())}" class="text map-out" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${label} ↗</a>`;
}
function planFields(d = {}, source = 'suggestions') {
  return `${placesList(source)}<div class="plan-fields"><label><span class="sr">Pickup</span><input name="from" placeholder="Enter pickup" list="${source}" maxlength="48" required autocomplete="off" value="${safe(d.from)}"></label>
 <label><span class="sr">Destination</span><input name="to" placeholder="Where to?" list="${source}" maxlength="48" required autocomplete="off" value="${safe(d.to)}"></label>${btn('planSwap', icon('swap') + '<span class="sr">Swap stops</span>', 'alt small')}</div>`;
}
function landingPage() {
  $('home').className = 'landing planning';
  $('story').hidden = false;
  gate.innerHTML = `<div class="pitch"><div class="eyeline">${icon('people')} Private carpooling</div>
 <h1>One ride.<br><span>Better together.</span></h1>
 <p>Plan your route, split the cost and ride with friends.</p>
 <form id="plan" class="route-search">${planFields()}
 <p class="auto-hint" id="autoHint" aria-live="polite" hidden></p>
 <div class="plan-row"><label><span class="sr">Trip type</span><select name="service">${selection(modes, 'City')}</select></label><button class="btn amber-btn">Estimate cost ${icon('route')}</button></div></form>
 <div class="entry-actions">${btn('register', 'Create a passkey', 'text')}<span>·</span>${btn('demo', icon('play') + 'Try the demo', 'text')}</div>
 <p id="signin-error" class="warn" role="alert" hidden></p></div>
 <figure class="sunset"><img src="/jaipur.webp" width="900" height="600" fetchpriority="high" alt="Friends driving through Jaipur past Hawa Mahal at sunset">
 <figcaption>${icon('pin')} Jaipur, India</figcaption></figure>`;
  $('story').innerHTML =
    `<div class="between"><h2>Plan your next ride</h2>${btn('help', 'How it works ' + icon('more'), 'text')}</div>
 <div class="ways">${[
   ['clock', 'Plan ahead', 'Request a seat for a specific time.', 'planner', 'City'],
   ['plane', 'Airport pickup', 'Coordinate the pickup zone and bags.', 'airportPlan', 'Airport'],
   ['route', 'Intercity', 'Compare road trip costs with friends.', 'planner', 'Intercity'],
   ['car', 'Offer a ride', 'Check your vehicle and share empty seats.', 'tripGuide', 'Drive'],
 ]
   .map(
     ([i, t, h, a, k]) =>
       `<button data-act="${a}" data-key="${k}"><span class="way-icon">${icon(i)}</span><b>${t}</b><span>${h}</span>${icon('more')}</button>`,
   )
   .join('')}</div>
 <div class="explore"><div><h2>Explore Jaipur</h2><p>Plan a ride to the forts, markets or the old city.</p></div><div class="actions">${btn('discover', 'Find a destination', 'ink')}${btn('viewPlaces', 'Saved places', 'alt')}${btn('tripHelp', 'Travel help · हिन्दी', 'text')}</div></div>
 <div class="private-cta"><div><h2>Keep your group private</h2><p>Invite friends by QR code. Check the vehicle and confirm each passenger with a private boarding code.</p></div>${btn('link', icon('qr') + 'Join with link', 'ink')}</div>`;
}
Object.assign(paths, { plane: 'm3 15 7-4V5q0-4 2-4t2 4v6l7 4v2l-7-2v4l2 2v1l-4-1-4 1v-1l2-2v-4l-7 2z' });
function planModal(d = {}) {
  modal(
    'Plan a ride',
    `<form id="planDialog" class="route-search">${planFields(d, 'modalPlaces')}
 <label>Trip type<select name="service">${selection(modes, d.service ?? 'City')}</select></label>
 <button class="btn">Estimate cost</button></form>`,
  );
}
function quoteForm() {
  const points = RideRules.waypoints(draft),
    auto = RideRules.routeModel(points);
  if (auto && !draft.quote) {
    draft.km = auto.metres / 1000;
    draft.minutes = auto.minutes;
  }

  modal(
    'Estimate the cost',
    `<div class="summary-route">${route(draft)}${directionLink(draft, 'Check route in Google Maps')}</div>
 ${auto ? `${routeDrawing(auto.points)}<p class="sub">Estimated from the built-in stop network · ${auto.metres / 1000} km · ${auto.minutes} min. This diagram is for planning. Edit distance or time below to use your own route.</p>` : '<p class="sub">Outside the stop network. Check the route and enter road distance and time. Or try two places from the suggestions.</p>'}
 <form id="calculate"><div class="cols">
 <label>Distance · km<input name="km" required type="number" min="0.1" max="2000" step="0.1" placeholder="12" value="${safe(draft.km)}" inputmode="decimal"></label>
 <label>Time · min<input name="minutes" required type="number" min="1" max="2880" placeholder="30" inputmode="numeric" value="${safe(draft.minutes)}"></label></div>
 <div class="cols"><label>Split between<select name="split">${selection([1, 2, 3, 4, 5, 6], draft.split ?? 2)}</select></label>
 <label>Trip type<select name="service">${selection(modes, draft.service)}</select></label></div>
 <p class="sub">Use a sample to try it, or enter your own figures. These are illustrative car costs. Tolls, tax, parking and extra fees are excluded.</p>
 <button class="btn">Compare costs</button>
 <div class="between">${btn('backPlan', 'Edit route', 'text')}${btn('example', 'Fill sample', 'text')}</div></form>`,
  );
}
async function calculate(f, button) {
  const inputs = {
    metres: Math.round(Number(f.km) * 1000),
    minutes: Number(f.minutes),
    split: Number(f.split),
    service: f.service,
  };
  button.disabled = true;
  try {
    const p = draft;
    const points = RideRules.waypoints(p),
      auto = RideRules.routeModel(points);
    const useRoute = auto && inputs.metres === auto.metres && inputs.minutes === auto.minutes;
    const result = useRoute
      ? practice
        ? RideRules.automatic({ ...inputs, points }, now())
        : await api('autoQuote', { points, split: inputs.split, service: inputs.service })
      : practice
        ? RideRules.estimate(inputs, now())
        : await api('estimate', inputs);
    if (!dialog.open || draft !== p || !$('calculate')) return;
    Object.assign(p, inputs, { km: inputs.metres / 1000, quote: result });
    modal(
      'Compare trip costs',
      `<div class="stack quote-list">
   <div class="summary-route">${route(p)}<p>${p.service} · ${p.km} km · ${p.minutes} min · ${p.split} sharing</p></div>
   ${result.route ? '<small>Automatic estimate · built-in routes</small>' : ''}
   ${result.options
     .map(
       (
         o,
         i,
       ) => `<details ${i ? '' : 'open'}><summary><b>${o.name}</b><strong>${rupees(o.share)} each</strong></summary>
     <div class="ledger">${Object.entries({
       Base: o.base,
       Distance: o.distance,
       Time: o.duration,
       'Minimum adjustment': o.minimum,
     })
       .filter(([, v]) => v > 0)
       .map(([l, v]) => `<div class="between"><span>${l}</span><span>${rupees(v)}</span></div>`)
       .join('')}<div class="between"><b>Whole trip</b><b>${rupees(o.total)}</b></div></div>
     </details>`,
     )
     .join('')}
   ${result.route ? `<div id="routeMap">${btn('viewRouteMap', 'Preview stops on street map', 'full alt')}<small>Loads OpenStreetMap tiles for this area. The map provider sees your IP address and the area shown.</small></div>` : ''}
   <p class="sub">Planning estimate until ${time(result.expires)}. Sample rates, rounded to rupees. ${p.service === 'Intercity' ? 'One-day minimum of 250 km. ' : ''}No payment or seat is reserved. Agree on a contribution with your group.</p>
   ${btn('planNext', state ? 'Request a seat' : 'Use route in my group', 'ink full')}
   ${btn('editQuote', 'Change estimate', 'text')}</div>`,
    );
  } catch (e) {
    notify(e.message);
  } finally {
    button.disabled = false;
  }
}
function extras(d = {}) {
  return `<div class="cols"><label>Trip type<select name="service">${selection(modes, d.service ?? 'City')}</select></label>
 <label class="bag-input" ${d.service === 'Airport' ? '' : 'hidden'}>Bags<select name="bags">${selection([0, 1, 2, 3, 4, 5, 6], d.bags ?? 0)}</select></label></div>
 <label class="flight-input" ${d.service === 'Airport' ? '' : 'hidden'}>Flight number (optional)<input maxlength="10" name="flight" placeholder="AI 123" value="${safe(d.flight)}"><small>Your group can see this number. Use the note for your pickup zone.</small></label>
 <details class="extra-stops"  ${d.stops?.length ? 'open' : ''}><summary>Up to two extra stops</summary><label>First stop<input list="viaStops" name="via1" maxlength="48" value="${safe(d.stops?.[0])}"></label><label>Second stop<input list="viaStops" name="via2" maxlength="48" value="${safe(d.stops?.[1])}"></label></details>${placesList('viaStops')}`;
}
function extrasText(r) {
  return `<div class="journey-meta">${safe(r.service)}${r.flight ? ' · ' + safe(r.flight) : ''}${r.pricing === 'auto' ? ' · ' + safe(r.option) + ' · ' + r.metres / 1000 + ' km · ' + r.minutes + ' min' : ''}${r.service === 'Airport' ? ' · ' + r.bags + ' bag' + (r.bags === 1 ? '' : 's') : ''}${r.stops?.length ? ' · via ' + r.stops.map(safe).join(' → ') : ''}</div>`;
}
function requestForm(d = {}) {
  if (paused()) return notify('Ride requests are paused.');
  const first = Math.ceil((now() + 60000) / 60000) * 60000,
    last = Math.min(state.expires - 7200000, now() + 90 * 86400000);
  if (first > last) return notify('This group expires too soon for another request.');
  const when = Math.min(last, Math.ceil((first + 3600000) / 300000) * 300000);
  modal(
    'Request a seat',
    `<p class="sub">Your group will see this request. A driver who accepts it reserves one seat for you.</p>
 <form id="requestRide">${hidden('request', RideRules.id())}${planFields(d, 'requestPlaces')}${extras(d)}
 <label>Departure · local time<input name="departure" required type="datetime-local" min="${localInput(first)}" max="${localInput(last)}" value="${localInput(when)}"></label>
 ${shareFields()}
 <label>Proposed contribution · ₹<input name="fare" type="number" min="0" max="9999" required inputmode="numeric" value="${safe(d.fare ?? 0)}"></label>
 <label>Pickup note (optional)<input name="note" maxlength="120" placeholder="Public entrance or airport pickup zone"></label>
 ${checkField('publicStop', 'I chose safe public stops and agree to this seat if a driver accepts.')}
 <p class="sub">Settle directly after the trip. If a driver cancels before departure, the request reopens. Withdraw it if your plans change.</p>
 <button class="btn full">Post request</button></form>`,
  );
  const form = $('requestRide');
  if (d.useAuto && form?.elements) {
    form.elements.party.value = String(d.split ?? 2);
    if (d.split > 4) form.elements.classChoice.value = 'XL';
    autoShare(form, form.querySelector('[data-act=estimateShare]'));
  }
}
function requestCards() {
  const list = state.requests
    .filter((q) => q.status !== 'matched' && (q.rider === state.me || q.departure > now()))
    .sort((a, b) => a.departure - b.departure);
  return (
    list
      .map((q) => {
        const own = q.rider === state.me,
          live = q.status === 'waiting' && q.departure > now();
        return `<article class="card request-card"><div class="between"><b>${safe(person(q.rider))} · 1 seat</b><span class="pill dim">${!live ? (q.status === 'cancelled' ? 'Withdrawn' : 'Expired') : own ? 'Waiting for driver' : 'Requested'}</span></div>
 <h3>${route(q)}</h3>${extrasText(q)}<p>${stamp(q.departure)} · ${fareLabel(q)}</p>
 ${q.note ? `<p class="sub">${safe(q.note)}</p>` : ''}
 ${own ? (live ? btn('cancelAsk', 'Withdraw request', 'small alt', q.id) : btn('newRequest', 'Request again', 'small alt', q.id)) : paused() ? '<p>Requests paused</p>' : btn('takeAsk', practice || driverReady() ? 'Review & accept' : 'Complete driver check', 'small', q.id)}</article>`;
      })
      .join('') ||
    `<div class="empty"><h3>No requests yet</h3><p>Ask your group for a seat and a friend can offer to drive.</p>${btn('newRequest', 'Request a seat', 'small')}</div>`
  );
}
function trackingTitle(r) {
  return r.status === 'completed'
    ? 'Trip finished'
    : r.status === 'running'
      ? 'On the way'
      : r.status === 'cancelled'
        ? 'Cancelled'
        : r.pickupAt
          ? 'Driver at pickup'
          : 'Scheduled';
}
function timeline(r) {
  return `<div class="trip-track">${[
    ['Scheduled departure', r.departure],
    ['Driver at pickup', r.pickupAt],
    ['On the way', r.started],
    ['Completed', r.completed],
  ]
    .map(
      ([s, t]) =>
        `<div class="between ${t ? 'recorded' : ''}"><span>${s}</span><span>${t ? stamp(t) : '—'}</span></div>`,
    )
    .join('')}</div>`;
}
function tripPanel(r) {
  const finished = r.status === 'completed',
    driving = r.driver === state.me;
  const url = r.link ? location.origin + '/#track=' + state.room + '.' + r.link : '';
  modal(
    finished ? 'Trip receipt' : 'Trip details',
    `<div class="stack journey-sheet" id="tripSheet" data-ride="${r.id}">
 <div class="summary-route"><b>${trackingTitle(r)}${r.sample || practice ? ' · Practice' : ''}</b><h3>${route(r)}</h3>${extrasText(r)}
 <p>${safe(person(r.driver))} · ${r.vehicle ? safe(r.vehicle) : 'Driver'}</p></div>
 ${timeline(r)}
 <div class="between"><span>Contribution per seat</span><b>${rupees(100 * r.fare)}</b></div>
 ${driving ? `<div class="between"><span>${r.passengers.length} reserved · estimated total</span><b>${rupees(100 * r.fare * r.passengers.length)}</b></div>` : ''}
 ${finished ? paymentSummary(r) : ''}
 <p class="sub">Trip ${r.id.slice(0, 10)} · Group record only. No bank verification.</p>
 <div class="no-print">${directionLink(r, 'Open route in Google Maps')}</div>
 ${
   finished
     ? `<div class="no-print stack">${r.booked ? (r.stars ? `<b>Your rating · ${r.stars} / 5</b>` : `<form id="rate">${hidden('ride', r.id)}<label>Rate the driver<select name="stars" required><option value="">Choose a rating</option>${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${'★'.repeat(n)} · ${n}/5</option>`).join('')}</select></label><p class="sub">One rating per seat. Group averages may reveal individual ratings in a small group.</p><button class="btn alt">Save rating</button></form>`) : ''}
 ${btn('printTrip', 'Print or save PDF', 'ink')}${btn('rebook', 'Request again', 'alt', r.id)}</div>`
     : ''
 }
 ${
   !practice && (url || r.status === 'running' || (r.status === 'open' && now() <= r.departure + 3600000))
     ? `<div class="review no-print"><b>Share trip status</b><p class="sub">Anyone with this link can see the pickup, destination, times and trip status. It excludes names, chat, codes and live location. Access ends on cancellation, one hour after completion or when the group closes.</p>
 ${url ? `<label>Private status link<input id="statusURL" readonly value="${safe(url)}"></label><div class="actions">${btn('copyStatus', 'Copy link', 'small')}${btn('revokeStatus', 'Revoke link', 'red-line small', r.id)}</div>` : btn('makeStatus', 'Create status link', 'alt small', r.id)}</div>`
     : ''
 }
 </div>`,
  );
}
async function track() {
  clearTimeout(trackerTimer);
  $('home').className = 'account';
  const hash = location.hash;
  const [room, token] = hash.slice(7).split('.');
  try {
    const r = await api('track', { room, token });
    if (location.hash !== hash) return;
    gate.innerHTML = `<div class="review tracking"><div class="kicker">${icon('shield')} Shared status</div><h2>${trackingTitle(r)}${r.sample ? ' · Practice' : ''}</h2><h3>${route(r)}</h3>${timeline(r)}<p class="sub">Updated ${time(r.now)} · local time. No GPS tracking.</p>${btn('refreshStatus', 'Refresh', 'alt small')}<a class="text" href="/">Go to RideMates</a></div>`;
    if (!document.hidden) trackerTimer = setTimeout(track, 15000);
  } catch (e) {
    gate.innerHTML = `<h2>Status unavailable</h2><p class="lead">${safe(e.message)}</p>${btn('refreshStatus', 'Try again', 'alt small')}`;
  }
}
function showGuide() {
  modal(
    'Drive with your group',
    `<div class="stack"><p>Join with a private invite or start a group. Use Driver checks to submit your vehicle and name a second person to check it in person.</p><p>After approval you can offer seats or accept a rider’s request. Check every boarding code while parked.</p><p class="sub">This is a friends pilot. Members settle directly after a trip.</p>${btn('demo', 'Explore the demo', 'ink')}</div>`,
  );
}
function openPlan() {
  if (state) return requestForm({ ...draft, useAuto: !!draft.quote?.route });
  if (!draft) return planModal();
  const d = {
    from: draft.from,
    to: draft.to,
    service: draft.service,
    split: draft.split,
    useAuto: !!draft.quote?.route,
    expires: Date.now() + 15 * 60000,
  };
  try {
    sessionStorage.setItem('ride-plan', JSON.stringify(d));
  } catch {
    return notify('Browser storage is unavailable. Enter the stops inside your group.');
  }
  modal(
    'Use your route',
    `<div class="stack"><h3>${route(d)}</h3><p>Sign in and open a group. Select “Use planned route” to review your request. These two stops stay in this tab for up to 15 minutes.</p>
 ${auth ? '<a href="/" class="btn">My groups</a>' : btn('login', 'Sign in', 'ink') + btn('register', 'Create a passkey', 'alt')}${btn('removeDraft', 'Forget route', 'text')}</div>`,
  );
}
async function journeyClick(act, key, el) {
  const r = state?.rides.find((x) => x.id === key),
    q = state?.requests.find((x) => x.id === key);
  if (act === 'planner') return planModal({ service: key || 'City' });
  if (act === 'airportPlan') return planModal({ service: 'Airport', from: airport });
  if (act === 'planSwap') {
    const { from, to } = el.closest('form').elements;
    [from.value, to.value] = [to.value, from.value];
    showHint(el.closest('form'));
    return;
  }
  if (act === 'example') {
    const form = $('calculate').elements;
    const inter = form.service.value === 'Intercity';
    form.km.value = inter ? 270 : 12;
    form.minutes.value = inter ? 310 : 30;
    return;
  }
  if (act === 'backPlan') return planModal(draft);
  if (act === 'editQuote') return quoteForm();
  if (act === 'planNext') return openPlan();
  if (act === 'removeDraft') {
    clearDraft();
    dialog.close();
    if (state) draw();
    return;
  }
  if (act === 'tripGuide') return showGuide();
  if (act === 'refreshStatus') return track();
  if (act === 'newRequest') return requestForm(key === 'draft' ? readDraft() || {} : q || {});
  if (act === 'rebook' && r) return requestForm(r);
  if (act === 'cancelAsk' && q) return change('cancelRequest', { request: key }, el);
  if (act === 'takeAsk' && q) {
    if (!practice && !driverReady()) return driverPanel();
    return modal(
      'Accept this request?',
      `<div class="stack"><h3>${route(q)}</h3>${extrasText(q)}<b>${stamp(q.departure)} · ${fareLabel(q)}</b><p>Reserve one seat for ${safe(person(q.rider))} in ${practice ? 'a practice car' : safe(state.application.vehicle)}. Confirm the route is safe and you accept the proposed contribution.</p>
   ${directionLink(q, 'Review route in Google Maps')}${btn('confirmAsk', 'Accept & reserve', 'full', q.id + '|' + (state.application?.id ?? ''))}</div>`,
    );
  }
  if (act === 'confirmAsk') {
    const [request, application] = key.split('|');
    return change('takeRequest', { request, application, publicStop: true }, el);
  }
  if (act === 'tripInfo' && r) return tripPanel(r);
  if (act === 'pickupNow' && r) return change('atPickup', { ride: key }, el);
  if (act === 'makeStatus' || act === 'revokeStatus')
    return change(act === 'makeStatus' ? 'makeLink' : 'revokeLink', { ride: key }, el);
  if (act === 'copyStatus') {
    const input = $('statusURL');
    try {
      await navigator.clipboard.writeText(input.value);
      el.textContent = 'Copied';
    } catch {
      input.select();
      notify('Copy the selected link.');
    }
    return;
  }
  if (act === 'printTrip') return window.print();
}
document.addEventListener('change', (event) => {
  const t = event.target;
  if (t.name !== 'service') return;
  const form = t.closest('form');
  const bags = form?.querySelector('.bag-input');
  const flight = form?.querySelector('.flight-input');
  if (flight) flight.hidden = t.value !== 'Airport';
  if (bags) bags.hidden = t.value !== 'Airport';
  if (
    t.value === 'Airport' &&
    form?.elements.to &&
    !form.elements.to.value &&
    !form.elements.from.value.toLowerCase().includes('airport')
  )
    form.elements.to.value = airport;
  showHint(form);
});
document.addEventListener('visibilitychange', () => {
  if (/^#track=/.test(location.hash)) {
    clearTimeout(trackerTimer);
    if (!document.hidden) track();
  }
});
