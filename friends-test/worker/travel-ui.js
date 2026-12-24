// Trip pricing, location and expense controls. Bind only after a user action.
const travelActs = [
  'viewRouteMap',
  'estimateShare',
  'openLocation',
  'sendLocation',
  'stopLocation',
  'streetMap',
  'payment',
  'costs',
  'payCSV',
  'accountCopy',
  'viewPlaces',
  'rememberPlace',
  'forgetPlace',
  'discover',
  'tripHelp',
];
const hubPoint = (i) => {
  const a = RideRules.hubs[i];
  return a ? { lat: a[1], lon: a[2] } : null;
};
function routeDrawing(path, point) {
  const nodes = (path || []).map(hubPoint).filter(Boolean);
  if (point) nodes.push(point);
  if (nodes.length < 2) return '';
  const xs = nodes.map((p) => p.lon),
    ys = nodes.map((p) => p.lat);
  const center = (a) => (Math.min(...a) + Math.max(...a)) / 2;
  const x = center(xs),
    y = center(ys),
    scale = Math.min(
      235 / Math.max(0.002, Math.max(...xs) - Math.min(...xs)),
      91 / Math.max(0.002, Math.max(...ys) - Math.min(...ys)),
    );
  const pos = nodes.map((p) => [
    +(150 + (p.lon - x) * scale).toFixed(2),
    +(64 - (p.lat - y) * scale).toFixed(2),
  ]);
  const here = point ? pos.pop() : null,
    first = pos[0],
    last = pos.at(-1);
  return `<svg role="img" aria-label="Route overview from A to B${here ? ' with driver location' : ''}" class="mini-map" viewBox="0 0 300 128" xmlns="http://www.w3.org/2000/svg">
 <path d="M0 22H300M0 55H300M0 88H300M0 121H300M25 0V130M75 0V130M125 0V130M175 0V130M225 0V130M275 0V130" stroke="#e8e6dc"/>
 <polyline points="${pos.join(' ')}" fill="none" stroke="#0b0b0f" stroke-width="4" stroke-linejoin="round"/>
 ${pos.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="#ffb000"/>`).join('')}
 ${[first, last].map(([x, y], i) => `<g transform="translate(${x} ${y})"><circle fill="${i ? '#111' : '#ffb000'}" stroke="#fff" stroke-width="2" r="12"/><text text-anchor="middle" y="4" font-size="12" font-weight="bold" fill="${i ? 'white' : 'black'}">${i ? 'B' : 'A'}</text></g>`).join('')}
 ${here ? `<circle cx="${here[0]}" cy="${here[1]}" r="11" fill="#1975de" opacity=".2"/><circle cx="${here[0]}" cy="${here[1]}" r="6" fill="#0072e4" stroke="white" stroke-width="2"/>` : ''}</svg>`;
}
function shareFields() {
  return `<div class="auto-box">
 <div class="between"><b>Split the trip cost</b>${btn('estimateShare', 'Calculate share', 'small alt')}</div>
 <div class="cols"><label>Cost example<select name="classChoice">${selection(['Economy', 'XL', 'Premium'], 'Economy')}</select></label>
 <label>People sharing<select name="party">${selection([1, 2, 3, 4, 5, 6], 2)}</select></label></div>
 <small data-calculation role="status">Choose named stops from the list for an automatic estimate. Or set your own amount, including ₹0.</small></div>`;
}
const formRoute = (f) =>
  ['from', 'via1', 'via2', 'to']
    .map((k) => f.elements[k]?.value.trim())
    .filter(Boolean)
    .map(RideRules.hub);
function unsetPrice(form) {
  if (!form?.autoPrice) return;
  delete form.autoPrice;
  form.querySelector('[data-calculation]').textContent =
    'Recalculate for the new details or confirm your own contribution.';
}
async function autoShare(form, button) {
  const active = form.elements,
    points = formRoute(form);
  if (!active.from.value.trim() || !active.to.value.trim() || !RideRules.routeModel(points))
    return notify(
      'Choose different places from the stop list for every stop, or enter your own contribution.',
    );
  const request = { service: active.service.value, points, split: +active.party.value },
    option = active.classChoice.value;
  const extant = active.fare.value;
  button.disabled = true;
  try {
    const offer = practice
      ? { ...RideRules.automatic(request, now()), issued: now() }
      : await api('autoQuote', request);
    if (
      !form.isConnected ||
      extant !== active.fare.value ||
      JSON.stringify(points) !== JSON.stringify(formRoute(form)) ||
      active.classChoice.value !== option ||
      +active.party.value !== request.split ||
      request.service !== active.service.value
    )
      return;
    const item = offer.options.find((x) => x.name === option);
    if (!item) return notify('This option is unavailable for this party size or trip type. Try XL.');
    const value = Math.round(item.share / 100);
    if (value > 9999) return notify('The estimated share exceeds the limit. Choose a lower agreed amount.');
    active.fare.value = String(value);
    form.autoPrice = { option, pricing: 'auto', split: offer.split, issued: offer.issued };
    form.querySelector('[data-calculation]').innerHTML =
      `${routeDrawing(offer.route)}<strong>₹${value} per person</strong> · ${offer.metres / 1000} km · ${offer.minutes} min · ${rupees(item.total)} total. Illustrative route and rates. Rounded share valid for 5 minutes. Edit the amount below to override.`;
  } catch (e) {
    notify(e.message);
  } finally {
    button.disabled = false;
  }
}
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.form?.id === 'plan') showHint(t.form);
  if (['from', 'to', 'via1', 'via2', 'service', 'fare', 'party', 'classChoice'].includes(t.name))
    unsetPrice(t.form);
  if (t.name === 'tip' || t.name === 'method') renderTransfer(t.form);
  if (t.id === 'faqSearch') {
    for (const item of $('answers').querySelectorAll('details'))
      item.hidden = !item.textContent.toLowerCase().includes(t.value.trim().toLowerCase());
    $('noneFound').hidden = !!$('answers').querySelector('details:not([hidden])');
  }
});
let broadcaster = null,
  viewer = null;
function stopView() {
  if (viewer) {
    clearMap(viewer);
    if ($('livePoint')) $('livePoint').replaceChildren();
    clearTimeout(viewer.next);
    clearTimeout(viewer.expiry);
    viewer = null;
  }
}
function liveBanner() {
  return broadcaster
    ? `<div class="safety-strip broadcast"><b id="gpsFlag">Sharing GPS with booked passengers</b>${btn('stopLocation', 'Stop sharing', 'red small', broadcaster.ride)}</div>`
    : '';
}
function releaseGPS(s) {
  if (!s) return;
  if (s.watch !== undefined) navigator.geolocation.clearWatch(s.watch);
  clearInterval(s.timer);
  s.lock?.release().catch(() => {});
}
function stopGPS(quiet = false) {
  const s = broadcaster;
  if (!s) return;
  broadcaster = null;
  releaseGPS(s);
  const data = { action: 'gpsStop', room: s.room, ride: s.ride, session: s.session };
  fetch('/api', {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', 'X-Carpool': '1' },
    body: JSON.stringify(data),
  }).catch(() => {});
  if (state && !quiet) draw();
  const flag = $('gpsFlag');
  if (flag) flag.textContent = 'Location sharing stopped';
  const old = $('gpsStopPanel');
  if (old) old.hidden = true;
}
function gpsMessage(text) {
  for (const element of [$('gpsFlag'), $('gpsNote')]) if (element) element.textContent = text;
}
async function beginGPS(r, button) {
  if (!navigator.geolocation) return notify('GPS is unavailable. Check location permission on this device.');
  if (broadcaster || document.hidden || r.driver !== state.me || r.status !== 'running') return;
  const s = (broadcaster = { room: state.room, ride: r.id, session: RideRules.id(), last: 0 });
  button.disabled = true;
  try {
    const params = { room: s.room, ride: s.ride, session: s.session };
    await api('gpsStart', { ...params, consent: true });
    if (broadcaster !== s || document.hidden) {
      await api('gpsStop', params);
      return;
    }
    draw();
    locationPanel(r);
    function fail(err) {
      if (broadcaster !== s) return;
      if (err.code === 1) {
        stopGPS();
        notify('Sharing stopped. Allow location in your browser and try again while parked.');
        return;
      }
      gpsMessage('Waiting for a GPS signal. No new point sent.');
    }
    async function send(fix) {
      if (s !== broadcaster || document.hidden || s.sending || Date.now() - s.last < 2850) return;
      s.last = Date.now();
      s.sending = true;
      try {
        await api('gpsPoint', {
          ...params,
          lat: fix.coords.latitude,
          lon: fix.coords.longitude,
          accuracy: fix.coords.accuracy,
          at: Math.round(fix.timestamp + offset),
        });
        if (broadcaster === s) {
          gpsMessage('GPS shared at ' + time(now()) + ' · keep this screen open');
          if (viewer?.ride === s.ride) readLocation(viewer);
        }
      } catch (e) {
        if (broadcaster !== s) return;
        if ([401, 403, 404, 409].includes(e.status)) {
          stopGPS();
          notify(e.message);
        } else gpsMessage('GPS interrupted · waiting for a fresh reading.');
      } finally {
        s.sending = false;
      }
    }
    const opts = { enableHighAccuracy: true, maximumAge: 0, timeout: 14000 };
    s.watch = navigator.geolocation.watchPosition(send, fail, opts);
    s.timer = setInterval(() => {
      if (!document.hidden && Date.now() - s.last > 5000 && !s.sending)
        navigator.geolocation.getCurrentPosition(send, fail, opts);
    }, 6000);
    if (navigator.wakeLock)
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (s === broadcaster) s.lock = l;
          else l.release();
        })
        .catch(() => {});
  } catch (e) {
    if (broadcaster === s) stopGPS();
    notify(e.message);
  } finally {
    button.disabled = false;
  }
}
function locationPanel(r) {
  stopView();
  const mine = r.driver === state.me,
    active = broadcaster?.ride === r.id;
  modal(
    'Live location',
    `<section class="stack" id="gpsPanel" data-ride="${r.id}">
  <div class="summary-route"><h3>${route(r)}</h3><p>${safe(person(r.driver))} · Driver</p></div>
  ${active ? btn('stopLocation', 'Stop sharing GPS', 'red full', r.id) : ''}
  <div id="livePoint"  aria-live="polite">Checking for a current position…</div><div id="mapBox"></div>
  ${mine ? `<div id="gpsStopPanel" class="stack">${active ? '' : `<p>Share your current position with the booked passengers on this trip? Start only while parked. This sends the latest point to RideMates about every three seconds and requests a screen wake lock.</p>${btn('sendLocation', 'Allow & share GPS', 'ink full', r.id)}`}</div><small id="gpsNote">Keep the page visible. Hiding it, ending the trip or pressing Stop ends sharing on this phone. No background tracking.</small>` : ''}
  <p class="sub">Only the latest point is shown. Readings older than 45 seconds are hidden. Public status links exclude GPS. The distance meter is an estimate and cannot change the agreed contribution.</p>
  ${btn('safety', 'Safety & help', 'alt full', r.id)}</section>`,
  );
  viewer = {
    ride: r.id,
    room: state.room,
    route: RideRules.routeModel(RideRules.waypoints(r)),
    to: hubPoint(RideRules.hub(r.to)),
    mine,
  };
  readLocation(viewer);
}
function clearMap(v) {
  if (viewer !== v) return;
  v.point = null;
  const box = $('mapBox');
  if (box) box.innerHTML = '';
}
async function readLocation(v) {
  if (!v || viewer !== v || v.busy || document.hidden || !dialog.open || !$('gpsPanel')) return;
  v.busy = true;
  clearTimeout(v.next);
  try {
    const data = await api('gpsRead', { ride: v.ride, room: v.room });
    if (viewer !== v || !$('livePoint') || !dialog.open || document.hidden) return;
    const p = data.point;
    const elapsed = p ? Math.max(0, Math.floor((data.now - p.at) / 1000)) : 0;
    clearTimeout(v.expiry);
    if (!p) {
      clearMap(v);
      $('livePoint').innerHTML =
        `<div class="review"><b>${data.last ? 'Signal lost' : 'Waiting for the driver'}</b><p>${data.last ? 'Last seen ' + stamp(data.last) + '. No current position.' : 'No position is being shared.'}</p></div>`;
    } else {
      v.point = p;
      const remaining = v.to ? RideRules.distance(p, v.to) : null;
      const pointURL = 'https://www.google.com/maps/search/?api=1&query=' + p.lat + '%2C' + p.lon;
      $('livePoint').innerHTML =
        `<div class="review"><b>${elapsed > 12 ? 'Delayed' : 'GPS active'} · ${elapsed}s ago</b>
    ${routeDrawing(v.route?.points, p)}
    <p>${p.lat.toFixed(4)}, ${p.lon.toFixed(4)} · ±${p.accuracy} m</p>
    <p>${(data.metres / 1000).toFixed(2)} km measured${remaining === null ? '' : ' · ' + (remaining / 1000).toFixed(1) + ' km straight to destination'}</p>
    <small>Last seen ${time(p.at)}. ${v.route ? 'The blue dot shows the latest fix on the route diagram.' : 'Open a street map to see the position.'}</small>
    <div class="actions">${!$('street') ? btn('streetMap', 'Street map', 'small alt') : ''}<a class="text" href="${safe(pointURL)}" target="_blank" rel="noreferrer noopener">Google Maps</a></div></div>`;
      if ($('street')) updateFrame();
      else
        $('mapBox').innerHTML =
          '<small>The optional street map requests tiles from OpenStreetMap, which sees your IP address and the area shown. Google Maps receives the point if you open it.</small>';
      v.expiry = setTimeout(
        () => {
          if (viewer === v && $('livePoint')) {
            clearMap(v);
            $('livePoint').textContent = 'GPS unavailable · last seen ' + time(p.at) + '.';
          }
        },
        Math.max(10, 45000 - (data.now - p.at)),
      );
    }
  } catch (e) {
    if (viewer === v && $('livePoint')) {
      clearMap(v);
      $('livePoint').textContent = 'Location unavailable · ' + e.message;
      if ([401, 403, 404, 409].includes(e.status)) stopView();
    }
  } finally {
    v.busy = false;
    if (viewer === v && dialog.open && $('gpsPanel')) v.next = setTimeout(() => readLocation(v), 3000);
  }
}
function updateFrame() {
  const p = viewer?.point;
  if (p) $('street')?.contentWindow?.postMessage({ lat: p.lat, lon: p.lon }, '*');
}
function displayMap(container, label, send) {
  const frame = document.createElement('iframe');
  frame.id = 'street';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  frame.title = label;
  frame.src = '/street-map';
  frame.addEventListener(
    'load',
    (e) => {
      // The isolated renderer cannot use the network or read the page. Only
      // visible tile coordinates can be requested over this temporary channel.
      if (!frame.isConnected) return;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = async ({ data }) => {
        if (!frame.isConnected || !data) return;
        const { z, x, y, id } = data;
        if (
          ![z, x, y, id].every(Number.isSafeInteger) ||
          z < 2 ||
          z > 18 ||
          x < 0 ||
          y < 0 ||
          x >= 2 ** z ||
          y >= 2 ** z
        )
          return;
        let blob;
        try {
          const res = await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`, {
            referrerPolicy: 'origin',
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.timeout(9000),
          });
          if (res.ok && res.headers.get('content-type')?.split(';')[0] === 'image/png') {
            const bytes = await res.blob();
            if (bytes.size > 0 && bytes.size < 2000000) blob = bytes;
          }
        } catch {}
        if (frame.isConnected) port1.postMessage({ id, blob });
      };
      frame.contentWindow.postMessage({ init: true }, '*', [port2]);
      send(e);
      const detach = new MutationObserver(() => {
        if (!frame.isConnected) {
          port1.close();
          detach.disconnect();
        }
      });
      detach.observe(dialog, { childList: true, subtree: true });
    },
    { once: true },
  );
  const credit = document.createElement('small');
  credit.innerHTML =
    '<a rel="noreferrer noopener" target="_blank" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · Drag to pan, use + and − to zoom.';
  container.replaceChildren(frame, credit);
}
function streetMap() {
  if (!viewer?.point || !$('mapBox')) return;
  displayMap($('mapBox'), 'Live street map', updateFrame);
}
dialog.addEventListener('close', () => {
  if (!dialog.open) {
    stopView();
    $('street')?.remove();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopGPS();
    if (viewer) {
      clearMap(viewer);
      if ($('livePoint')) $('livePoint').textContent = 'GPS paused while hidden.';
    }
  } else if (viewer) {
    if (viewer.mine && state?.rides) {
      const r = state.rides.find((t) => t.id === viewer.ride);
      if (r && dialog.open && $('gpsPanel')) locationPanel(r);
    } else readLocation(viewer);
  }
});
window.addEventListener('pagehide', () => {
  stopGPS(true);
  stopView();
});

