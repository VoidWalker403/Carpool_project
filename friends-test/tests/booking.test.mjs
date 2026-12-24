import { issueSession } from '../worker/auth.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import app from '../worker/index.js';
import { database } from '../scripts/local-db.mjs';
const token = () => crypto.randomUUID().replaceAll('-', '');
async function group() {
  const DB = database();
  const post = async (identity, action, fields = {}, origin = 'https://rides.test') => {
    const request = new Request('https://rides.test/api', {
      method: 'POST',
      headers: {
        origin,
        cookie: (await issueSession(DB, identity)).split(';')[0],
        'x-carpool': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action, ...fields }),
    });
    const res = await app.fetch(request, { DB });
    return { status: res.status, ...(await res.json()) };
  };
  const host = token();
  const first = await post(host, 'create', { title: 'Friends', name: 'Driver', sample: true });
  assert.equal(first.status, 201);
  const { room, invite } = first;
  const cmd = (identity, action, fields = {}) => post(identity, action, { room, ...fields });
  const add = async (name) => {
    const user = token();
    const joined = await cmd(user, 'join', { invite, name });
    assert.equal(joined.status, 200);
    assert(!joined.invite);
    assert(!JSON.stringify(joined).includes('who'));
    return user;
  };
  const a = await add('Maya'),
    b = await add('Jay');
  return { DB, post, cmd, host, first, room, invite, add, a, b, ride: first.rides[0].id };
}
test('two phones on the last seat, then a cancellation and rebooking', async () => {
  const { cmd, host, a, b, ride, add } = await group();
  const c = await add('Jaya'),
    d = await add('Lee');
  await cmd(c, 'book', { ride });
  await cmd(d, 'book', { ride });
  const results = await Promise.all([a, b].map((u) => cmd(u, 'book', { ride })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const snapshot = await cmd(host, 'sync');
  assert.equal(snapshot.rides[0].available, 0);
  assert.equal(new Set(snapshot.rides[0].passengers).size, 3);
  const [winner, other] = results[0].status === 200 ? [a, b] : [b, a];
  assert.equal((await cmd(other, 'withdraw', { ride })).status, 403);
  assert.equal((await cmd(winner, 'withdraw', { ride })).rides[0].available, 1);
  assert.equal((await cmd(other, 'book', { ride })).rides[0].available, 0);
});
test('repeat taps, driver restrictions and control of trip lifecycle', async () => {
  const { cmd, host, a, b, ride } = await group();
  assert.equal((await cmd(host, 'book', { ride })).status, 403);
  const attempts = await Promise.all([1, 2].map(() => cmd(a, 'book', { ride })));
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await cmd(b, 'cancel', { ride })).status, 403);
  const passenger = await cmd(a, 'sync');
  assert.equal((await cmd(host, 'start', { ride, ...preflight })).status, 409);
  const { code, token } = passenger.rides[0].ticket;
  assert.equal((await cmd(host, 'checkin', { ride, member: passenger.me, code, ticket: token })).status, 200);
  assert.equal((await cmd(host, 'start', { ride, ...preflight })).rides[0].status, 'running');
  assert.equal((await cmd(a, 'withdraw', { ride })).status, 409);
  assert.equal((await cmd(b, 'book', { ride })).status, 409);
  assert.equal((await cmd(host, 'complete', { ride })).rides[0].status, 'completed');
});
test('credentials, rotated invite and group closure isolate groups', async () => {
  const { post, cmd, room, host, a, invite, ride } = await group();
  assert.equal((await cmd(token(), 'sync')).status, 403);
  assert.equal((await post(host, 'sync', { room }, 'https://elsewhere.test')).status, 403);
  assert.equal((await cmd(a, 'rotate')).status, 403);
  const rotated = await cmd(host, 'rotate');
  assert.notEqual(rotated.invite, invite);
  assert.equal((await cmd(token(), 'join', { invite, name: 'Dev' })).status, 404);
  assert.equal((await cmd(a, 'sync')).status, 200);
  assert.equal((await cmd(a, 'close')).status, 403);
  assert.equal((await cmd(host, 'close')).closed, true);
  assert.equal((await cmd(a, 'book', { ride })).status, 404);
});
test('passengers can publish their own rides and decline scheduling conflicts', async () => {
  const { first, cmd, a, b, host, ride } = await group();
  const departure = first.rides[0].departure;
  const input = { from: 'Library', to: 'Gate', departure, seats: 1, fare: 60 };
  assert.equal((await cmd(a, 'publish', { ...input, sample: true, demo: true })).status, 403);
  input.application = await approve(cmd, a, host);
  input.publicStop = true;
  const trip = await cmd(a, 'publish', input);
  const second = trip.rides[1].id;
  assert.equal((await cmd(a, 'book', { ride })).status, 409);
  assert.equal((await cmd(b, 'book', { ride: second })).rides[1].available, 0);
  assert.equal((await cmd(host, 'cancel', { ride: second })).status, 403);
  assert.equal((await cmd(a, 'cancel', { ride: second })).rides[1].status, 'cancelled');
  assert.equal((await cmd(b, 'book', { ride })).status, 200);
  assert.equal((await cmd(a, 'publish', { ...input, seats: 10 })).status, 400);
});
test('chat restricted to trip participants at the time of a message', async () => {
  const { cmd, host, a, b, ride } = await group();
  await cmd(a, 'book', { ride });
  const message = await cmd(a, 'message', { ride, text: 'Near the tree' });
  assert.equal(message.status, 200);
  assert.equal((await cmd(host, 'sync')).rides[0].chat[0].text, 'Near the tree');
  assert.equal((await cmd(b, 'sync')).rides[0].chat, undefined);
  assert.equal((await cmd(b, 'message', { ride, text: 'Hey' })).status, 403);
  assert.equal((await cmd(b, 'book', { ride })).rides[0].chat.length, 0);
  assert.equal((await cmd(a, 'withdraw', { ride })).rides[0].chat, undefined);
});
test('expiry and revocation', async () => {
  const { cmd, host, a, DB, room, invite } = await group();
  assert.equal((await cmd(a, 'leave')).closed, true);
  assert.equal((await cmd(a, 'sync')).status, 403);
  await DB.prepare('UPDATE ride_groups SET expires_at=? WHERE id=?').bind(1, room).run();
  assert.equal((await cmd(host, 'sync')).status, 404);
  assert.equal((await cmd(token(), 'join', { invite, name: 'Dev' })).status, 404);
});
test('anonymous visitors and device IDs cannot read or create groups, even with a link', async () => {
  const { room, invite, DB } = await group();
  for (const action of ['peek', 'join', 'groups', 'create', 'sync', 'book', 'publish', 'close']) {
    const r = await app.fetch(
      new Request('https://rides.test/api', {
        method: 'POST',
        headers: { 'x-ride-device': token(), 'x-carpool': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ action, room, invite }),
      }),
      { DB },
    );
    assert.equal(r.status, 401);
  }
});
test('same account on another phone sees memberships but strangers cannot list them', async () => {
  const { host, room, cmd, a } = await group();
  assert.equal((await cmd(host, 'groups')).groups[0].id, room);
  assert.equal((await cmd(a, 'groups')).groups[0].id, room);
  assert.deepEqual((await cmd(token(), 'groups')).groups, []);
});

