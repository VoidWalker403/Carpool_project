// Worker rate limit counters live at the edge. D1 does not receive IPs.
export async function limitRequest(req, env, path) {
  if (!['/api', '/auth', '/ready'].includes(path)) return;
  const bucket = path === '/auth' ? env.AUTH_RATE : env.TRIP_RATE;
  if (!bucket) return;
  const source = req.headers.get('CF-Connecting-IP');
  if (!source) return;
  const input = new TextEncoder().encode(
    'ridemates:' + path + ':' + Math.floor(Date.now() / 600000) + ':' + source,
  );
  const hash = await crypto.subtle.digest('SHA-256', input);
  const key = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  const allowed = await bucket.limit({ key });
  if (!allowed.success)
    return Response.json(
      { error: 'Please wait a minute before trying again.' },
      { status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
}
// JSON paths are derived from integer array indexes in this query. Do not
// load, log or rewrite coordinates in JS. The update uses the current payload,
// so a fresh location or trip change cannot be overwritten by maintenance.
export async function clearExpired(db, now) {
  const res = await db
    .prepare(
      `UPDATE ride_groups AS room SET payload=json_remove(payload,(
   SELECT '$.rides[' || trip.key || '].beacon' FROM json_each(room.payload,'$.rides') trip
    WHERE json_type(trip.value,'$.beacon')='object'
      AND coalesce(json_extract(trip.value,'$.beacon.point.saved'),json_extract(trip.value,'$.beacon.since'),0)<? LIMIT 1
   )),revision=revision+1
   WHERE instr(payload,'"beacon":')>0 AND EXISTS(
     SELECT 1 FROM json_each(room.payload,'$.rides') trip
     WHERE json_type(trip.value,'$.beacon')='object'
     AND coalesce(json_extract(trip.value,'$.beacon.point.saved'),json_extract(trip.value,'$.beacon.since'),0)<?)`,
    )
    .bind(now - 120000, now - 120000)
    .run();
  return res.meta.changes;
}
