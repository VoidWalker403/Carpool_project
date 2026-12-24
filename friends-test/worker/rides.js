import { packageAction, packageViews, clearPending, onBoard, safetySignals, alertViews } from './handoffs.js';
import { paymentView, settle, position, meterSummary, pricedRoute } from './travel.js';
export { automatic, hubs, waypoints, routeModel, distance, hub } from './travel.js';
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
    insist(
      q.boardingRule === 'park' && q.unfitRule === 'cancel',
      'Complete the two safety questions correctly before submitting.',
    );
    me.driver = {
      training: now,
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
  if (q.decision === 'declined' || q.decision === 'revoked') {
    const trouble = [
      'Document mismatch',
      'Expired or missing document',
      'Safety concern',
      'Unable to verify',
      'Other',
    ];
    d.reason = trouble.includes(q.reason) ? q.reason : 'Unable to verify';
  }
  if (q.decision === 'revoked') {
    insist(d.status === 'approved', 'Review already changed.', 409);
    for (const ride of g.rides)
      if (ride.review === d.id && ride.status === 'open') {
        cancelOffer(g, ride, now);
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
      insist(d.training, 'Ask the driver to reapply and complete safety training.', 409);
      insist(
        ['Physical originals', 'DigiLocker', 'mParivahan'].includes(q.source),
        'Choose how you checked the records.',
      );
      insist(
        q.pollution === true && q.permit === true && q.training === true,
        'Complete pollution, permit and training checks.',
      );
      d.source = q.source;
      const types = ['licence', 'registration', 'insurance', 'pollution'];
      d.expiries = {};
      for (const doc of types) {
        const end = q[doc + 'End'];
        insist(Number.isSafeInteger(end) && end > now, 'Set a valid review deadline for each document.');
        d.expiries[doc] = Math.min(row.expires_at, end);
      }
      d.staff = !!row.strict_mode;
      d.until = Math.min(q.until, row.expires_at, ...Object.values(d.expiries));
      d.checks = {
        photo: true,
        licence: true,
        registration: true,
        insurance: true,
        seats: true,
        pollution: true,
        permit: true,
        training: true,
      };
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
    parcels: packageViews(g, me.id),
    alerts: alertViews(g, me, now),
    trusted: (me.contacts ?? []).filter((t) => findMember(g, t)),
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
    requests: (g.requests ?? [])
      .filter((t) => t.rider === me.id || (t.status === 'waiting' && t.departure > now))
      .map((t) => ({ ...t, status: t.status === 'waiting' && t.departure <= now ? 'expired' : t.status })),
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
        service: r.service ?? 'City',
        bags: r.bags ?? 0,
        stops: r.stops ?? [],
        flight: r.flight,
        pricing: r.pricing,
        option: r.option,
        split: r.split,
        metres: r.metres,
        minutes: r.minutes,
        payment: aboard ? paymentView(r, me) : undefined,
        meter: aboard ? meterSummary(r) : undefined,
        reviewSource: aboard ? r.reviewSource : undefined,
        riderStars: mine ? r.riderStars : booked ? r.riderStars?.[me.id] : undefined,
        pickupAt: r.pickupAt,
        started: r.started,
        completed: r.completed,
        link: aboard && shareable(r, now) ? r.links?.[me.id] : undefined,
        stars: booked ? r.ratings?.[me.id] : undefined,
        score: r.sample ? undefined : rating(g, driver),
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
  const journey = itinerary(input);
  const { departure, seats, fare } = input;
  insist(
    Number.isSafeInteger(departure) &&
      departure > now &&
      departure < end - MIN &&
      departure <= now + 90 * 86400000,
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
    ...journey,
    ...pricedRoute(input, journey, now),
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
  if (g.alerts) g.alerts = g.alerts.filter((x) => x.at > now - 3600000);
  if (['contacts', 'helpAlert', 'safeAgain'].includes(q.action)) return safetySignals(g, me, q, now);
  if (
    ['parcelSend', 'parcelAccept', 'parcelCancel', 'parcelVerify', 'parcelReturn', 'parcelReset'].includes(
      q.action,
    )
  ) {
    if (q.action === 'parcelSend' || q.action === 'parcelAccept') {
      insist(!g.paused && !row.halted, 'Parcel requests are paused.', 409);
      if (q.action === 'parcelAccept')
        insist(
          g.parcels?.some((p) => p.id === q.parcel && q.ride === p.ride),
          'Choose the current parcel.',
          409,
        );
    }
    return packageAction(g, me, row, q, now);
  }
  for (const trip of g.rides)
    if (trip.beacon && now - (trip.beacon.point?.saved ?? trip.beacon.since) > 120000) delete trip.beacon;
  const host = g.owner === me.id;
  if (['applyDriver', 'reviewDriver', 'pauseGroup'].includes(q.action))
    return reviewDriver(g, me, row, q, now);
  if (['publish', 'book', 'start', 'checkin', 'requestRide', 'takeRequest', 'atPickup'].includes(q.action))
    insist(!g.paused && !row.halted, 'Bookings and departures are paused. Check with your host.', 409);
  if (['requestRide', 'cancelRequest', 'takeRequest'].includes(q.action))
    return handleRequest(g, me, row, q, now);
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
    insist(!onBoard(g, me.id), 'Complete or return your parcel first.', 409);
    clearPending(g, null, me.id);
    if (g.alerts) g.alerts = g.alerts.filter((a) => a.by !== me.id);
    for (const ride of g.rides) {
      if (ride.driver === me.id || ride.passengers.includes(me.id)) remember(ride, me);
      if (ride.links) delete ride.links[me.id];
    }
    for (const req of g.requests ?? [])
      if (req.rider === me.id && req.status === 'waiting') req.status = 'cancelled';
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
    insist(
      d.training && d.checks?.training,
      'Complete a fresh driver check with training before posting new trips.',
      409,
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
      reviewSource: d.source,
    });
    return;
  }
  const r = g.rides.find((t) => t.id === q.ride);
  insist(r, 'Ride unavailable.', 404);
  const mine = r.driver === me.id,
    reserved = r.passengers.includes(me.id);
  if (['gpsStart', 'gpsStop', 'gpsPoint'].includes(q.action)) return position(r, me, q, now);
  if (['payee', 'payClaim', 'payReceive', 'payDispute'].includes(q.action))
    return settle(r, me, q, now, !!g.demo);
  if (q.action === 'riderRate') {
    insist(
      mine && r.status === 'completed' && r.passengers.includes(q.member),
      'Choose a passenger on a finished trip.',
      403,
    );
    insist(Number.isInteger(q.stars) && q.stars >= 1 && q.stars <= 5, 'Choose one to five stars.');
    const scores = (r.riderStars ??= {});
    insist(!scores[q.member], 'Already rated.', 409);
    scores[q.member] = q.stars;
    return;
  }
  if (['book', 'start', 'checkin', 'atPickup'].includes(q.action))
    insist(eligible(g, r, now, row), 'Driver check unavailable. Ask for a new offer.', 409);
  if (['atPickup', 'rate', 'makeLink', 'revokeLink'].includes(q.action)) return tripUpdate(g, me, r, q, now);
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
    if (r.links) delete r.links[me.id];
    if (r.request) {
      clearPending(g, r.id);
      for (const p of g.parcels ?? [])
        if (p.ride === r.id && p.phase === 'In transit') {
          p.phase = 'Returning';
          p.pin = ticket({});
        }
      r.status = 'cancelled';
      const req = g.requests.find((x) => x.id === r.request);
      if (req) req.status = 'cancelled';
    }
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
      cancelOffer(g, r, now);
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
        r.preflight = { fit: true, belts: true, route: true };
        delete r.boarding;
      }
      clearPending(g, r.id);
      r.started = now;
      r.status = 'running';
    } else if (q.action === 'complete') {
      insist(r.status === 'running', 'Start the ride first.', 409);
      r.status = 'completed';
      r.completed = now;
      delete r.beacon;
    } else throw new Problem('Unknown action.');
  }
}
export {
  ticket,
  eligible,
  WEEK,
  MIN,
  id,
  key,
  Problem,
  insist,
  clean,
  publicView,
  createTrip,
  clash,
  mutate,
};

