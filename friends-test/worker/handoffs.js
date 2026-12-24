import { id, key, insist, ticket, eligible } from './rides.js';
const pending = (p) => !['Delivered', 'Returned', 'Cancelled'].includes(p.phase);
const collecting = (p) => p.phase === 'Ready for pickup';
const active = (p) => ['In transit', 'Returning'].includes(p.phase);
const owner = (p) => (p.phase === 'In transit' ? p.recipient : p.sender);
export function packageViews(g, member) {
  return (g.parcels || [])
    .filter((p) => [p.sender, p.driver, p.recipient].includes(member))
    .map((p) => {
      const { pin, ...details } = p;
      return {
        ...details,
        token: pin?.token,
        locked: pin?.tries >= 5,
        code: owner(p) === member && pin?.tries < 5 ? pin.code : undefined,
      };
    });
}
export function onBoard(g, member) {
  return (g.parcels || []).some(
    (p) => active(p) && (!member || [p.driver, p.sender, p.recipient].includes(member)),
  );
}
export function clearPending(g, ride, member) {
  for (const p of g.parcels || []) {
    if (
      (ride ? p.ride === ride : [p.sender, p.driver, p.recipient].includes(member)) &&
      pending(p) &&
      !active(p)
    ) {
      p.phase = 'Cancelled';
      delete p.pin;
    }
  }
}
export function packageAction(g, me, row, q, now) {
  const list = (g.parcels ??= []);
  if (q.action === 'parcelSend') {
    const ride = g.rides.find((r) => r.id === q.ride);
    insist(
      ride &&
        !ride.sample &&
        ride.status === 'open' &&
        ride.departure > now &&
        eligible(g, ride, now, row) &&
        ride.driver !== me.id,
      'Choose an upcoming offer from a checked driver.',
      409,
    );
    insist(
      q.recipient !== ride.driver && q.recipient !== me.id && g.people.some((x) => x.id === q.recipient),
      'Choose another person to receive this item.',
    );
    insist(
      q.safe === true && ['Books', 'Clothing', 'Stationery'].includes(q.category),
      'Only approved practice items are allowed.',
    );
    insist(Number.isInteger(q.grams) && q.grams >= 1 && q.grams <= 100000, 'Check parcel weight.');
    insist(Number.isInteger(q.value) && q.value >= 0 && q.value <= 10000, 'Check the declared value.');
    insist(key(q.parcel) && list.length < 50, 'Parcel limit reached.', 409);
    const found = list.find((p) => p.id === q.parcel);
    if (found) {
      insist(found.sender === me.id, 'Parcel unavailable.', 403);
      return;
    }
    insist(!list.some((p) => p.ride === ride.id && pending(p)), 'This trip already has a parcel.', 409);
    list.push({
      id: q.parcel,
      ride: ride.id,
      driver: ride.driver,
      sender: me.id,
      recipient: q.recipient,
      category: q.category,
      grams: q.grams,
      value: q.value,
      phase: 'Requested',
      created: now,
    });
    return;
  }
  const p = list.find((t) => t.id === q.parcel);
  insist(p && [p.recipient, p.sender, p.driver].includes(me.id), 'Parcel unavailable.', 403);
  const r = g.rides.find((t) => t.id === p.ride);
  insist(r && pending(p), 'This delivery has closed.', 409);
  if (q.action === 'parcelCancel') {
    insist(!active(p), 'Use the return process for an item in transit.', 409);
    p.phase = 'Cancelled';
    delete p.pin;
    return;
  }
  if (q.action === 'parcelReturn') {
    insist(p.phase === 'In transit', 'This item cannot be returned.', 409);
    p.phase = 'Returning';
    p.pin = ticket({});
    return;
  }
  if (q.action === 'parcelReset') {
    insist(
      owner(p) === me.id && p.pin && q.token === p.pin.token,
      'Only the code holder can replace it.',
      403,
    );
    p.pin = ticket({});
    return;
  }
  if (q.action === 'parcelAccept') {
    insist(
      p.driver === me.id && p.phase === 'Requested' && q.confirm === true,
      'Only the assigned driver can accept after checking capacity.',
      403,
    );
    insist(r.status === 'open' && r.departure > now && eligible(g, r, now, row), 'Trip no longer open.', 409);
    p.phase = 'Ready for pickup';
    p.pin = ticket({});
    return;
  }
  insist(
    p.driver === me.id && p.pin && p.pin.token === q.token,
    'Verify the current handoff code as the driver.',
    403,
  );
  if (collecting(p))
    insist(
      !row.halted &&
        !g.paused &&
        r.status === 'open' &&
        eligible(g, r, now, row) &&
        r.passengers.length &&
        Math.abs(now - r.departure) <= 1800000,
      'Collect within the boarding window on a checked trip with a booking.',
      409,
    );
  if (p.phase === 'In transit')
    insist(['running', 'completed'].includes(r.status), 'Start the trip before delivery.', 409);
  insist(p.pin.tries < 5, 'Ask the code holder to replace the locked code.', 409);
  insist(typeof q.code === 'string' && /^\d{6}$/.test(q.code), 'Enter the six-digit code.');
  if (q.code !== p.pin.code) {
    p.pin.tries++;
    return { wrongParcel: true };
  }
  if (collecting(p)) {
    p.phase = 'In transit';
    p.collected = now;
    p.pin = ticket({ boarding: { old: p.pin } });
  } else {
    p.phase = p.phase === 'In transit' ? 'Delivered' : 'Returned';
    p.finished = now;
    delete p.pin;
  }
}
export function safetySignals(g, me, q, now) {
  if (q.action === 'contacts') {
    insist(
      Array.isArray(q.members) &&
        q.members.length <= 5 &&
        new Set(q.members).size === q.members.length &&
        q.members.every((x) => x !== me.id && g.people.some((p) => p.id === x)),
      'Choose up to five people from this group.',
    );
    me.contacts = q.members;
    return;
  }
  const alerts = (g.alerts ??= []);
  const existing = alerts.find((a) => a.by === me.id);
  if (q.action === 'safeAgain') {
    insist(existing && existing.id === q.alert, 'Refresh your safety alert.', 409);
    g.alerts = alerts.filter((a) => a !== existing);
    return;
  }
  const r = g.rides.find((t) => t.id === q.ride);
  insist(
    r && ['open', 'running'].includes(r.status) && (r.driver === me.id || r.passengers.includes(me.id)),
    'Only active trip participants can ask for help.',
    403,
  );
  const targets = (me.contacts || []).filter((x) => g.people.some((m) => m.id === x));
  insist(targets.length && q.confirm === true, 'Choose trusted group members before raising an alert.');
  if (existing) return;
  alerts.push({ id: id(), by: me.id, targets, ride: r.id, at: now });
}
export function alertViews(g, me, now) {
  return (g.alerts ?? [])
    .filter((a) => a.at > now - 3600000 && (a.by === me.id || a.targets.includes(me.id)))
    .map(({ id, by, ride, at }) => ({ id, by, ride, at }));
}
