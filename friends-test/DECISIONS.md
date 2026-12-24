# RideMates v5 design decisions

This release adapts the Jaipur ride-hailing brief to the existing private carpool. Members decide who drives. An account cannot see other groups' demand or accept public jobs.

## Booking and safety

- Preserve the Worker hostname, passkeys, D1 binding, QR flow and v3/v4 data. New fields have defaults for existing groups. Times use UTC epochs and the viewer's device time zone for display and input.
- One accepted request creates a one-seat trip. Publish, seat checks and request state commit together under a revision check with retries. The server rechecks the policy, driver application and participants. The client cannot replace the rider's itinerary or contribution when accepting.
- Reopen a matched request on pre-departure driver cancellation or review revocation. Never rematch a passenger who withdrew. Existing multi-seat offers remain available.
- One private status token per participant per trip. Only the token owner receives the token in group responses. Shared pages receive a short list of permitted fields. A separate same-origin endpoint releases the latest GPS fix only to booked participants during the trip. The public status token cannot access it.
- Passkeys authenticate the account. A separate boarding code checks each seat. A second member reviews driver documents in person. See [the operator guide](SAFETY.md) for the stricter staff-only option.

## Cost comparison

The public calculator uses distance, duration, trip type and party size. Its illustrative tables live in `worker/rides.js`. It calculates in paise, rounds the total to the nearest rupee, then divides and rounds each share to paise. Rounding individual shares can produce a few paise of difference. The comparison lasts five minutes and never authorises a transaction.

City and Airport use the same example rates. Intercity uses a one-day minimum of 250 km. Only options with enough passenger capacity are displayed. Members can fill a server-recalculated estimate or propose a custom whole-rupee amount. The GPS meter is informational and never reprices a booking. A receipt records this agreement.

The planner works without a maps API key. Opening directions sends the route to Google Maps only on request. No external service receives the route for the estimate.

## Pilot boundaries

- A weighted graph of public landmarks supplies approximate time and distance for up to four ordered points. Unknown routes use explicit distance and time. A schematic works without a tile service. The optional street map runs in a sandbox without access to passkeys, app storage or device location permissions. The app sends map coordinates to this frame only on request. The frame runs local code and loads only the visible OpenStreetMap raster tiles with normal browser caching and an origin-only referrer. It keeps the location overlay available when images fail. Follow the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) for light user-driven pilot traffic. Arrange separate tile hosting before scaling.
- Board polling and a separate three-second position poll keep the app usable on the existing Worker and D1 setup. Hiding the page ends sharing. We deliberately omit idle tracking, route replay and queued offline coordinates. Measured distance omits gaps and noisy jumps.
- The server checks trip ownership and calculates payment amounts in paise from the agreed share and tip. Repeated acknowledgements cannot create a second posting. A received or simulated amount has matching debit and credit entries. Simulated entries never contribute to received income. The app takes no commission and holds no funds.
- Document checks record the reviewer, source, outcomes and deadlines. No scan or full document identifier is required. Passkeys, user verification on the device and a private invite preserve existing groups. No published test login can join a private group.
