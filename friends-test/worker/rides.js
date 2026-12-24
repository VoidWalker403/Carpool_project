// Pure ride rules shared with the local practice board. No storage or authentication here.
const WEEK = 7 * 86400000,
  MIN = 60000;
const id = () => crypto.randomUUID().replaceAll('-', '');
const key = (v) => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
function insist(ok, message, status) {
  if (!ok) throw new Problem(message, status);
}
function clean(s, name, size = 40, required = true) {
  insist(typeof s === 'string', 'Enter ' + name + '.');
  const v = s.trim().replace(/\s+/gu, ' ');
  insist(
    (v || !required) && v.length <= size && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(v),
    'Check ' + name + ' (up to ' + size + ' characters).',
  );
  return v;
}
function publicView(row, g, me) {
  const owner = me.id === g.owner;
  return {
    room: row.id,
    me: me.id,
    owner,
    invite: owner ? row.invite : undefined,
    title: g.title,
    expires: row.expires_at,
    rev: row.revision,
    now: Date.now(),
    people: g.people.map(({ id, name }) => ({ id, name })),
    rides: g.rides.map((r) => {
      const aboard = r.driver === me.id || r.passengers.includes(me.id);
      const { chat, passengers, ...info } = r;
      return {
        ...info,
        available: r.seats - passengers.length,
        booked: passengers.includes(me.id),
        passengers: aboard ? passengers : undefined,
        chat: aboard
          ? chat.filter((m) => m.visible.includes(me.id)).map(({ by, at, text }) => ({ by, at, text }))
          : undefined,
      };
    }),
  };
}
function createTrip(g, me, input, now, end) {
  const from = clean(input.from, 'a pickup stop', 48),
    to = clean(input.to, 'a destination', 48);
  insist(from.toLowerCase() !== to.toLowerCase(), 'Choose two different stops.');
  const { departure, seats, fare } = input;
  insist(
    Number.isSafeInteger(departure) && departure > now && departure < end - MIN,
    'Choose a future departure before this group expires.',
  );
  insist(Number.isInteger(seats) && seats >= 1 && seats <= 8, 'Offer 1–8 seats.');
  insist(
    Number.isInteger(fare) && fare >= 0 && fare <= 9999,
    'Enter a whole-rupee estimate from 0 to 9,999.',
  );
  insist(g.rides.length < 60, 'This group has reached 60 rides. Start a new group.');
  const r = {
    id: id(),
    driver: me.id,
    from,
    to,
    departure,
    seats,
    fare,
    note: clean(input.note ?? '', 'a pickup note', 120, false),
    passengers: [],
    chat: [],
    status: 'open',
    created: now,
  };
  insist(!clash(g, me, r), 'You already have a ride near that time.', 409);
  g.rides.push(r);
  return r;
}
function clash(g, me, r) {
  return g.rides.some(
    (t) =>
      t.id !== r.id &&
      ['open', 'running'].includes(t.status) &&
      (t.driver === me.id || t.passengers.includes(me.id)) &&
      Math.abs(t.departure - r.departure) < 30 * MIN,
  );
}
function mutate(g, me, row, q, now) {
  const host = g.owner === me.id;
  if (q.action === 'rotate') {
    insist(host, 'Only the group host can replace the invite.', 403);
    row.invite = id();
    return;
  }
  if (q.action === 'leave') {
    insist(!host, 'The host can close the group instead.', 409);
    insist(
      !g.rides.some(
        (r) => ['open', 'running'].includes(r.status) && (r.driver === me.id || r.passengers.includes(me.id)),
      ),
      'Finish or cancel your open rides and bookings before leaving.',
      409,
    );
    g.people = g.people.filter((p) => p.id !== me.id);
    return;
  }
  if (q.action === 'publish') return createTrip(g, me, q, now, row.expires_at);
  const r = g.rides.find((t) => t.id === q.ride);
  insist(r, 'Ride unavailable.', 404);
  const mine = r.driver === me.id,
    reserved = r.passengers.includes(me.id);
  if (q.action === 'book') {
    insist(!mine, 'You are driving this ride.', 403);
    insist(r.status === 'open' && now < r.departure, 'Booking has closed for this ride.', 409);
    insist(!reserved, 'You already have a seat.', 409);
    insist(r.passengers.length < r.seats, 'The last seat has just been taken.', 409);
    insist(!clash(g, me, r), 'You have another ride within 30 minutes of departure.', 409);
    r.passengers.push(me.id);
  } else if (q.action === 'withdraw') {
    insist(reserved, 'No reservation to cancel.', 403);
    insist(r.status === 'open', 'This ride has already started or closed.', 409);
    r.passengers = r.passengers.filter((i) => i !== me.id);
  } else if (q.action === 'message') {
    insist(mine || reserved, 'Book a seat to join this conversation.', 403);
    insist(['open', 'running'].includes(r.status), 'This conversation is closed.', 409);
    const text = clean(q.text, 'a message', 350);
    insist(
      !r.chat.some((m) => m.by === me.id && now - m.at < 1200),
      'Please wait a moment before sending again.',
      429,
    );
    r.chat.push({ by: me.id, at: now, text, visible: [r.driver, ...r.passengers] });
    r.chat = r.chat.slice(-40);
  } else {
    insist(mine, 'Only the driver can manage this ride.', 403);
    if (q.action === 'cancel') {
      insist(r.status === 'open', 'Only unstarted rides can be cancelled.', 409);
      r.status = 'cancelled';
    } else if (q.action === 'start') {
      insist(r.status === 'open' && r.departure >= now - 60 * MIN, 'This ride cannot start now.', 409);
      insist(
        !g.rides.some(
          (t) =>
            t.status === 'running' &&
            [t.driver, ...t.passengers].some((p) => [r.driver, ...r.passengers].includes(p)),
        ),
        'Someone on this ride is still travelling.',
        409,
      );
      r.status = 'running';
    } else if (q.action === 'complete') {
      insist(r.status === 'running', 'Start the ride first.', 409);
      r.status = 'completed';
    } else throw new Problem('Unknown action.');
  }
}
export { WEEK, MIN, id, key, Problem, insist, clean, publicView, createTrip, clash, mutate };
