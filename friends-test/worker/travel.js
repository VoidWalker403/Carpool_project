// Offline pilot network. Approximate stop centres (lat, lon), not door addresses.
// Edge weights are editable example road km/minutes, not live traffic or navigation.
import { insist, estimate, key, id, MIN } from './rides.js';
export const hubs = [
  ['Jaipur Junction', 26.9196, 75.7878],
  ['Jaipur International Airport', 26.8242, 75.8122],
  ['Hawa Mahal', 26.9239, 75.8267],
  ['Amber Fort', 26.9855, 75.8513],
  ['City Palace, Jaipur', 26.9258, 75.8237],
  ['Jantar Mantar, Jaipur', 26.9248, 75.8246],
  ['Nahargarh Fort', 26.9373, 75.8155],
  ['Sindhi Camp', 26.9228, 75.7985],
  ['World Trade Park, Jaipur', 26.8545, 75.805],
  ['BITS Pilani Main Gate', 28.359, 75.5905],
  ['Pilani Bus Stand', 28.369, 75.599],
  ['Albert Hall Museum', 26.9117, 75.8195],
  ['Jal Mahal', 26.9535, 75.8461],
  ['Jaipur Bus Stand', 26.9233, 75.7994],
  ['Birla Mandir, Jaipur', 26.892, 75.8184],
  ['Jawahar Circle', 26.8376, 75.8006],
  ['MI Road', 26.9157, 75.8063],
  ['Malviya Nagar, Jaipur', 26.8541, 75.8164],
  ['Vaishali Nagar, Jaipur', 26.914, 75.744],
  ['Sikar Bus Stand', 27.611, 75.139],
  ['Jhunjhunu Bus Stand', 28.131, 75.395],
  ['Chirawa', 28.24, 75.64],
  ['Delhi Airport', 28.5562, 77.1],
  ['Gurugram', 28.4595, 77.0266],
  ['Neemrana', 27.988, 76.387],
  ['BITS Pilani Clock Tower', 28.3637, 75.5869],
  ['Saraswati Temple, Pilani', 28.3623, 75.589],
  ['Ajmer Junction', 26.457, 74.637],
  ['Pushkar', 26.49, 74.55],
  ['Tonk Road, Jaipur', 26.871, 75.798],
  ['Mansarovar Metro', 26.8817, 75.7531],
  ['Civil Lines, Jaipur', 26.91, 75.78],
  ['Raja Park', 26.8938, 75.828],
];
const roads = [
  [0, 7, 1.8, 8],
  [7, 16, 1.5, 6],
  [16, 11, 2, 8],
  [16, 2, 3.1, 13],
  [11, 2, 2.4, 11],
  [7, 13, 0.3, 3],
  [2, 4, 0.8, 5],
  [4, 5, 0.4, 3],
  [5, 2, 0.5, 4],
  [2, 12, 4.7, 14],
  [12, 3, 4.8, 13],
  [6, 12, 10.5, 29],
  [11, 14, 2.8, 10],
  [14, 8, 5, 14],
  [14, 32, 1.8, 6],
  [32, 17, 5.5, 17],
  [17, 8, 1.6, 6],
  [8, 15, 2.6, 8],
  [15, 1, 2.9, 8],
  [0, 31, 2.5, 9],
  [31, 18, 5.4, 17],
  [31, 30, 6.5, 19],
  [30, 15, 8.5, 23],
  [0, 29, 7.4, 23],
  [29, 8, 2.4, 8],
  [29, 15, 4.2, 11],
  [11, 29, 5.5, 16],
  [7, 19, 114, 150],
  [19, 20, 71, 94],
  [20, 21, 31, 45],
  [21, 10, 17, 26],
  [10, 9, 2.3, 8],
  [9, 25, 1.1, 5],
  [9, 26, 0.7, 4],
  [25, 26, 0.5, 3],
  [21, 24, 105, 145],
  [3, 24, 142, 158],
  [24, 23, 87, 103],
  [23, 22, 19, 38],
  [18, 27, 129, 148],
  [27, 28, 15, 39],
];
const norm = (s) =>
  String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/,? jaipur$/, '');