const vehicle = { vehicle: 'Blue Swift', tail: '4702', capacity: 2, consent: true };
const preflight = { fit: true, belts: true, route: true };
const checks = {
  photo: true,
  licence: true,
  registration: true,
  insurance: true,
  seats: true,
  decision: 'approved',
};
const after = (minutes) => Date.now() + minutes * 60000;
const offer = (application) => ({
  application,
  from: 'Gate',
  to: 'Market',
  seats: 2,
  departure: after(12),
  fare: 0,
  publicStop: true,
});
async function approve(cmd, driver, reviewer) {
  const check = await cmd(reviewer, 'sync');
  const data = await cmd(driver, 'applyDriver', { ...vehicle, reviewer: check.me });
  assert.equal(data.status, 200);
  const application = data.application.id;
  const result = await cmd(reviewer, 'reviewDriver', {
    member: data.me,
    application,
    until: after(240),
    ...checks,
  });
  assert.equal(result.status, 200);
  return application;
}
test('host needs a designated second account, all evidence and a current application', async () => {
  const { cmd, host, a, b, first } = await group();
  const friend = (await cmd(a, 'sync')).me;
  assert.equal((await cmd(host, 'applyDriver', { ...vehicle, reviewer: first.me })).status, 403);
  assert.equal((await cmd(host, 'applyDriver', { ...vehicle, tail: '12345', reviewer: friend })).status, 400);
  const req = await cmd(host, 'applyDriver', { ...vehicle, reviewer: friend });
  const decision = { member: first.me, application: req.application.id, ...checks, until: after(60) };
  for (const user of [host, b]) assert.equal((await cmd(user, 'reviewDriver', decision)).status, 403);
  assert.equal((await cmd(a, 'reviewDriver', { ...decision, application: token() })).status, 409);
  for (const field of ['photo', 'licence', 'registration', 'insurance', 'seats'])
    assert.equal((await cmd(a, 'reviewDriver', { ...decision, [field]: false })).status, 400);
  assert.equal((await cmd(a, 'reviewDriver', { ...decision, until: after(-1) })).status, 400);
  assert.equal((await cmd(a, 'reviewDriver', decision)).status, 200);
  assert.equal((await cmd(a, 'reviewDriver', decision)).status, 409);
  assert.equal((await cmd(a, 'leave')).status, 409);
  const post = offer(decision.application);
  for (const change of [{ publicStop: false }, { seats: 3 }, { departure: after(80) }])
    assert.equal((await cmd(host, 'publish', { ...post, ...change })).status, 400);
  assert.equal((await cmd(host, 'publish', { ...post, application: token() })).status, 409);
  const trip = (await cmd(host, 'publish', { ...post, sample: true, vehicle: 'red' })).rides[1];
  assert.equal(trip.sample, false);
  assert.equal(trip.vehicle, vehicle.vehicle);
  const observer = await cmd(b, 'sync');
  assert.equal(observer.rides[1].tail, undefined);
  assert.equal(observer.application, undefined);
  assert.equal(observer.queue.length, 0);
  assert.equal(observer.audit, undefined);
  const booking = await cmd(b, 'book', { ride: trip.id });
  assert.equal(booking.rides[1].tail, vehicle.tail);
  assert.equal(
    (await cmd(host, 'applyDriver', { ...vehicle, reviewer: friend, previous: decision.application })).status,
    409,
  );
  const revoked = await cmd(a, 'reviewDriver', { ...decision, decision: 'revoked' });
  assert.equal(revoked.rides[1].status, 'cancelled');
  assert.equal((await cmd(b, 'sync')).rides[1].ticket, undefined);
  assert.equal((await cmd(host, 'start', { ride: trip.id, ...preflight })).status, 409);
  assert.equal((await cmd(host, 'publish', post)).status, 403);
});
test('boarding secrets are isolated, lockout persists and rebooking invalidates earlier tickets', async () => {
  const { cmd, host, a, b, ride } = await group();
  const guest = await cmd(a, 'book', { ride });
  const t = guest.rides[0].ticket;
  assert.match(t.code, /^[0-9]{6}$/);
  const other = await cmd(b, 'book', { ride });
  assert.notEqual(other.rides[0].ticket.code, t.code);
  const driver = (await cmd(host, 'sync')).rides[0];
  assert.equal(driver.ticket, undefined);
  assert.equal(driver.boarding, undefined);
  assert.equal(driver.checkins[0].code, undefined);
  const confirm = { ride, member: guest.me, ticket: t.token, code: t.code };
  assert.equal((await cmd(b, 'checkin', confirm)).status, 403);
  const bad = t.code === '000000' ? '111111' : '000000';
  for (let i = 4; i >= 0; i--) {
    const attempt = await cmd(host, 'checkin', { ...confirm, code: bad });
    assert.equal(attempt.remaining, i);
  }
  assert.equal((await cmd(host, 'checkin', confirm)).status, 429);
  assert.equal((await cmd(a, 'sync')).rides[0].ticket.code, undefined);
  assert.equal((await cmd(a, 'resetCode', { ride, ticket: t.token })).status, 200);
  assert.equal((await cmd(host, 'checkin', confirm)).status, 409);
  await cmd(a, 'withdraw', { ride });
  await cmd(b, 'withdraw', { ride });
  const fresh = (await cmd(a, 'book', { ride })).rides[0].ticket;
  assert.notEqual(fresh.token, t.token);
  const current = { ...confirm, code: fresh.code, ticket: fresh.token };
  assert.equal((await cmd(host, 'checkin', current)).status, 200);
  assert.equal((await cmd(host, 'checkin', current)).status, 409);
  assert.equal((await cmd(host, 'start', { ride, ...preflight, belts: false })).status, 400);
  assert.equal((await cmd(host, 'start', { ride, ...preflight })).status, 200);
  assert.equal((await cmd(host, 'close')).status, 409);
  assert.equal((await cmd(b, 'arrive', { ride })).status, 403);
  const arrived = await cmd(a, 'arrive', { ride });
  assert.deepEqual(arrived.rides[0].arrived, [guest.me]);
  assert.equal(arrived.rides[0].ticket, undefined);
  assert.equal((await cmd(host, 'pauseGroup', { paused: true })).status, 200);
  assert.equal((await cmd(host, 'complete', { ride })).status, 200);
});
test('site and host pauses apply even with stale revisions, cancellations remain available', async () => {
  const { cmd, host, a, b, ride, DB } = await group();
  assert.equal((await cmd(a, 'pauseGroup', { paused: true })).status, 403);
  await cmd(host, 'pauseGroup', { paused: true });
  assert.equal((await cmd(a, 'book', { ride })).status, 409);
  await cmd(host, 'pauseGroup', { paused: false });
  const current = await cmd(a, 'book', { ride });
  const staff = token();
  assert.equal((await cmd(host, 'setPolicy', { version: 1, halted: true })).status, 403);
  await DB.prepare('INSERT INTO safety_staff(actor) VALUES(?)')
    .bind((await cmd(staff, 'myReports')).reference)
    .run();
  assert.equal((await cmd(staff, 'setPolicy', { version: 1, halted: true })).policy.halted, 1);
  assert.equal((await cmd(staff, 'setPolicy', { version: 1, halted: false })).status, 409);
  assert.equal((await cmd(a, 'sync', { rev: current.rev, sitePaused: false })).sitePaused, true);
  assert.equal((await cmd(b, 'book', { ride })).status, 409);
  assert.equal((await cmd(a, 'withdraw', { ride })).status, 200);
  assert.equal((await cmd(staff, 'setPolicy', { version: 2, halted: false })).policy.halted, 0);
  assert.equal((await cmd(b, 'book', { ride })).status, 200);
});
test('case records are private, survive group deletion and require a non-party operator', async () => {
  const { cmd, host, a, b, ride, first, DB } = await group();
  const fields = { ride, member: first.me, category: 'Vehicle mismatch', detail: 'Private facts' };
  assert.equal((await cmd(a, 'report', fields)).status, 403);
  await cmd(a, 'book', { ride });
  const report = await cmd(a, 'report', fields);
  assert.equal(report.status, 201);
  assert.equal((await cmd(a, 'report', fields)).status, 409);
  for (const user of [a, b, host]) {
    assert.equal((await cmd(user, 'operations')).status, 403);
    assert(!JSON.stringify(await cmd(user, 'sync')).includes(fields.detail));
  }
  await cmd(a, 'withdraw', { ride });
  await cmd(host, 'close');
  assert.equal((await cmd(host, 'myReports')).reports.length, 0);
  assert.equal((await cmd(a, 'myReports')).reports[0].id, report.ref);
  const staff = token();
  for (const user of [host, a, staff])
    await DB.prepare('INSERT INTO safety_staff(actor) VALUES(?)')
      .bind((await cmd(user, 'myReports')).reference)
      .run();
  const action = { ref: report.ref, next: 'Reviewing' };
  for (const user of [host, a]) {
    assert.equal((await cmd(user, 'operations')).cases.length, 0);
    assert.equal((await cmd(user, 'handleCase', action)).status, 409);
  }
  const item = (await cmd(staff, 'operations')).cases[0];
  assert.equal(item.detail, fields.detail);
  assert(!item.reporter && !item.subject);
  assert.equal((await cmd(staff, 'handleCase', action)).cases[0].status, 'Reviewing');
  assert.equal((await cmd(staff, 'handleCase', action)).status, 409);
  assert.equal(
    (await cmd(staff, 'handleCase', { ...action, next: 'Closed', outcome: 'Insufficient information' })).cases
      .length,
    0,
  );
  assert.equal((await cmd(a, 'myReports')).reports[0].status, 'Closed');
});

