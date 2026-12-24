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
// Approval belongs to one member, group and vehicle. Never accept a reviewer,
// approval, practice flag or check-in state from an offer request.
const findMember = (g, member) => g.people.find((p) => p.id === member);
const live = (r) => r.status === 'running' || r.status === 'open';
function validDriver(g, d, until) {
  return !!(d && d.status === 'approved' && d.until > until && findMember(g, d.reviewer));
}
function eligible(g, r, now, row) {
  if (row.strict_mode && !r.staff) return false;
  if (r.sample || g.demo) return true;
  const d = findMember(g, r.driver)?.driver;
  return !!(
    r.review &&
    r.review === d?.id &&
    validDriver(g, d, Math.max(now, r.departure)) &&
    r.seats <= d.capacity
  );
}
function audit(g, me, event, subject, now) {
  (g.audit ??= []).push({ by: me.id, event, subject, at: now });
  g.audit = g.audit.slice(-100);
}
function reviewDriver(g, me, row, q, now) {
  const host = g.owner === me.id;
  if (q.action === 'pauseGroup') {
    insist(host, 'Only the host can pause or resume this group.', 403);
    insist(typeof q.paused === 'boolean' && q.paused !== !!g.paused, 'Refresh the group first.', 409);
    g.paused = q.paused;
    audit(g, me, q.paused ? 'Paused bookings' : 'Resumed bookings', me.id, now);
    return;
  }
  if (q.action === 'applyDriver') {
    insist(
      !g.rides.some((r) => r.driver === me.id && r.review && live(r)),
      'Finish or cancel your rides before changing vehicles.',
      409,
    );
    insist(
      (me.driver?.id ?? null) === (q.previous ?? null),
      'The application changed. Reopen driver checks.',
      409,
    );
    insist(!me.driver || now - me.driver.submitted >= 30000, 'Wait 30 seconds between applications.', 429);
    const reviewer = host || row.strict_mode ? q.reviewer : g.owner;
    insist(
      reviewer !== me.id && findMember(g, reviewer),
      'Choose another group member to check your documents.',
      403,
    );
    const vehicle = clean(q.vehicle, 'vehicle colour, make and model', 45);
    insist(
      vehicle.length >= 3 && !/\d{4}/.test(vehicle),
      'Use a vehicle description without a plate or document number.',
    );
    insist(typeof q.tail === 'string' && /^\d{4}$/.test(q.tail), 'Use the last four plate digits only.');
    insist(
      Number.isInteger(q.capacity) && q.capacity >= 1 && q.capacity <= 8,
      'Check the passenger seat count.',
    );
    insist(q.consent === true, 'Confirm you can show your documents in person.');
    me.driver = {
      id: id(),
      vehicle,
      tail: q.tail,
      capacity: q.capacity,
      reviewer,
      submitted: now,
      status: 'pending',
    };
    audit(g, me, 'Requested a check', me.id, now);
    return;
  }
  const member = findMember(g, q.member),
    d = member?.driver;
  insist(
    d && member !== me && d.reviewer === me.id,
    'Only the assigned second member can review this driver.',
    403,
  );
  insist(d.id === q.application, 'Application changed. Check the new details.', 409);
  if (q.decision === 'revoked') {
    insist(d.status === 'approved', 'Review already changed.', 409);
    for (const ride of g.rides)
      if (ride.review === d.id && ride.status === 'open') {
        ride.status = 'cancelled';
        delete ride.boarding;
      }
  } else {
    insist(
      d.status === 'pending' && ['approved', 'declined'].includes(q.decision),
      'This decision is unavailable.',
      409,
    );
    if (q.decision === 'approved') {
      insist(
        ['photo', 'licence', 'registration', 'insurance', 'seats'].every((k) => q[k] === true),
        'Complete every in-person check.',
      );
      insist(
        Number.isSafeInteger(q.until) && q.until > now,
        'Choose the earliest document expiry or an earlier review deadline.',
      );
      d.staff = !!row.strict_mode;
      d.until = Math.min(q.until, row.expires_at);
      d.checks = { photo: true, licence: true, registration: true, insurance: true, seats: true };
    }
  }
  d.status = q.decision;
  d.decided = now;
  audit(g, me, 'Driver ' + d.status, member.id, now);
}
// Keep just enough history for a private report after someone cancels
// or leaves. No renewed access to messages, tickets or passenger manifests.
function remember(r, member) {
  const former = (r.former ??= {});
  const partners = new Set([...(former[member.id]?.partners ?? []), r.driver, ...r.passengers]);
  partners.delete(member.id);
  former[member.id] = { id: member.id, name: member.name, who: member.who, partners: [...partners] };
}
function ticket(r) {
  let code;
  do {
    const n = crypto.getRandomValues(new Uint32Array(1))[0];
    if (n >= 4294000000) continue;
    code = String(n % 1000000).padStart(6, '0');
  } while (!code || Object.values(r.boarding ?? {}).some((t) => t.code === code));
  return { code, tries: 0, token: id() };
}
function publicView(row, g, me) {
  const owner = me.id === g.owner,
    now = Date.now();
  return {
    room: row.id,
    me: me.id,
    owner,
    invite: owner ? row.invite : undefined,
    title: g.title,
    expires: row.expires_at,
    rev: row.revision,
    now,
    strict: !!row.strict_mode,
    paused: !!g.paused,
    sitePaused: !!row.halted,
    application: me.driver,
    queue: g.people
      .filter((p) => p.driver?.reviewer === me.id && ['pending', 'approved'].includes(p.driver.status))
      .map((p) => ({ member: p.id, ...p.driver })),
    audit: owner ? (g.audit ?? []) : undefined,
    people: g.people.map(({ id, name }) => ({ id, name })),
    rides: g.rides.map((r) => {
      const { id, driver, from, to, departure, seats, fare, note, status, created, chat, passengers } = r;
      const mine = driver === me.id,
        booked = passengers.includes(me.id),
        aboard = mine || booked;
      const t = booked ? r.boarding?.[me.id] : null;
      const valid = eligible(g, r, now, row),
        open = status === 'open';
      const pastPartners = r.former?.[me.id]?.partners ?? [];
      const contacts = [
        ...new Set([
          ...(aboard ? [driver, ...passengers] : []),
          ...pastPartners,
          ...Object.values(r.former ?? {})
            .filter((p) => p.partners.includes(me.id))
            .map((p) => p.id),
        ]),
      ]
        .filter((p) => p !== me.id)
        .map((p) => ({ id: p, name: findMember(g, p)?.name ?? r.former?.[p]?.name ?? 'Former member' }));
      return {
        contacts,
        id,
        driver,
        from,
        to,
        departure,
        seats,
        fare,
        note,
        status,
        created,
        sample: !!r.sample,
        staff: !!r.staff,
        valid,
        vehicle: r.vehicle,
        reviewer: r.reviewer,
        tail: aboard ? r.tail : undefined,
        ticket:
          t && open
            ? {
                code: !t.at && t.tries < 5 ? t.code : undefined,
                locked: t.tries >= 5,
                checked: !!t.at,
                token: t.token,
              }
            : undefined,
        checkins:
          mine && open
            ? passengers.map((member) => {
                const t = r.boarding?.[member];
                return { member, checked: !!t?.at, locked: t?.tries >= 5, token: t?.token };
              })
            : undefined,
        arrived: aboard ? (r.arrived ?? []) : undefined,
        available: seats - passengers.length,
        booked,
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
  if (['applyDriver', 'reviewDriver', 'pauseGroup'].includes(q.action))
    return reviewDriver(g, me, row, q, now);
  if (['publish', 'book', 'start', 'checkin'].includes(q.action))
    insist(!g.paused && !row.halted, 'Bookings and departures are paused. Check with your host.', 409);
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
    insist(
      !g.people.some((p) => p.driver?.reviewer === me.id && validDriver(g, p.driver, now)),
      'Revoke your active driver approvals before leaving.',
      409,
    );
    for (const ride of g.rides) {
      if (ride.driver === me.id || ride.passengers.includes(me.id)) remember(ride, me);
    }
    g.people = g.people.filter((p) => p.id !== me.id);
    return;
  }
  if (q.action === 'publish') {
    if (g.demo) return createTrip(g, me, q, now, row.expires_at);
    const d = me.driver;
    insist(
      (!row.strict_mode || d?.staff) && validDriver(g, d, now),
      'Complete the driver check for this group before offering a ride.',
      403,
    );
    insist(d.id === q.application, 'Driver details changed. Reopen the form.', 409);
    insist(q.publicStop === true, 'Confirm you chose public meeting points.');
    insist(
      Number.isSafeInteger(q.departure) && q.departure < d.until && q.departure <= row.expires_at - 120 * MIN,
      'Choose a time within your approval and at least two hours before group expiry.',
    );
    insist(q.seats <= d.capacity, 'Offer only the checked number of passenger seats.');
    const r = createTrip(g, me, q, now, row.expires_at);
    Object.assign(r, {
      staff: d.staff,
      review: d.id,
      vehicle: d.vehicle,
      tail: d.tail,
      reviewer: d.reviewer,
    });
    return;
  }
  const r = g.rides.find((t) => t.id === q.ride);
  insist(r, 'Ride unavailable.', 404);
  const mine = r.driver === me.id,
    reserved = r.passengers.includes(me.id);
  if (['book', 'start', 'checkin'].includes(q.action))
    insist(eligible(g, r, now, row), 'Driver check unavailable. Ask for a new offer.', 409);
  if (q.action === 'arrive') {
    insist(mine || reserved, 'Only participants can confirm arrival.', 403);
    insist(['running', 'completed'].includes(r.status), 'Wait for the ride to start.', 409);
    if (!(r.arrived ??= []).includes(me.id)) r.arrived.push(me.id);
  } else if (q.action === 'checkin') {
    insist(mine, 'Only the driver can check passengers in.', 403);
    insist(r.status === 'open' && r.passengers.includes(q.member), 'Passenger unavailable.', 409);
    insist(r.sample || now >= r.departure - 30 * MIN, 'Boarding opens 30 minutes before departure.', 409);
    const t = r.boarding?.[q.member];
    insist(
      t && q.ticket === t.token && !t.at,
      'Seat changed or already checked in. Reopen the boarding list.',
      409,
    );
    insist(t.tries < 5, 'Ask the passenger to reset their code.', 429);
    insist(typeof q.code === 'string' && /^\d{6}$/.test(q.code), 'Enter all six digits.');
    // A failed guess MUST commit through the same conditional update as a success.
    if (q.code !== t.code) {
      t.tries++;
      return { incorrect: true, remaining: 5 - t.tries };
    }
    t.at = now;
    delete t.code;
  } else if (q.action === 'resetCode') {
    const t = r.boarding?.[me.id];
    insist(
      reserved && r.status === 'open' && t && t.token === q.ticket,
      'Seat changed. Reopen your ticket.',
      409,
    );
    r.boarding[me.id] = ticket(r);
  } else if (q.action === 'book') {
    insist(!mine, 'You are driving this ride.', 403);
    insist(r.status === 'open' && now < r.departure, 'Booking has closed for this ride.', 409);
    insist(!reserved, 'You already have a seat.', 409);
    insist(r.passengers.length < r.seats, 'The last seat has just been taken.', 409);
    insist(!clash(g, me, r), 'You have another ride within 30 minutes of departure.', 409);
    insist(
      Object.keys(r.former ?? {}).length < 60 || r.former[me.id],
      'Ride history full. Ask for a new offer.',
      409,
    );
    if (!g.demo) (r.boarding ??= {})[me.id] = ticket(r);
    r.passengers.push(me.id);
  } else if (q.action === 'withdraw') {
    insist(reserved, 'No reservation to cancel.', 403);
    insist(r.status === 'open', 'This ride has already started or closed.', 409);
    remember(r, me);
    if (r.boarding) delete r.boarding[me.id];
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
      delete r.boarding;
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
      if (!g.demo) {
        insist(r.sample || now >= r.departure - 30 * MIN, 'Check in from 30 minutes before departure.', 409);
        insist(
          r.passengers.length > 0 && r.passengers.every((p) => r.boarding?.[p]?.at),
          'Check in every booked passenger first.',
          409,
        );
        insist(
          q.fit === true && q.belts === true && q.route === true,
          'Confirm fitness, seat belts and pickup safety.',
        );
        r.started = now;
        r.preflight = { fit: true, belts: true, route: true };
        delete r.boarding;
      }
      r.status = 'running';
    } else if (q.action === 'complete') {
      insist(r.status === 'running', 'Start the ride first.', 409);
      r.status = 'completed';
      r.completed = now;
    } else throw new Problem('Unknown action.');
  }
}
export { WEEK, MIN, id, key, Problem, insist, clean, publicView, createTrip, clash, mutate };
