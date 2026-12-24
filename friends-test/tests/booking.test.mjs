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
        headers: {
          origin: 'https://rides.test',
          'x-ride-device': token(),
          'x-carpool': '1',
          'content-type': 'application/json',
        },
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

const vehicle = {
  boardingRule: 'park',
  unfitRule: 'cancel',
  vehicle: 'Blue Swift',
  tail: '4702',
  capacity: 2,
  consent: true,
};
const preflight = { fit: true, belts: true, route: true };
const checks = {
  permit: true,
  pollution: true,
  training: true,
  source: 'Physical originals',
  licenceEnd: Date.now() + 86400000,
  insuranceEnd: Date.now() + 86400000,
  registrationEnd: Date.now() + 86400000,
  pollutionEnd: Date.now() + 86400000,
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

async function checkedOffer() {
  const g = await group();
  const { cmd, host, a, b } = g,
    application = await approve(cmd, a, host);
  const trip = (
    await cmd(a, 'publish', { ...offer(application), fare: 95, from: 'Jaipur Junction', to: 'Hawa Mahal' })
  ).rides[1];
  const ride = trip.id;
  const booked = await cmd(b, 'book', { ride }),
    pin = booked.rides[1].ticket;
  async function start() {
    assert.equal(
      (await cmd(a, 'checkin', { ride, member: booked.me, code: pin.code, ticket: pin.token })).status,
      200,
    );
    assert.equal((await cmd(a, 'start', { ride, ...preflight })).status, 200);
  }
  return { ...g, ride, booked, application, start };
}
test('GPS is opt in, trip-scoped, recent and revocable, with no public coordinates', async () => {
  const { cmd, a, b, host, ride, start, room, DB, post } = await checkedOffer();
  const session = token(),
    args = { ride, session, consent: true },
    point = { ...args, lat: 26.9123, lon: 75.8158, at: Date.now(), accuracy: 7 };
  assert.equal((await cmd(a, 'gpsStart', args)).status, 409);
  await start();
  assert.equal((await cmd(a, 'gpsPoint', point)).status, 409);
  assert.equal((await cmd(b, 'gpsStart', args)).status, 403);
  assert.equal((await cmd(a, 'gpsStart', { ...args, consent: false })).status, 400);
  assert.equal((await cmd(a, 'gpsStart', args)).status, 200);
  assert.equal((await cmd(a, 'gpsPoint', { ...point, lat: -91 })).status, 422);
  assert.equal((await cmd(a, 'gpsPoint', { ...point, at: after(-4) })).status, 422);
  assert.equal((await cmd(a, 'gpsPoint', point)).status, 200);
  assert.equal((await cmd(b, 'gpsRead', { ride })).point.lat, point.lat);
  assert.equal((await cmd(host, 'gpsRead', { ride })).status, 403);
  assert.equal((await cmd(b, 'gpsStop', { ride })).status, 403);
  assert.equal((await post(a, 'gpsRead', { room, ride }, 'https://elsewhere.test')).status, 403);
  for (const who of [a, b, host])
    assert.doesNotMatch(JSON.stringify(await cmd(who, 'sync')), /26\.9123|beacon/);
  const link = (await cmd(b, 'makeLink', { ride })).rides[1].link;
  assert.doesNotMatch(JSON.stringify(await cmd(host, 'track', { token: link })), /26\.9123|gps|session/i);
  await DB.prepare(
    "UPDATE ride_groups SET payload=json_set(payload,'$.rides[1].beacon.point.at',?) WHERE id=?",
  )
    .bind(after(-1), room)
    .run();
  assert.equal((await cmd(b, 'gpsRead', { ride })).point, null);
  assert.equal((await cmd(a, 'gpsStop', args)).status, 200);
  assert.equal((await cmd(a, 'gpsPoint', point)).status, 409);
  assert.equal((await cmd(a, 'gpsStart', { ...args, session: token() })).status, 200);
  await cmd(a, 'complete', { ride });
  assert.equal((await cmd(b, 'gpsRead', { ride })).status, 409);
  assert.doesNotMatch(
    (await DB.prepare('SELECT payload FROM ride_groups WHERE id=?').bind(room).first()).payload,
    /beacon/,
  );
});
test('GPS meter rejects jumps and duplicate samples, reports distance without changing agreed fare', async () => {
  const { position, meterSummary } = await import('../worker/travel.js');
  const me = { id: token() },
    r = { driver: me.id, passengers: [token()], status: 'running', fare: 120, started: Date.now() };
  const session = token(),
    now = r.started;
  position(r, me, { session, action: 'gpsStart', consent: true }, now);
  const update = (n, lat) =>
    position(r, me, { session, action: 'gpsPoint', lat, lon: 75.81, accuracy: 5, at: now + n }, now + n);
  update(0, 26.912);
  assert.throws(() => update(0, 26.915));
  update(3000, 26.913);
  update(6000, 27.913);
  r.completed = now + 600000;
  assert.equal(meterSummary(r).metres, 111);
  assert.equal(r.fare, 120);
});
test('automatic prices are recomputed on the server, including stop order, expiry and party size', async () => {
  const { cmd, b } = await group(),
    q = { points: [0, 11, 2, 1], service: 'Airport', split: 2 };
  const result = await cmd(b, 'autoQuote', q);
  assert.ok(result.route.includes(11) && result.route.includes(2));
  const fields = {
    ...requestTrip(),
    pricing: 'auto',
    flight: 'AI 123',
    issued: result.issued,
    option: 'Economy',
    split: 2,
    from: 'Jaipur Junction',
    via1: 'Albert Hall Museum',
    via2: 'Hawa Mahal',
    to: 'Jaipur International Airport',
    fare: Math.round(result.options[0].share / 100),
  };
  assert.equal((await cmd(b, 'requestRide', { ...fields, issued: after(-6) })).status, 409);
  assert.equal((await cmd(b, 'requestRide', { ...fields, fare: 1 })).status, 409);
  assert.equal((await cmd(b, 'requestRide', { ...fields, via2: 'Unknown' })).status, 400);
  assert.equal((await cmd(b, 'requestRide', { ...fields, flight: 'unrecognised' })).status, 400);
  const ask = await cmd(b, 'requestRide', fields);
  assert.equal(ask.requests[0].flight, 'AI 123');
  assert.equal(ask.requests[0].metres, result.metres);
  assert.equal((await cmd(b, 'autoQuote', { ...q, points: [0, 1, 0] })).status, 400);
  assert.equal((await cmd(b, 'autoQuote', { ...q, split: 6 })).options.length, 1);
});
test('approval needs training, original records and current individual deadlines', async () => {
  const { cmd, a, host, first } = await group();
  const form = { ...vehicle, reviewer: first.me };
  assert.equal((await cmd(a, 'applyDriver', { ...form, boardingRule: 'moving' })).status, 400);
  const driver = await cmd(a, 'applyDriver', form);
  const req = { member: driver.me, application: driver.application.id, ...checks, until: after(240) };
  for (const bad of [
    { licenceEnd: 0 },
    { registrationEnd: null },
    { insuranceEnd: after(-1) },
    { pollution: false },
    { training: false },
    { source: 'Verified' },
    { permit: false },
  ])
    assert.equal((await cmd(host, 'reviewDriver', { ...req, ...bad })).status, 400);
  const soon = after(5);
  await cmd(host, 'reviewDriver', { ...req, insuranceEnd: soon });
  const active = await cmd(a, 'sync');
  assert.equal(active.application.until, soon);
  assert.equal((await cmd(a, 'publish', offer(driver.application.id))).status, 400);
});
test('UPI is opt-in, locked per trip and independently confirmed exactly once with a balanced ledger', async () => {
  const { cmd, host, a, b, ride, start, booked } = await checkedOffer();
  const ref = token(),
    form = { ride, handle: 'driver@example', consent: true },
    claim = { ride, payment: ref, tip: 20, amount: 11500, method: 'UPI', confirm: true, handle: form.handle };
  assert.equal((await cmd(a, 'payee', form)).status, 409);
  await start();
  await cmd(a, 'complete', { ride });
  assert.equal((await cmd(b, 'payClaim', claim)).status, 409);
  assert.equal((await cmd(b, 'payee', form)).status, 403);
  assert.equal((await cmd(a, 'payee', { ...form, handle: 'bad@bank&am=99' })).status, 400);
  assert.equal((await cmd(a, 'payee', form)).status, 200);
  assert.equal((await cmd(a, 'payee', { ...form, handle: 'other@bank' })).status, 409);
  assert.equal((await cmd(b, 'payClaim', { ...claim, amount: 100 })).status, 409);
  assert.equal((await cmd(host, 'payClaim', claim)).status, 403);
  assert.equal((await cmd(b, 'payClaim', { ...claim, method: 'Test wallet' })).status, 400);
  const row = await cmd(b, 'payClaim', claim);
  assert.equal(row.rides[1].payment.seat.status, 'pending');
  const decision = { ride, member: booked.me, payment: ref, confirm: true };
  assert.equal((await cmd(b, 'payReceive', decision)).status, 403);
  const both = await Promise.all([cmd(a, 'payReceive', decision), cmd(a, 'payReceive', decision)]);
  for (const d of both) {
    const record = d.rides[1].payment.seats[0];
    assert.equal(record.status, 'received');
    assert.equal(record.entries.length, 2);
    assert.equal(
      record.entries.reduce((n, t) => n + t.paise, 0),
      0,
    );
    assert.equal(record.tip, 2000);
  }
  assert.equal((await cmd(b, 'payClaim', { ...claim, payment: token() })).status, 409);
  assert.equal((await cmd(a, 'payDispute', decision)).status, 409);
  assert.equal((await cmd(host, 'sync')).rides[1].payment, undefined);
  assert.equal((await cmd(a, 'riderRate', { ...decision, stars: 4 })).status, 200);
  assert.equal((await cmd(b, 'sync')).rides[1].riderStars, 4);
});
test('cash disputes do not create a transfer or allow stale confirmation', async () => {
  const { cmd, a, b, ride, start, booked } = await checkedOffer();
  await start();
  await cmd(a, 'complete', { ride });
  const q = { ride, tip: 0, amount: 9500, method: 'Cash', payment: token(), confirm: true };
  await cmd(b, 'payClaim', q);
  const review = { ride, payment: q.payment, confirm: true, member: booked.me };
  const declined = await cmd(a, 'payDispute', review);
  assert.equal(declined.rides[1].payment.seats[0].entries, undefined);
  await cmd(b, 'payClaim', { ...q, payment: token() });
  assert.equal((await cmd(a, 'payReceive', review)).status, 409);
});
test('trusted alerts only reach named members and can be ended by the sender', async () => {
  const { cmd, a, b, host, first, ride } = await group();
  await cmd(a, 'book', { ride });
  const trusted = (await cmd(b, 'sync')).me;
  assert.equal((await cmd(a, 'contacts', { members: [trusted, trusted] })).status, 400);
  await cmd(a, 'contacts', { members: [trusted] });
  const alert = (await cmd(a, 'helpAlert', { ride, confirm: true })).alerts[0];
  assert.equal((await cmd(b, 'sync')).alerts[0].id, alert.id);
  assert.equal((await cmd(host, 'sync')).alerts.length, 0);
  assert.equal((await cmd(b, 'safeAgain', { alert: alert.id })).status, 409);
  await cmd(a, 'safeAgain', { alert: alert.id });
  assert.equal((await cmd(b, 'sync')).alerts.length, 0);
});
test('parcel pickup and delivery use distinct private codes with a lockout and receipt', async () => {
  const { cmd, a, b, host, ride, start, first, add } = await checkedOffer();
  const parcel = token(),
    q = { parcel, ride, recipient: first.me, category: 'Books', grams: 3000, value: 500, safe: true };
  assert.equal((await cmd(b, 'parcelSend', { ...q, grams: 100001 })).status, 400);
  assert.equal((await cmd(b, 'parcelSend', q)).status, 200);
  const other = await add('Observer');
  assert.equal((await cmd(other, 'sync')).parcels.length, 0);
  const accepted = await cmd(a, 'parcelAccept', { parcel, confirm: true, ride });
  assert.equal(accepted.parcels[0].code, undefined);
  const before = (await cmd(b, 'sync')).parcels[0];
  assert.equal((await cmd(host, 'sync')).parcels[0].code, undefined);
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await cmd(a, 'parcelVerify', {
          parcel,
          token: before.token,
          code: before.code === '111111' ? '222222' : '111111',
        })
      ).wrongParcel,
      true,
    );
  assert.equal(
    (await cmd(a, 'parcelVerify', { parcel, token: before.token, code: before.code })).status,
    409,
  );
  const pin = (await cmd(b, 'parcelReset', { parcel, token: before.token })).parcels[0];
  assert.equal(
    (await cmd(a, 'parcelVerify', { parcel, token: pin.token, code: pin.code })).parcels[0].phase,
    'In transit',
  );
  const drop = (await cmd(host, 'sync')).parcels[0];
  assert.notEqual(drop.code, pin.code);
  assert.equal((await cmd(b, 'sync')).parcels[0].code, undefined);
  assert.equal((await cmd(a, 'parcelVerify', { parcel, token: drop.token, code: drop.code })).status, 409);
  await start();
  assert.equal(
    (await cmd(a, 'parcelVerify', { parcel, token: drop.token, code: drop.code })).parcels[0].phase,
    'Delivered',
  );
  assert.equal((await cmd(host, 'sync')).parcels[0].code, undefined);
});
test('sample gateway is test-key gated and signed payment webhooks are idempotent', async () => {
  const { enabled, sandboxLink, sandboxWebhook } = await import('../worker/razorpay-test.js');
  const { createHmac } = await import('node:crypto');
  const { DB, room, ride, cmd, a, host } = await group();
  const state = await cmd(a, 'book', { ride }),
    pin = state.rides[0].ticket;
  await cmd(host, 'checkin', { ride, member: state.me, ticket: pin.token, code: pin.code });
  await cmd(host, 'start', { ride, ...preflight });
  await cmd(host, 'complete', { ride });
  assert.equal((await cmd(a, 'sandboxLink', { ride, tip: 10 })).status, 409);
  const env = { DB, RZP_TEST_ID: 'rzp_test_example', RZP_TEST_SECRET: token(), RZP_TEST_WEBHOOK: token() };
  assert(!enabled({ ...env, RZP_TEST_ID: 'rzp_live_example' }));
  const data = JSON.parse(
    (await DB.prepare('SELECT payload FROM ride_groups WHERE id=?').bind(room).first()).payload,
  );
  const record = await sandboxLink(
    env,
    data.rides[0],
    { id: state.me },
    { tip: 10 },
    Date.now(),
    async (url, opts) => {
      const req = JSON.parse(opts.body);
      assert.equal(req.notify.sms, false);
      assert.equal(req.notify.email, false);
      return Response.json({ ...req, id: 'plink_test', short_url: 'https://rzp.io/rzp/test' });
    },
  );
  await DB.prepare('UPDATE ride_groups SET payload=? WHERE id=?').bind(JSON.stringify(data), room).run();
  const body = JSON.stringify({
    event: 'payment_link.paid',
    payload: {
      payment_link: {
        entity: {
          reference_id: record.id,
          id: record.gateway,
          status: 'paid',
          currency: 'INR',
          amount_paid: 1000,
        },
      },
      payment: { entity: { captured: true, currency: 'INR', status: 'captured', amount: 1000 } },
    },
  });
  const hook = (secret) =>
    sandboxWebhook(
      new Request('https://rides.test/sandbox-webhook', {
        method: 'POST',
        headers: { 'x-razorpay-signature': createHmac('sha256', secret).update(body).digest('hex') },
        body,
      }),
      env,
    );
  await assert.rejects(hook('wrong'), /signature/);
  for (let n = 0; n < 2; n++) assert((await hook(env.RZP_TEST_WEBHOOK)).ok);
  const payment = (await cmd(a, 'sync')).rides[0].payment.seat;
  assert.equal(payment.status, 'simulated');
  assert.equal(payment.entries.length, 2);
});