test('a former passenger can report an encounter without regaining access. Restrictions require staff action', async () => {
  const { cmd, host, a, b, ride, first, DB } = await group();
  const staff = token();
  await DB.prepare('INSERT INTO safety_staff(actor) VALUES(?)')
    .bind((await cmd(staff, 'myReports')).reference)
    .run();
  const booking = await cmd(a, 'book', { ride });
  await cmd(a, 'withdraw', { ride });
  const stranger = await cmd(b, 'book', { ride });
  const past = (await cmd(a, 'sync')).rides[0];
  assert.deepEqual(
    past.contacts.map((x) => x.id),
    [first.me],
  );
  assert.equal(past.chat, undefined);
  assert.equal(past.passengers, undefined);
  assert.equal(past.ticket, undefined);
  assert.equal((await cmd(b, 'report', { ride, member: booking.me, category: 'Other' })).status, 403);
  assert.equal((await cmd(a, 'report', { ride, member: stranger.me, category: 'Other' })).status, 403);
  const { ref } = await cmd(a, 'report', { ride, member: first.me, category: 'Other' });
  assert.ok(ref);
  assert.equal((await cmd(a, 'book', { ride })).status, 200);
  await cmd(a, 'withdraw', { ride });
  await cmd(staff, 'handleCase', { ref, next: 'Reviewing' });
  const resolution = await cmd(staff, 'handleCase', { ref, next: 'Closed', outcome: 'Restrictions applied' });
  assert.equal(resolution.holds.length, 1);
  assert.equal((await cmd(a, 'book', { ride })).status, 409);
  assert.equal((await cmd(host, 'applyDriver', { ...vehicle, reviewer: stranger.me })).status, 409);
  assert.equal((await cmd(a, 'liftRestriction', { ref })).status, 403);
  assert.equal((await cmd(staff, 'liftRestriction', { ref })).holds.length, 0);
  assert.equal((await cmd(a, 'book', { ride })).status, 200);
});
test('old offers remain readable and cancellable without inheriting a driver check', async () => {
  const { cmd, host, a, b, ride, DB, room } = await group();
  await cmd(a, 'book', { ride });
  await DB.prepare(
    "UPDATE ride_groups SET payload=json_remove(payload,'$.rides[0].sample','$.rides[0].boarding') WHERE id=?",
  )
    .bind(room)
    .run();
  const old = (await cmd(a, 'sync')).rides[0];
  assert.equal(old.valid, false);
  assert.equal(old.booked, true);
  assert.equal((await cmd(b, 'book', { ride })).status, 409);
  assert.equal((await cmd(host, 'start', { ride, ...preflight })).status, 409);
  assert.equal((await cmd(a, 'withdraw', { ride })).status, 200);
  assert.equal((await cmd(host, 'cancel', { ride })).status, 200);
});
test('elapsed review deadlines block boarding even with a valid booking and unchanged group revision', async () => {
  const { cmd, host, a, b, DB, room } = await group();
  const application = await approve(cmd, a, host);
  const trip = (await cmd(a, 'publish', offer(application))).rides[1];
  const passenger = await cmd(b, 'book', { ride: trip.id });
  const ticket = passenger.rides[1].ticket;
  const now = Date.now();
  await DB.prepare("UPDATE ride_groups SET payload=json_set(payload,'$.people[1].driver.until',?) WHERE id=?")
    .bind(now - 1, room)
    .run();
  const changed = await cmd(b, 'sync', { rev: passenger.rev, sitePaused: false, asOf: now - 20 });
  assert.equal(changed.rides[1].valid, false);
  assert.equal(
    (
      await cmd(a, 'checkin', {
        ride: trip.id,
        member: passenger.me,
        ticket: ticket.token,
        code: ticket.code,
      })
    ).status,
    409,
  );
  assert.equal((await cmd(a, 'start', { ride: trip.id, ...preflight })).status, 409);
});

