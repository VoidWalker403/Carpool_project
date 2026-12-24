// Optional hosted sandbox. Only rzp_test_ keys are allowed. Webhook signatures
// cover the raw request body. No account, address, group or trip leaves the app.
import { id, insist, key } from './rides.js';
import { postPair } from './travel.js';
import { bodyText } from './auth.js';
export function enabled(env) {
  return Boolean(
    /^rzp_test_[A-Za-z0-9]+$/.test(env.RZP_TEST_ID) && env.RZP_TEST_SECRET && env.RZP_TEST_WEBHOOK,
  );
}
export async function sandboxLink(env, r, me, q, now, send = fetch) {
  insist(enabled(env), 'Test gateway is not configured.', 409);
  insist(
    r?.sample && r.status === 'completed' && r.passengers.includes(me.id),
    'Choose your own completed sample trip.',
    403,
  );
  const previous = r.payments?.[me.id];
  insist(!previous || previous.status === 'checkout', 'Already settled.', 409);
  if (previous && previous.until > now) return previous;
  insist(
    Number.isInteger(q.tip) && q.tip >= 1 && q.tip <= 1000,
    'Choose a simulated tip between ₹1 and ₹1,000.',
  );
  const amount = (r.fare + q.tip) * 100;
  const reference = id(),
    until = now + 30 * 60000;
  const response = await send('https://api.razorpay.com/v1/payment_links/', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      Authorization: 'Basic ' + btoa(env.RZP_TEST_ID + ':' + env.RZP_TEST_SECRET),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      currency: 'INR',
      amount,
      reference_id: reference,
      description: 'RideMates practice only',
      accept_partial: false,
      notify: { sms: false, email: false },
      reminder_enable: false,
      expire_by: Math.floor(until / 1000),
    }),
  });
  insist(response.ok, 'Could not open a test payment.', 502);
  const data = await response.json();
  insist(
    data.reference_id === reference &&
      data.amount === amount &&
      data.currency === 'INR' &&
      /^plink_[a-zA-Z0-9]+$/.test(data.id) &&
      /^https:\/\/rzp\.io\/[a-zA-Z0-9_/-]+$/.test(data.short_url),
    'Unexpected sandbox response.',
    502,
  );
  const p = {
    id: reference,
    gateway: data.id,
    url: data.short_url,
    amount,
    tip: q.tip * 100,
    method: 'Razorpay test',
    status: 'checkout',
    at: now,
    until,
  };
  (r.payments ??= {})[me.id] = p;
  return p;
}
export async function sandboxWebhook(req, env) {
  insist(enabled(env) && req.method === 'POST', 'Unavailable.', 404);
  const sig = req.headers.get('x-razorpay-signature') || '';
  insist(/^[a-f0-9]{64}$/i.test(sig), 'Invalid signature.', 403);
  const raw = await bodyText(req, 32768);
  insist(raw, 'Missing body.');
  const bytes = new TextEncoder();
  const k = await crypto.subtle.importKey(
    'raw',
    bytes.encode(env.RZP_TEST_WEBHOOK),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const signature = Uint8Array.from(sig.match(/../g), (x) => parseInt(x, 16));
  insist(await crypto.subtle.verify('HMAC', k, signature, bytes.encode(raw)), 'Invalid signature.', 403);
  const event = JSON.parse(raw);
  if (event.event !== 'payment_link.paid') return { ignored: true };
  const link = event.payload?.payment_link?.entity,
    pay = event.payload?.payment?.entity;
  insist(
    key(link?.reference_id) &&
      link.status === 'paid' &&
      pay?.status === 'captured' &&
      pay.captured === true &&
      link.currency === 'INR' &&
      pay.currency === 'INR' &&
      pay.amount === link.amount_paid,
    'Invalid settlement.',
    409,
  );
  const db = env.DB;
  for (let retry = 0; retry < 4; retry++) {
    const row = await db
      .prepare(
        'SELECT id,payload,revision FROM ride_groups WHERE expires_at>? AND instr(payload,?)>0 LIMIT 1',
      )
      .bind(Date.now(), link.reference_id)
      .first();
    if (!row) return { ignored: true };
    const g = JSON.parse(row.payload);
    for (const r of g.rides.filter((r) => r.sample && r.status === 'completed')) {
      const item = Object.entries(r.payments ?? {}).find(
        ([, p]) => p.id === link.reference_id && p.gateway === link.id,
      );
      if (!item) continue;
      const [member, p] = item;
      insist(p.amount === link.amount_paid && r.passengers.includes(member), 'Payment mismatch.', 409);
      if (p.status === 'simulated') return { ok: true };
      insist(p.status === 'checkout', 'Payment is unavailable.', 409);
      postPair(p, r, member, Date.now(), true);
      delete p.url;
      const result = await db
        .prepare(
          'UPDATE ride_groups SET payload=?,revision=revision+1 WHERE id=? AND revision=? AND expires_at>?',
        )
        .bind(JSON.stringify(g), row.id, row.revision, Date.now())
        .run();
      if (result.meta.changes) return { ok: true };
    }
  }
  return { ignored: true };
}