function paymentLabel(p) {
  return (
    {
      pending: 'Awaiting driver confirmation',
      received: 'Driver confirmed',
      disputed: 'Not received · check before retrying',
      checkout: 'Sandbox checkout pending',
      simulated: 'Simulated · no money moved',
    }[p?.status] || 'No payment recorded'
  );
}
function paymentSummary(r) {
  if (!r.payment) return '';
  const pay = r.payment;
  return `<div class="review"><b>${pay.seat ? paymentLabel(pay.seat) : 'Seat contributions'}</b>
 ${(pay.seats ?? [pay.seat]).map((p) => `<p>${p.member ? safe(person(p.member)) + ' · ' + paymentLabel(p) : ''}${p.id ? ' · ' + p.method + ' · ' + rupees(p.amount) + (p.tip ? ' including ' + rupees(p.tip) + ' tip' : '') + ' · ' + p.id.slice(0, 10) : ''}</p>`).join('')}
 ${r.meter ? `<p>GPS sample · ${(r.meter.metres / 1000).toFixed(2)} km in ${r.meter.minutes} min. ${r.meter.option} estimate ${rupees(r.meter.share)} per person. Gaps may lower distance. Original share unchanged.</p>` : ''}
 <div class="no-print">${btn('payment', pay.seats ? 'Review payments' : 'Settle my share', 'small', r.id)}</div></div>`;
}
function paymentPanel(r) {
  if (!r?.payment) return;
  const { handle, seats, seat } = r.payment;
  const test = practice || r.sample;
  const review = `<div class="summary-route"><h3>${route(r)}</h3><b>₹${r.fare} per seat · ${safe(person(r.driver))} driving</b></div>`;
  if (seats) {
    modal(
      'Payments received',
      `<div class="stack" id="payments" data-ride="${r.id}">${review}
   ${
     test
       ? '<p>Practice payments only.</p>'
       : handle
         ? `<p>Locked UPI address · <b>${safe(handle)}</b></p>`
         : `<details class="review"><summary>Accept direct UPI transfers</summary><form id="payee">${hidden('ride', r.id)}
    <label>Your UPI ID<input name="handle" required autocomplete="off" placeholder="name@bank" maxlength="95"></label>
    ${checkField('consent', 'This is my own receiving address. Lock it for this ride and share it with booked passengers.')}
    <p class="sub">Check this carefully. You cannot edit the ID after saving. RideMates cannot check who owns this address.</p>
    <button class="btn">Enable UPI</button></form></details>`
   }
   ${seats
     .map(
       (p) => `<div class="review"><h3>${safe(person(p.member))}</h3><p>${paymentLabel(p)}</p>
    ${p.id ? `<b>${rupees(p.amount)} · ${p.method}</b> · ${time(p.at)}<p>${rupees(p.tip)} tip included</p>` : ''}
    ${
      p.status === 'pending'
        ? `<form id="verify-${p.member}">${hidden('member', p.member)}${hidden('ride', r.id)}${hidden('payment', p.id)}
     <p class="sub">Check your bank account or cash directly. Do not rely on a screenshot.</p>
     ${checkField('confirm', 'I checked this amount myself.')}
     <div class="actions"><button class="btn small" value="payReceive">Confirm receipt</button><button class="btn small alt" value="payDispute">Not received</button></div></form>`
        : ''
    }
     ${r.riderStars?.[p.member] ? `<p>Passenger rating · ${r.riderStars[p.member]} / 5</p>` : `<form id="rider-${p.member}">${hidden('ride', r.id)}${hidden('member', p.member)}<label>Rate this passenger<select name="stars" required><option value="">Select</option>${selection([5, 4, 3, 2, 1])}</select></label><button class="btn small alt">Save passenger rating</button></form>`}</div>`,
     )
     .join('')}
   ${btn('tripInfo', 'Back to receipt', 'text', r.id)}</div>`,
    );
    return;
  }
  modal(
    test ? 'Practice checkout' : 'Settle my share',
    `<div class="stack" id="payments" data-ride="${r.id}">${review}
 ${seat?.id ? `<div class="review"><b>${paymentLabel(seat)}</b><p>${rupees(seat.amount)} · ${seat.method} · ${stamp(seat.at)}</p><small>Ref ${seat.id.slice(0, 12)}</small></div>` : ''}
 ${test ? '<p class="assurance">Test only · No bank or card details. No money moves.</p>' : '<p class="sub">Pay the driver directly. RideMates does not process transfers or verify bank credits. Check the recipient in your bank app before paying. Never share your PIN.</p>'}
 ${seat?.status === 'checkout' && seat.until > now() ? `<a class="btn" target="_blank" rel="noreferrer" href="${safe(seat.url)}">Open test checkout</a><p class="sub">Use test data only. After completing, refresh the group and reopen this receipt.</p>` : ''}
 ${
   !seat?.id || seat.status === 'disputed' || (seat.status === 'checkout' && seat.until <= now())
     ? `<form id="payClaim">${hidden('ride', r.id)}${hidden('payment', RideRules.id())}${hidden('handle', handle ?? '')}
 <div class="cols"><label>Method<select name="method">${selection(test ? ['Test wallet', 'Test card', ...(practice || document.documentElement.dataset.gateway !== 'sandbox' ? [] : ['Razorpay test'])] : handle ? ['UPI', 'Cash'] : ['Cash'])}</select></label>
 <label>Optional tip · ₹<input name="tip" type="number" min="0" max="1000" value="0" required></label></div>
 <div id="transfer"></div>
 ${!test && !handle ? '<p class="sub">The driver can enable UPI in their receipt. Reopen this panel after they add their address.</p>' : ''}
 ${checkField('confirm', test ? 'I understand this is a simulation.' : 'I have already paid the driver this exact total.')}
 <button class="btn">${test ? 'Simulate payment' : 'Send payment confirmation'}</button></form>`
     : ''
 }
 ${r.riderStars ? `<p>Driver rated you ${r.riderStars} / 5.</p>` : ''}
 ${btn('tripInfo', 'Back to receipt', 'text', r.id)}</div>`,
  );
  if ($('payClaim')?.elements) renderTransfer($('payClaim'));
}
function renderTransfer(form) {
  if (form?.id !== 'payClaim') return;
  const f = form.elements,
    r = state.rides.find((i) => i.id === f.ride.value);
  f.confirm.checked = false;
  const total = r.fare + Number(f.tip.value);
  if (!f.tip.validity.valid || !Number.isInteger(total) || total < 1) {
    $('transfer').innerHTML = '<p>This seat is free. A tip is optional.</p>';
    return;
  }
  let upi = '';
  if (f.method.value === 'UPI' && r.payment.handle) {
    const address = r.payment.handle;
    const query = new URLSearchParams({
      pa: address,
      pn: person(r.driver),
      am: total.toFixed(2),
      cu: 'INR',
      tn: 'RideMates ' + f.payment.value.slice(0, 12),
    });
    const url = 'upi://pay?' + query.toString().replaceAll('+', '%20');
    let qr = '';
    try {
      qr = invitationQR(url).replace('Private group invitation QR code', 'UPI payment QR code');
    } catch {}
    upi = `<div class="upi"><strong>${safe(address)}</strong>${qr}
   <a class="btn full" href="${safe(url)}" rel="noreferrer">Open UPI app · ₹${total}</a>
   <p>Use one method only. Verify the payee and ₹${total} amount. A scan or redirect does not confirm receipt.</p></div>`;
  }
  $('transfer').innerHTML =
    `<div class="review"><div class="between"><span>Total with tip</span><b>₹${total}</b></div>${upi}</div>`;
}
function myEntries() {
  return state.rides
    .flatMap((r) =>
      r.payment
        ? (r.payment.seats || [r.payment.seat])
            .filter((p) => p.id)
            .map((p) => ({
              ride: r.id,
              when: new Date(p.reviewed || p.at).toISOString(),
              role: r.booked ? 'Passenger' : 'Driver',
              method: p.method,
              amount: p.amount,
              tip: p.tip,
              state: p.status,
              id: p.id,
            }))
        : [],
    )
    .sort((a, b) => b.when.localeCompare(a.when));
}
function localDownload(name, data, mime) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(new Blob([data], { type: mime }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function costs() {
  const items = myEntries(),
    received = items.filter((p) => p.role === 'Driver' && p.state === 'received');
  const sum = (xs, k = 'amount') => rupees(xs.reduce((a, p) => a + p[k], 0));
  const today = new Date(now()).toDateString(),
    week = now() - 7 * 86400000;
  modal(
    'My payments',
    `<div class="stack">
 <div class="summary-route"><b>Confirmed by you as driver</b><h2>${sum(received)}</h2>
 <p>Today ${sum(received.filter((x) => new Date(x.when).toDateString() === today))} · Last 7 days ${sum(received.filter((x) => Date.parse(x.when) >= week))} · Tips ${sum(received, 'tip')}</p></div>
 <p>Paid as passenger · ${sum(items.filter((p) => p.role === 'Passenger' && p.state === 'received'))}</p>
 <small>Only this group. Totals exclude pending and simulated records. These are member confirmations, not bank statements.</small>
 ${items.map((p) => `<div class="review"><div class="between"><b>${p.method} · ${rupees(p.amount)}</b>${btn('payment', 'View', 'text', p.ride)}</div><small>${p.role} · ${stamp(Date.parse(p.when))} · ${paymentLabel({ status: p.state })}</small></div>`).join('') || '<p>No entries yet. Open a completed trip in History to record your share.</p>'}
 ${items.length ? btn('payCSV', 'Save payment CSV', 'alt') : ''}
 ${btn('accountCopy', 'Download my group activity', 'text')}</div>`,
  );
}
function exportMine(csv) {
  const entries = myEntries();
  if (csv) {
    const header = ['ride', 'when', 'role', 'method', 'amount', 'tip', 'state', 'id'];
    localDownload(
      'RideMates-paise.csv',
      [
        header.map((x) => (x === 'amount' || x === 'tip' ? x + '_paise' : x)).join(','),
        ...entries.map((p) => header.map((k) => p[k]).join(',')),
      ].join('\r\n'),
      'text/csv',
    );
  } else {
    const mine = {
      nickname: person(state.me),
      paymentsInPaise: entries,
      trips: state.rides.filter(involved).map((r) => ({
        role: r.booked ? 'passenger' : 'driver',
        from: r.from,
        to: r.to,
        stops: r.stops,
        departure: r.departure,
        status: r.status,
        contribution: r.fare,
        rating: r.stars,
      })),
      requests: state.requests
        .filter((x) => x.rider === state.me)
        .map(({ from, to, departure, status }) => ({ from, to, departure, status })),
    };
    localDownload('RideMates-activity.json', JSON.stringify(mine, null, 2), 'application/json');
  }
}
function travelSubmit(action, f, submitter) {
  if (action === 'payClaim') {
    const r = state.rides.find((x) => x.id === f.ride);
    if (f.method === 'Razorpay test') {
      if (f.confirm !== 'on') return;
      return change('sandboxLink', { ride: f.ride, tip: Number(f.tip) }, submitter);
    }
    f.tip = Number(f.tip);
    f.amount = (r.fare + f.tip) * 100;
  }
  if (action.startsWith('rider-')) {
    action = 'riderRate';
    f.stars = Number(f.stars);
  }
  if (action.startsWith('verify-')) action = submitter?.value;
  f.consent = f.consent === 'on';
  f.confirm = f.confirm === 'on';
  return change(action, f, submitter);
}
function travelClick(act, key, el) {
  const r = state?.rides.find((x) => x.id === key);
  if (act === 'viewRouteMap' && draft?.quote?.route) {
    const points = draft.quote.route.map((i) => [RideRules.hubs[i][2], RideRules.hubs[i][1]]);
    displayMap($('routeMap'), 'Landmark overview', (e) =>
      e.target.contentWindow?.postMessage({ points }, '*'),
    );
    $('routeMap').append('Lines connect landmarks. Use directions for roads.');
    return;
  }
  if (act === 'estimateShare') return autoShare(el.closest('form'), el);
  if (act === 'openLocation' && r) return locationPanel(r);
  if (act === 'sendLocation' && r) return beginGPS(r, el);
  if (act === 'stopLocation') {
    stopGPS();
    if (dialog.open && r) locationPanel(r);
    return;
  }
  if (act === 'streetMap') return streetMap();
  if (act === 'payment' && r) return paymentPanel(r);
  if (act === 'costs') return costs();
  if (act === 'payCSV' || act === 'accountCopy') return exportMine(act === 'payCSV');
  if (act === 'tripHelp') return travelHelp();
  if (act === 'discover') return cityGuide();
  if (act === 'viewPlaces') return placesPanel();
  if (act === 'forgetPlace') {
    savePlaces(places().filter((_, i) => String(i) !== key));
    return placesPanel();
  }
  if (act === 'rememberPlace') return planModal({ to: places()[Number(key)], service: 'City' });
}

function places() {
  try {
    const a = JSON.parse(localStorage.getItem('ride-places'));
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.length <= 48).slice(0, 12) : [];
  } catch {
    return [];
  }
}
function savePlaces(rows) {
  try {
    localStorage.setItem('ride-places', JSON.stringify(rows));
    return true;
  } catch {
    notify('Allow local storage or use the stop list.');
    return false;
  }
}
function placesPanel() {
  modal(
    'Saved places',
    `<div class="stack"><p>Save public meeting points in this browser. Anyone using this device can see this list, including after sign-out.</p>
 <form id="savePlace"><label>Public landmark<input name="stop" list="areaList" required maxlength="48" autocomplete="off" placeholder="Jaipur Junction"></label>${placesList('areaList')}<button class="btn">Save on this device</button></form>
 ${places()
   .map(
     (place, i) =>
       `<div class="between">${btn('rememberPlace', safe(place), 'text', i)}${btn('forgetPlace', 'Remove', 'alt small', i)}</div>`,
   )
   .join('')}</div>`,
  );
}
function cityGuide() {
  modal(
    'Explore Jaipur',
    `<div class="stack"><img class="city-view" src="/jaipur.webp" alt="Jaipur at sunset"><p>Pick a destination, then choose another listed stop to see the estimated route and cost.</p>
 ${[2, 3, 4, 5, 6, 12, 11, 1, 9].map((i) => `<div class="between"><b>${safe(landmarks[i])}</b>${btn('toHub', 'Ride here', 'alt small', i)}</div>`).join('')}</div>`,
  );
}
function travelHelp() {
  const items = [
    [
      'How do I get an automatic estimate?',
      'Choose two different suggested stops. The built-in network uses estimated distances and times between landmarks. Choose your class and party size in a request and select Calculate share. For other places, check directions and enter the distance and time.',
    ],
    [
      'What do the fares include?',
      'Estimates use example base, distance, time and minimum charges. Intercity assumes a single day. Your agreed contribution stays fixed. No surge, tolls, tax, cancellation charge or other extras are collected.',
    ],
    [
      'What if nobody accepts?',
      'Your request remains available until departure. Check Requests, or withdraw and post a new time. You can request one seat or offer multiple seats.',
    ],
    [
      'How do I get verified?',
      'Use Driver checks in a group. Complete safety training and present originals to the designated reviewer. Check licence, registration, insurance and vehicle compliance. Approval only applies to this vehicle and group.',
    ],
    [
      'How does GPS work?',
      'Once a ride starts the driver can share GPS with booked passengers. Keep this page open while sharing. Stop when you wish. GPS is excluded from status links. Never operate your phone while driving.',
    ],
    [
      'How do I pay?',
      'Under History open Payments. Pay cash directly or scan the UPI QR after checking the address and amount. Record a transfer only once. Confirm the deposit independently as the driver. A pending status is not a reason to pay again.',
    ],
    [
      'Who helps with a payment problem?',
      'Contact the other participant independently. For UPI issues use your own bank or payment app support. RideMates cannot reverse a transfer. Use Safety & help for a private group incident report.',
    ],
    [
      'How do I install the app?',
      'In your mobile browser choose Add to Home Screen from the menu or the Share sheet. A network connection is needed for shared trips.',
    ],
    [
      'सवारी कैसे बुक करें?',
      'निजी समूह में शामिल हों। Request seat में समय और जगह चुनें। ड्राइवर के स्वीकार करने पर My rides में बुकिंग दिखेगी। गाड़ी और ड्राइवर की जाँच के बाद ही बोर्डिंग कोड दें।',
    ],
    [
      'भुगतान और सुरक्षा',
      'यात्रा पूरी होने के बाद ही पैसे दें। बैंक ऐप में नाम और रकम जाँचें। अपना पिन किसी को न बताएँ। GPS केवल यात्रा में शामिल लोग देख सकते हैं। खतरे में भारत में 112 पर कॉल करें।',
    ],
  ];
  modal(
    'Travel help',
    `<div class="stack"><label>Search help<input id="faqSearch" placeholder="GPS, UPI, driver, यात्रा…" type="search"></label><div id="answers" class="stack">${items.map(([q, a], i) => `<details class="review" lang="${i >= 8 ? 'hi' : 'en'}"><summary>${q}</summary><p>${a}</p></details>`).join('')}</div><p id="noneFound" hidden>No matching article. Try another word.</p>${btn('safety', 'Safety & help', 'alt')}</div>`,
  );
}

function showHint(form) {
  if (form?.id !== 'plan') return;
  const hint = $('autoHint'),
    route = RideRules.routeModel(formRoute(form));
  hint.hidden = !route;
  if (!route) return;
  const quote = RideRules.estimate({ ...route, service: form.elements.service.value, split: 2 }, now());
  hint.textContent = `${route.metres / 1000} km · ${route.minutes} min · ${rupees(quote.options[0].share)} each for 2 · sample`;
}