// Deliberately illustrative cost comparisons. Only distances, times and the
// split count are needed for this public calculator. All money is in paise.
function estimate(input, now) {
  const { metres, minutes, split, service } = input;
  insist(
    Number.isInteger(metres) && metres >= 100 && metres <= 2000000,
    'Enter a road distance from 0.1 to 2,000 km.',
  );
  insist(
    Number.isInteger(minutes) && minutes >= 1 && minutes <= 2880,
    'Enter a travel time from 1 to 2,880 minutes.',
  );
  insist(Number.isInteger(split) && split >= 1 && split <= 6, 'Choose one to six people.');
  insist(['City', 'Airport', 'Intercity'].includes(service), 'Choose a trip type.');
  const inter = service === 'Intercity';
  const options = (
    inter
      ? [
          ['Economy', 4, 0, 0, 1300, 0, 325000],
          ['XL', 6, 0, 0, 1800, 0, 450000],
        ]
      : [
          ['Economy', 4, 5000, 2000, 1400, 150, 8000],
          ['XL', 6, 8000, 2000, 1900, 200, 14000],
          ['Premium', 4, 10000, 2000, 2400, 250, 18000],
        ]
  )
    .filter(([, capacity]) => capacity >= split)
    .map(([name, capacity, base, included, perKm, perMin, min]) => {
      const distance = Math.round((Math.max(0, metres - included) * perKm) / 1000),
        duration = minutes * perMin;
      const minimum = Math.max(0, min - base - distance - duration);
      const total = Math.round((base + distance + duration + minimum) / 100) * 100;
      return { name, capacity, base, distance, duration, minimum, total, share: Math.round(total / split) };
    });
  return { options, metres, minutes, split, service, expires: now + 5 * MIN };
}
function itinerary(input) {
  const from = clean(input.from, 'a pickup stop', 48),
    to = clean(input.to, 'a destination', 48);
  const stops = [input.via1 ?? '', input.via2 ?? '']
    .map((s) => clean(s, 'a stop', 48, false))
    .filter(Boolean);
  insist(
    new Set([from, ...stops, to].map((p) => p.toLowerCase())).size === stops.length + 2,
    'Choose different stops.',
  );
  const service = input.service ?? 'City';
  insist(['City', 'Airport', 'Intercity'].includes(service), 'Choose a trip type.');
  const bags = service === 'Airport' ? (input.bags ?? 0) : 0;
  insist(Number.isInteger(bags) && bags >= 0 && bags <= 6, 'Choose up to six bags.');
  const flight =
    service === 'Airport' ? clean(input.flight ?? '', 'a flight number', 10, false).toUpperCase() : '';
  insist(!flight || /^[A-Z0-9]{2,3}\s?[0-9]{1,4}[A-Z]?$/.test(flight), 'Use a flight number such as AI 123.');
  return { from, to, stops, service, bags, flight };
}
// The original request can be accepted again only if its departure is still ahead.
function cancelOffer(g, r, now) {
  clearPending(g, r.id);
  for (const p of g.parcels ?? [])
    if (p.ride === r.id && p.phase === 'In transit') {
      p.phase = 'Returning';
      p.pin = ticket({});
    }
  r.status = 'cancelled';
  delete r.links;
  delete r.boarding;
  const req = r.request && g.requests?.find((x) => x.id === r.request && x.ride === r.id);
  if (req) {
    req.status = now < req.departure ? 'waiting' : 'expired';
    delete req.ride;
  }
}
function handleRequest(g, me, row, q, now) {
  const list = (g.requests ??= []);
  if (q.action === 'requestRide') {
    insist(key(q.request), 'Reload the request form.');
    const old = list.find((t) => t.id === q.request);
    if (old) {
      insist(old.rider === me.id, 'Request unavailable.', 409);
      return;
    }
    const { fare, departure } = q;
    insist(q.publicStop === true, 'Confirm public meeting points.');
    insist(Number.isInteger(fare) && fare >= 0 && fare <= 9999, 'Check your proposed cost share.');
    insist(
      Number.isSafeInteger(departure) &&
        departure > now &&
        departure <= row.expires_at - 120 * MIN &&
        departure <= now + 90 * 86400000,
      'Choose a future departure at least two hours before group expiry.',
    );
    insist(list.length < 80, 'Request limit reached for this group.', 409);
    const open = list.filter((x) => x.rider === me.id && x.status === 'waiting' && x.departure > now);
    insist(open.length < 4, 'You already have four pending requests.', 409);
    const trip = itinerary(q);
    const req = {
      id: q.request,
      ...trip,
      ...pricedRoute(q, trip, now),
      rider: me.id,
      departure,
      fare,
      note: clean(q.note ?? '', 'a pickup note', 120, false),
      status: 'waiting',
      created: now,
    };
    insist(
      !clash(g, me, { departure }) && !open.some((t) => Math.abs(t.departure - departure) < 30 * MIN),
      'You have a ride or request near this time.',
      409,
    );
    list.push(req);
    return;
  }
  const req = list.find((t) => t.id === q.request);
  insist(req, 'This request is no longer available.', 409);
  if (q.action === 'cancelRequest') {
    insist(req.rider === me.id, 'Only the passenger can cancel this request.', 403);
    insist(req.status === 'waiting', 'This request has changed. Check My rides.', 409);
    req.status = 'cancelled';
    return;
  }
  insist(req.rider !== me.id, 'Someone else must drive.', 403);
  insist(
    req.status === 'waiting' && req.departure > now,
    'Request already taken, withdrawn or expired.',
    409,
  );
  const passenger = findMember(g, req.rider);
  insist(
    passenger && !clash(g, passenger, { departure: req.departure }),
    'Passenger unavailable for this time.',
    409,
  );
  insist(q.publicStop === true, 'Confirm the route and cost share.');
  // Reuse every publication and seat check. The server commits both or neither.
  mutate(
    g,
    me,
    row,
    {
      action: 'publish',
      ...req,
      pricing: undefined,
      seats: 1,
      via1: req.stops[0],
      via2: req.stops[1],
      publicStop: true,
      application: q.application,
    },
    now,
  );
  const ride = g.rides.at(-1);
  mutate(g, passenger, row, { action: 'book', ride: ride.id }, now);
  ride.request = req.id;
  if (req.pricing === 'auto')
    for (const f of ['pricing', 'option', 'split', 'metres', 'minutes', 'total']) ride[f] = req[f];
  req.status = 'matched';
  req.ride = ride.id;
  return { matched: ride.id };
}
function tripUpdate(g, me, r, q, now) {
  const mine = r.driver === me.id,
    booked = r.passengers.includes(me.id);
  insist(mine || booked, 'Only ride participants can do that.', 403);
  if (q.action === 'atPickup') {
    insist(mine, 'Only the driver can mark pickup.', 403);
    insist(
      r.status === 'open' &&
        !r.pickupAt &&
        r.passengers.length &&
        now <= r.departure + 60 * MIN &&
        (r.sample || g.demo || now >= r.departure - 30 * MIN),
      'Pickup is unavailable or outside the boarding window.',
      409,
    );
    r.pickupAt = now;
  } else if (q.action === 'rate') {
    insist(booked && r.status === 'completed', 'Rate a completed ride you booked.', 403);
    insist(Number.isInteger(q.stars) && q.stars >= 1 && q.stars <= 5, 'Choose one to five stars.');
    const ratings = (r.ratings ??= {});
    insist(!ratings[me.id], 'You have already rated this ride.', 409);
    ratings[me.id] = q.stars;
  } else if (q.action === 'makeLink') {
    insist(live(r) && shareable(r, now) && !g.demo, 'Share an upcoming or active ride.', 409);
    (r.links ??= {})[me.id] = id() + id();
  } else if (q.action === 'revokeLink') {
    if (r.links) delete r.links[me.id];
  }
}
function rating(g, driver) {
  const all = g.rides
    .filter((r) => r.driver === driver && r.status === 'completed' && !r.sample)
    .flatMap((r) => Object.values(r.ratings ?? {}));
  return all.length
    ? { average: (all.reduce((a, b) => a + b, 0) / all.length).toFixed(1), count: all.length }
    : undefined;
}
function shareable(r, now) {
  return (
    r.status === 'running' ||
    (r.status === 'open' && now <= r.departure + 60 * MIN) ||
    (r.status === 'completed' && r.completed > now - 60 * MIN)
  );
}
function sharedTrip(row, g, token, now) {
  for (const r of g.rides) {
    if (!Object.values(r.links ?? {}).includes(token) || !shareable(r, now) || row.expires_at <= now)
      continue;
    return {
      from: r.from,
      to: r.to,
      departure: r.departure,
      status: r.status,
      pickupAt: r.pickupAt,
      started: r.started,
      completed: r.completed,
      sample: !!r.sample,
      now,
    };
  }
  throw new Problem('This status link has expired or been revoked.', 404);
}
export { estimate, sharedTrip };