test('staff-only policy disables samples and peer approvals and checks enrolment at write time', async () => {
  const { DB, post, cmd, a, b, ride, host, first } = await group();
  const requester = await cmd(a, 'sync');
  const peer = (await cmd(b, 'sync')).me;
  await DB.prepare('UPDATE safety_policy SET strict_mode=1 WHERE singleton=1').bind().run();
  assert.equal((await post(a, 'create', { name: 'New', title: 'Strict', sample: true })).status, 409);
  assert.equal((await cmd(a, 'book', { ride })).status, 409);
  assert.equal((await cmd(a, 'applyDriver', { ...vehicle, reviewer: first.me })).status, 409);
  assert.equal((await cmd(a, 'applyDriver', { ...vehicle, reviewer: requester.me })).status, 403);
  const actor = (await cmd(b, 'myReports')).reference;
  await DB.prepare('INSERT INTO safety_staff(actor) VALUES(?)').bind(actor).run();
  const application = await approve(cmd, a, b);
  const approved = await cmd(a, 'publish', offer(application));
  assert.equal(approved.rides[1].staff, true);
  assert.equal(approved.rides[1].reviewer, peer);
  const newRide = approved.rides[1].id;
  await DB.prepare('DELETE FROM safety_staff WHERE actor=?').bind(actor).run();
  assert.equal((await cmd(host, 'book', { ride: newRide })).status, 409);
  await DB.prepare('INSERT INTO safety_staff(actor) VALUES(?)').bind(actor).run();
  assert.equal((await cmd(host, 'book', { ride: newRide })).status, 200);
});

