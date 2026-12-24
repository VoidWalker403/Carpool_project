# RideMates v4 design decisions

This release adapts the Jaipur ride-hailing brief to the existing private carpool. Members decide who drives. An account cannot see other groups' demand or accept public jobs.

## Booking and safety

- Preserve the Worker hostname, passkeys, D1 binding, QR flow and v3 data. New fields have defaults for existing groups. Times use UTC epochs and the viewer's device time zone for display and input.
- One accepted request creates a one-seat trip. Publish, seat checks and request state commit together under a revision check with retries. The server rechecks the policy, driver application and participants. The client cannot replace the rider's itinerary or contribution when accepting.
- Reopen a matched request on pre-departure driver cancellation or review revocation. Never rematch a passenger who withdrew. Existing multi-seat offers remain available.
- One private status token per participant per trip. Only the token owner receives the token in group responses. Shared pages receive a short list of permitted fields. No live coordinates are collected.
- Passkeys authenticate the account. A separate boarding code checks each seat. A second member reviews driver documents in person. See [the operator guide](SAFETY.md) for the stricter staff-only option.

## Cost comparison

The public calculator uses distance, duration, trip type and party size. Its illustrative tables live in `worker/rides.js`. It calculates in paise, rounds the total to the nearest rupee, then divides and rounds each share to paise. Rounding individual shares can produce a few paise of difference. The comparison lasts five minutes and never authorises a transaction.

City and Airport use the same example rates. Intercity uses a one-day minimum of 250 km. Only options with enough passenger capacity are displayed. The passenger proposes a contribution independently in whole rupees to preserve the existing booking schema. A receipt records this agreement.

The planner works without a maps API key. Opening directions sends the route to Google Maps only on request. No external service receives the route for the estimate.