const aliases = {
  'jaipur airport': 1,
  'jaipur railway station': 0,
  'airport jaipur': 1,
  pilani: 10,
  'bits pilani': 9,
  'amber palace': 3,
  'amer fort': 3,
  jaipur: 0,
  'delhi airport': 22,
  sikar: 19,
  jhunjhunu: 20,
  'jaipur bus station': 13,
  gurgaon: 23,
  ajmer: 27,
};
export function hub(s) {
  const n = norm(s);
  return hubs.findIndex(([label], i) => norm(label) === n || aliases[n] === i);
}
function segment(a, b) {
  const mins = hubs.map(() => Infinity),
    km = [],
    paths = [],
    seen = new Set();
  mins[a] = 0;
  km[a] = 0;
  paths[a] = [a];
  while (seen.size < hubs.length) {
    let v = -1;
    for (let i = 0; i < hubs.length; i++) if (!seen.has(i) && (v < 0 || mins[i] < mins[v])) v = i;
    if (!isFinite(mins[v])) break;
    if (v === b) return { metres: Math.round(km[v] * 1000), minutes: mins[v], points: paths[v] };
    seen.add(v);
    for (const [src, to, d, t] of roads) {
      const j = src === v ? to : to === v ? src : -1;
      if (j >= 0 && mins[v] + t < mins[j]) {
        mins[j] = mins[v] + t;
        km[j] = km[v] + d;
        paths[j] = [...paths[v], j];
      }
    }
  }
}
export function routeModel(points) {
  if (
    !Array.isArray(points) ||
    points.length < 2 ||
    points.length > 4 ||
    points.some((x) => !Number.isInteger(x) || !hubs[x]) ||
    new Set(points).size !== points.length
  )
    return null;
  const result = { metres: 0, minutes: 0, points: [points[0]] };
  for (let i = 1; i < points.length; i++) {
    const edge = segment(points[i - 1], points[i]);
    if (!edge) return null;
    result.metres += edge.metres;
    result.minutes += edge.minutes;
    result.points.push(...edge.points.slice(1));
  }
  return result;
}
export function waypoints(q) {
  return [q.from, ...(q.stops ?? [q.via1, q.via2]).filter(Boolean), q.to].map(hub);
}
export function automatic(input, now) {
  const route = routeModel(input.points);
  insist(route, 'Select different stops from the list or use manual distance.');
  return { ...estimate({ ...route, split: input.split, service: input.service }, now), route: route.points };
}
export function pricedRoute(input, journey, now) {
  if (input.pricing !== 'auto') return {};
  const { split, option, issued } = input;
  insist(
    Number.isSafeInteger(issued) && issued <= now && now - issued < 5 * MIN,
    'Estimate expired. Calculate the share again.',
    409,
  );
  const price = automatic({ points: waypoints(journey), split, service: journey.service }, now);
  const selected = price.options.find((x) => x.name === option);
  insist(
    selected && input.fare === Math.round(selected.share / 100),
    'The trip or amount changed. Calculate again.',
    409,
  );
  return {
    pricing: 'auto',
    option,
    split,
    issued,
    metres: price.metres,
    minutes: price.minutes,
    total: selected.total,
  };
}
export function distance(a, b) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((a.lon - b.lon) * rad) / 2) ** 2;
  return Math.round(12742000 * Math.asin(Math.min(1, Math.sqrt(h))));
}
// Only one recent point. Never include coordinates in a group snapshot or public share.
export function liveView(r, me, now) {
  insist(
    r && (r.driver === me.id || r.passengers.includes(me.id)),
    'Only participants can view this trip.',
    403,
  );
  insist(r.status === 'running', 'Location sharing is only available during a trip.', 409);
  const b = r.beacon;
  const point = b?.point && now - b.point.at < 45000 ? b.point : null;
  return { point, last: b?.point?.at, now, metres: r.meter?.metres || 0 };
}
export function position(r, me, q, now) {
  insist(r.driver === me.id, 'Only the driver can share their position.', 403);
  insist(r.status === 'running' && r.passengers.length, 'Start a trip with a passenger first.', 409);
  if (q.action === 'gpsStop') {
    if (!q.session || q.session === r.beacon?.session) delete r.beacon;
    return;
  }
  insist(key(q.session), 'Invalid location session.');
  if (q.action === 'gpsStart') {
    insist(q.consent === true, 'Confirm location sharing.');
    if (r.beacon?.session === q.session) return;
    r.beacon = { session: q.session, since: now };
    return;
  }
  const b = r.beacon;
  insist(
    b && b.session === q.session && now - (b.point?.saved ?? b.since) <= 120000,
    'Sharing stopped or moved to another device.',
    409,
  );
  const { lat, lon, accuracy, at } = q;
  insist(
    [lat, lon, accuracy, at].every(Number.isFinite) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lon) <= 180 &&
      accuracy > 0 &&
      accuracy <= 500 &&
      Number.isSafeInteger(at) &&
      at >= now - 25000 &&
      at <= now + 5000,
    'Wait for a recent, accurate GPS reading.',
    422,
  );
  const prev = b.point;
  insist(!prev || at > prev.at, 'Waiting for a newer reading.', 422);
  insist(!prev || now - prev.saved >= 2350, 'Please wait for the next GPS update.', 429);
  const current = {
    lat: +lat.toFixed(4),
    lon: +lon.toFixed(4),
    accuracy: Math.ceil(accuracy),
    at: Math.min(now, at),
    saved: now,
  };
  const m = (r.meter ??= { metres: 0, samples: 0 });
  if (prev && current.at - prev.at < 45000 && prev.accuracy <= 50 && accuracy <= 50) {
    const length = distance(prev, current);
    if (length > Math.max(12, prev.accuracy, accuracy) && length <= (current.at - prev.at) * 0.055 + 20)
      m.metres += length;
  }
  m.samples++;
  b.point = current;
}
export function meterSummary(r) {
  const metres = r.meter?.metres;
  if (!r.completed || !r.started || !metres || metres < 100 || metres > 2000000) return;
  const minutes = Math.max(1, Math.ceil((r.completed - r.started) / MIN));
  if (minutes > 2880) return;
  const split = Math.min(6, Math.max(1, r.split || r.passengers.length));
  const quote = estimate({ metres, minutes, split, service: r.service || 'City' }, r.completed);
  const option = quote.options.find((o) => o.name === r.option) || quote.options[0];
  return { metres, minutes, total: option.total, split, share: option.share, option: option.name };
}
// Settlement is a private agreement between two people. Neither a QR scan nor
// a redirect is a bank receipt. A matched payment creates one balanced pair.
export function paymentView(r, me) {
  if (r.status !== 'completed') return;
  if (me.id === r.driver)
    return {
      handle: r.handle,
      seats: r.passengers.map((member) => {
        const { url, ...record } = r.payments?.[member] ?? {};
        return { member, ...record };
      }),
    };
  if (r.passengers.includes(me.id)) return { handle: r.handle, seat: r.payments?.[me.id] ?? {} };
}
export function settle(r, me, q, now, demo) {
  insist(r.status === 'completed' && r.passengers.length, 'Finish the trip first.', 409);
  const driver = r.driver === me.id,
    booked = r.passengers.includes(me.id);
  insist(driver || booked, 'Only participants can access payments.', 403);
  if (q.action === 'payee') {
    insist(driver && !demo && !r.sample, 'Only the trip driver can set a UPI address.', 403);
    insist(
      typeof q.handle === 'string' && /^[a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9]{1,29}$/i.test(q.handle),
      'Enter a valid UPI ID.',
    );
    insist(!r.handle || r.handle === q.handle, 'The UPI address is already locked for this ride.', 409);
    insist(q.consent === true, 'Confirm sharing the address with your passengers.');
    r.handle = q.handle;
    return;
  }
  const records = (r.payments ??= {});
  if (q.action === 'payClaim') {
    insist(booked, 'Only the passenger can mark their share.', 403);
    const last = records[me.id];
    if (last?.id === q.payment) return;
    insist(!r.rejected?.includes(q.payment), 'Use the latest form for a new claim.', 409);
    insist(!last || last.status === 'disputed', 'This contribution has already been submitted.', 409);
    insist(
      key(q.payment) && !Object.values(records).some((p) => p.id === q.payment),
      'Invalid payment reference.',
    );
    const test = demo || r.sample;
    insist(
      test ? ['Test wallet', 'Test card'].includes(q.method) : ['Cash', 'UPI'].includes(q.method),
      'Choose a supported payment method.',
    );
    insist(
      q.method !== 'UPI' || (r.handle && r.handle === q.handle),
      'Review the driver’s payment address first.',
      409,
    );
    insist(Number.isInteger(q.tip) && q.tip >= 0 && q.tip <= 1000, 'Enter a tip from ₹0 to ₹1,000.');
    const amount = (r.fare + q.tip) * 100;
    insist(amount > 0 && amount === q.amount, 'Check the agreed amount and tip.', 409);
    insist(q.confirm === true, 'Confirm the payment details.');
    const p = (records[me.id] = {
      id: q.payment,
      amount,
      tip: q.tip * 100,
      method: q.method,
      at: now,
      status: 'pending',
    });
    if (test) postPair(p, r, me.id, now, true);
    return;
  }
  insist(driver && r.passengers.includes(q.member), 'Only the driver can check this payment.', 403);
  const p = records[q.member];
  insist(p && p.id === q.payment, 'Refresh the payment record.', 409);
  if (p.status === 'received' && q.action === 'payReceive') return;
  insist(p.status === 'pending' && q.confirm === true, 'Review the pending payment first.', 409);
  if (q.action === 'payDispute') {
    (r.rejected ??= []).push(p.id);
    r.rejected = r.rejected.slice(-50);
    p.status = 'disputed';
    p.reviewed = now;
    return;
  }
  postPair(p, r, q.member, now, false);
}
export function postPair(p, r, member, now, test) {
  p.status = test ? 'simulated' : 'received';
  p.reviewed = now;
  p.entries = [
    { account: member, paise: -p.amount },
    { account: r.driver, paise: p.amount },
  ];
}