const requestTrip = () => ({
  request: token(),
  from: 'Library',
  to: 'Airport',
  via1: 'South Gate',
  via2: 'Park',
  departure: after(15),
  publicStop: true,
  fare: 90,
  bags: 2,
  service: 'Airport',
});
test('public planning uses exact reference rates and caps split sizes without creating a group', async () => {
  const DB = database();
  const ask = async (fields) => {
    const res = await app.fetch(
      new Request('https://rides.test/api', {
        method: 'POST',
        headers: { 'x-carpool': '1', 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'estimate',
          service: 'City',
          metres: 12000,
          minutes: 30,
          split: 2,
          ...fields,
        }),
      }),
      { DB },
    );
    return { status: res.status, ...(await res.json()) };
  };
  const q = await ask({ total: 1 });
  assert.deepEqual(
    q.options.map((o) => o.total),
    [23500, 33000, 41500],
  );
  assert.equal(q.options[0].share, 11750);
  assert.ok(q.expires > Date.now() + 295000);
  assert.equal((await ask({ metres: 100, minutes: 1 })).options[0].total, 8000);
  assert.equal((await ask({ split: 5 })).options[0].name, 'XL');
  assert.equal((await ask({ service: 'Intercity' })).options[0].total, 325000);
  assert.equal((await ask({ service: 'Airport' })).options[0].total, 23500);
  for (const fields of [{ minutes: 0 }, { metres: 2.2 }, { split: 7 }, { service: 'Bike' }])
    assert.equal((await ask(fields)).status, 400);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM ride_groups').bind().first()).n, 0);
});
test('two approved drivers compete for one request. One driver and one reserved seat win', async () => {
  const { cmd, host, a, b, add } = await group();
  const rider = await add('Passenger');
  const apps = await Promise.all([approve(cmd, a, host), approve(cmd, b, host)]);
  const trip = requestTrip(),
    ask = await cmd(rider, 'requestRide', trip);
  assert.equal(ask.requests[0].status, 'waiting');
  assert.equal((await cmd(rider, 'requestRide', trip)).requests.length, 1);
  assert.equal((await cmd(host, 'takeRequest', trip)).status, 403);
  assert.equal((await cmd(rider, 'takeRequest', trip)).status, 403);
  assert.equal((await cmd(a, 'cancelRequest', trip)).status, 403);
  const take = (u, i) =>
    cmd(u, 'takeRequest', { ...trip, application: apps[i], fare: 1, from: 'Wrong', seats: 8 });
  const results = await Promise.all([take(a, 0), take(b, 1)]);
  assert.deepEqual(results.map((t) => t.status).sort(), [200, 409]);
  const i = results[0].status === 200 ? 0 : 1;
  const driver = [a, b][i],
    other = [a, b][1 - i];
  const view = await cmd(rider, 'sync'),
    r = view.rides[1];
  assert.equal(view.rides.length, 2);
  assert.equal(view.requests[0].status, 'matched');
  assert.equal(r.driver, results[i].me);
  assert.equal(r.from, 'Library');
  assert.deepEqual(r.stops, ['South Gate', 'Park']);
  assert.equal(r.bags, 2);
  assert.equal(r.fare, 90);
  assert.equal(r.available, 0);
  assert.equal(r.booked, true);
  assert.ok(r.ticket.code);
  assert.equal(results[i].rides[1].ticket, undefined);
  assert.equal((await cmd(driver, 'cancel', { ride: r.id })).status, 200);
  assert.equal((await cmd(rider, 'sync')).requests[0].status, 'waiting');
  assert.equal((await take(other, 1 - i)).status, 200);
  const match = (await cmd(rider, 'sync')).rides[2];
  assert.equal((await cmd(rider, 'withdraw', { ride: match.id })).rides[2].status, 'cancelled');
  assert.equal((await cmd(rider, 'sync')).requests[0].status, 'cancelled');
  assert.equal((await take(driver, i)).status, 409);
});
test('requests respect validation, pause, profile revocation and withdrawal', async () => {
  const { cmd, host, a, b } = await group();
  const app = await approve(cmd, a, host);
  const t = requestTrip();
  for (const change of [
    { publicStop: false },
    { bags: 7 },
    { via2: 'Library' },
    { departure: after(-5) },
    { fare: -1 },
    { service: 'Parcel' },
  ])
    assert.equal((await cmd(b, 'requestRide', { ...t, ...change })).status, 400);
  await cmd(b, 'requestRide', t);
  await cmd(host, 'pauseGroup', { paused: true });
  assert.equal((await cmd(a, 'takeRequest', { ...t, application: app })).status, 409);
  assert.equal((await cmd(b, 'leave')).status, 200);
  assert.equal((await cmd(a, 'sync')).requests.length, 0);
  await cmd(host, 'pauseGroup', { paused: false });
  assert.equal((await cmd(a, 'takeRequest', { ...t, application: app })).status, 409);
});
test('read-only trip status discloses no names, membership, chat, plate, links, stop notes or codes', async () => {
  const { cmd, host, a, b, ride, room } = await group();
  const booking = await cmd(a, 'book', { ride }),
    pin = booking.rides[0].ticket;
  const query = (token) => cmd(tokenUser, 'track', { room, token });
  const tokenUser = token();
  assert.equal((await cmd(b, 'makeLink', { ride })).status, 403);
  const share = (await cmd(a, 'makeLink', { ride })).rides[0].link;
  assert.equal((await cmd(host, 'sync')).rides[0].link, undefined);
  assert.equal((await cmd(b, 'sync')).rides[0].link, undefined);
  assert.equal((await cmd(b, 'atPickup', { ride })).status, 403);
  assert.equal((await cmd(a, 'atPickup', { ride })).status, 403);
  assert.equal((await cmd(host, 'atPickup', { ride })).status, 200);
  const publicData = await query(share);
  assert.ok(publicData.pickupAt);
  assert.deepEqual(Object.keys(publicData).sort(), [
    'departure',
    'from',
    'now',
    'pickupAt',
    'sample',
    'status',
    'to',
  ]);
  assert.equal((await cmd(a, 'revokeLink', { ride })).status, 200);
  assert.ok((await query(share)).error);
  const newLink = (await cmd(a, 'makeLink', { ride })).rides[0].link;
  assert.equal((await cmd(a, 'rate', { ride, stars: 5 })).status, 403);
  await cmd(host, 'checkin', { ride, ticket: pin.token, code: pin.code, member: booking.me });
  await cmd(host, 'start', { ride, ...preflight });
  assert.equal((await query(newLink)).status, 'running');
  await cmd(host, 'complete', { ride });
  assert.equal((await query(newLink)).status, 'completed');
  assert.equal((await cmd(a, 'sync')).rides[0].link, newLink);
  assert.equal((await cmd(a, 'revokeLink', { ride })).status, 200);
  assert.equal((await query(newLink)).status, 404);
  assert.equal((await cmd(a, 'makeLink', { ride })).status, 409);
  assert.equal((await cmd(host, 'rate', { ride, stars: 5 })).status, 403);
  assert.equal((await cmd(b, 'rate', { ride, stars: 5 })).status, 403);
  assert.equal((await cmd(a, 'rate', { ride, stars: 7 })).status, 400);
  assert.equal((await cmd(a, 'rate', { ride, stars: 5 })).rides[0].stars, 5);
  assert.equal((await cmd(a, 'rate', { ride, stars: 1 })).status, 409);
  assert.equal((await cmd(host, 'sync')).rides[0].stars, undefined);
});
test('sharing ends automatically on withdrawal or one hour after completion', async () => {
  const { cmd, host, a, ride, DB, room } = await group();
  await cmd(a, 'book', { ride });
  const share = (await cmd(a, 'makeLink', { ride })).rides[0].link;
  await cmd(a, 'withdraw', { ride });
  assert.equal((await cmd(host, 'track', { token: share })).status, 404);
  const latest = (await cmd(host, 'makeLink', { ride })).rides[0].link;
  await DB.prepare(
    "UPDATE ride_groups SET payload=json_set(payload,'$.rides[0].status','completed','$.rides[0].completed',?) WHERE id=?",
  )
    .bind(after(-61), room)
    .run();
  assert.equal((await cmd(host, 'track', { token: latest })).status, 404);
});

test('revoked approval cancels matched offer, invalidates status and reopens the request', async () => {
  const { cmd, host, a, b } = await group();
  const application = await approve(cmd, a, host);
  const t = requestTrip();
  await cmd(b, 'requestRide', t);
  const match = await cmd(a, 'takeRequest', { ...t, application });
  const ride = match.rides[1].id;
  const publicLink = (await cmd(b, 'makeLink', { ride })).rides[1].link;
  await cmd(host, 'reviewDriver', { member: match.me, application, decision: 'revoked' });
  const result = await cmd(b, 'sync');
  assert.equal(result.rides[1].status, 'cancelled');
  assert.equal(result.requests[0].status, 'waiting');
  assert.equal((await cmd(host, 'track', { token: publicLink })).status, 404);
  assert.equal((await cmd(a, 'takeRequest', { ...t, application })).status, 403);
});