test('private groups keep the short default and can opt into long reservations', async () => {
  const { post, host, first } = await group();
  assert.ok(first.expires <= after(7 * 1440));
  const long = await post(host, 'create', { title: 'Holiday', name: 'Driver', extended: true });
  assert.ok(long.expires > after(90 * 1440));
  assert.equal(
    (await post(host, 'requestRide', { ...requestTrip(), room: long.room, departure: after(89 * 1440) }))
      .status,
    200,
  );
  assert.equal(
    (await post(host, 'requestRide', { ...requestTrip(), room: long.room, departure: after(90 * 1440 + 5) }))
      .status,
    400,
  );
});
test('100 concurrent accept calls never double-match or double-reserve', async () => {
  const { cmd, a, b, host, add } = await group();
  const passenger = await add('P');
  const t = requestTrip();
  const appA = await approve(cmd, a, host),
    appB = await approve(cmd, b, host);
  await cmd(passenger, 'requestRide', t);
  const attempts = await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      cmd(i % 2 ? a : b, 'takeRequest', { ...t, application: i % 2 ? appA : appB }),
    ),
  );
  assert.equal(attempts.filter((x) => x.status === 200).length, 1);
  assert.equal(attempts.filter((x) => x.status === 409).length, 99);
  const v = await cmd(passenger, 'sync');
  assert.equal(v.rides.length, 2);
  assert.deepEqual(v.rides[1].passengers, [v.me]);
});

