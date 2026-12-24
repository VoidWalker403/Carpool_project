// This concurrency test runs entirely in memory. It never sends requests to a live service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueSession } from '../worker/auth.js';
import app from '../worker/index.js';
import { database } from '../scripts/local-db.mjs';

test('500 distinct driver sessions compete for 100 simultaneous requests in 100 groups', async () => {
  const DB = database(),
    origin = 'https://rides.test';
  const makeId = () => crypto.randomUUID().replaceAll('-', '');
  const session = async () => {
    const cookie = (await issueSession(DB, makeId())).split(';')[0];
    return async (action, fields = {}, expected = [200]) => {
      const response = await app.fetch(
        new Request(origin + '/api', {
          method: 'POST',
          headers: { cookie, origin, 'content-type': 'application/json', 'x-carpool': '1' },
          body: JSON.stringify({ action, ...fields }),
        }),
        { DB },
      );
      const data = await response.json();
      assert.ok(
        expected.includes(response.status),
        action + ' ' + response.status + ' ' + (data.error || ''),
      );
      return { ...data, status: response.status };
    };
  };
  const until = Date.now() + 86400000;
  const clients = [];
  for (let j = 0; j < 100; j++) {
    const passenger = await session();
    const { room, invite, me } = await passenger('create', { name: 'Passenger', title: 'Group ' + j }, [201]);
    const drivers = [];
    for (let i = 0; i < 5; i++) {
      const call = await session();
      const { me: member } = await call('join', { invite, name: 'Driver ' + i });
      const { application } = await call('applyDriver', {
        room,
        reviewer: me,
        vehicle: 'Blue test car',
        tail: '1000',
        capacity: 3,
        consent: true,
        boardingRule: 'park',
        unfitRule: 'cancel',
      });
      await passenger('reviewDriver', {
        room,
        member,
        application: application.id,
        until,
        decision: 'approved',
        photo: true,
        source: 'Physical originals',
        licence: true,
        registration: true,
        insurance: true,
        seats: true,
        permit: true,
        pollution: true,
        training: true,
        licenceEnd: until,
        registrationEnd: until,
        insuranceEnd: until,
        pollutionEnd: until,
      });
      drivers.push({ call, application: application.id });
    }
    clients.push({ passenger, room, request: makeId(), drivers });
  }
  await Promise.all(
    clients.map(({ passenger, room, request }) =>
      passenger('requestRide', {
        room,
        request,
        from: 'Jaipur Junction',
        to: 'Hawa Mahal',
        service: 'City',
        departure: Date.now() + 900000,
        fare: 60,
        publicStop: true,
      }),
    ),
  );
  const fleet = clients.flatMap(({ room, request, drivers }) =>
    drivers.map((driver) => ({ ...driver, room, request })),
  );
  const outcomes = await Promise.all(
    fleet.map(({ call, room, request, application }) =>
      call('takeRequest', { room, request, application, publicStop: true }, [200, 409]),
    ),
  );
  assert.equal(outcomes.filter((x) => x.status === 200).length, 100);
  const ids = new Set();
  for (const { room, passenger } of clients) {
    const result = await passenger('sync', { room });
    assert.equal(result.rides.length, 1);
    assert.deepEqual(result.rides[0].passengers, [result.me]);
    assert.equal(result.rides[0].booked, true);
    ids.add(result.rides[0].id);
  }
  assert.equal(ids.size, 100);
});