test('scheduled cleanup removes abandoned GPS fixes without touching a current session or trip', async () => {
  const { DB, room, ride } = await group();
  const now = Date.now();
  const fixture = {
    rides: [
      { id: ride, beacon: { since: now - 300000, point: { saved: now - 121000 } } },
      { beacon: { since: now - 190000 } },
      { id: 'live', beacon: { since: now - 300000, point: { saved: now - 5000 } } },
    ],
  };
  await DB.prepare('UPDATE ride_groups SET payload=? WHERE id=?').bind(JSON.stringify(fixture), room).run();
  const read = async () =>
    await DB.prepare('SELECT payload, revision FROM ride_groups WHERE id=?').bind(room).first();
  const before = await read();
  await app.scheduled({}, { DB });
  const after = await read();
  assert.deepEqual(JSON.parse(after.payload).rides, [{ id: ride }, {}, fixture.rides[2]]);
  assert.equal(after.revision, before.revision + 2);
  await app.scheduled({}, { DB });
  assert.deepEqual(await read(), after);
});
test('rate limit bindings return a retry time, use separate keys and omit plain IP addresses', async () => {
  const keys = [];
  const limit = async ({ key }) => {
    keys.push(key);
    return { success: false };
  };
  for (const [path, name] of [
    ['/api', 'TRIP_RATE'],
    ['/auth', 'AUTH_RATE'],
    ['/ready', 'TRIP_RATE'],
  ]) {
    const res = await app.fetch(
      new Request('https://rides.test' + path, { headers: { 'cf-connecting-ip': '192.0.2.42' } }),
      { [name]: { limit } },
    );
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '60');
  }
  assert.equal(new Set(keys).size, 3);
  for (const k of keys) assert.match(k, /^[a-f0-9]{64}$/);
});
test('private API requires origin even with a session, framing and GPS permissions are isolated', async () => {
  const { DB, host, room } = await group();
  const cookie = (await issueSession(DB, host)).split(';')[0];
  for (const action of ['sync', 'track', 'gpsRead', 'gpsStart', 'payee']) {
    const r = await app.fetch(
      new Request('https://rides.test/api', {
        method: 'POST',
        headers: { cookie, 'x-carpool': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ room, action }),
      }),
      { DB },
    );
    assert.equal(r.status, 403);
  }
  const page = await app.fetch(new Request('https://rides.test/'), { DB });
  assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.match(page.headers.get('permissions-policy'), /geolocation=\(self\)/);
  const map = await app.fetch(new Request('https://rides.test/street-map'), { DB });
  assert.match(map.headers.get('permissions-policy'), /geolocation=\(\)/);
  assert.match(map.headers.get('content-security-policy'), /sandbox allow-scripts/);
  assert.doesNotMatch(map.headers.get('content-security-policy'), /allow-same-origin|https:/);
  assert.doesNotMatch(await map.text(), /<script[^>]* src=/i);
});
