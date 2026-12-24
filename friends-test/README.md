# RideMates

This is a small private-group pilot on Cloudflare Workers with shared D1 seat inventory. It runs independently of the Django service. Use fictional rides, nicknames and public meeting points. It supports in-person checks by a second account, private boarding codes and incident reports. There are no automatic government lookups, payments, live tracking or emergency dispatch. Read the [safety and operator guide](SAFETY.md) before testing.

## Plan a ride

Before signing in, enter two public places, choose City, Airport or Intercity and select **Estimate cost**. Supply the road distance and time, or use **Fill sample**. Try 12 km and 30 minutes with two people on a City trip. Economy should show ₹235 for the trip and ₹117.50 each. Expand each option to compare the distance, time and minimum charges. The calculator does not receive the stop names. Opening Google Maps sends the stops to Google.

**Use route in my group** keeps a draft in this tab for up to 15 minutes. Sign in, open a group and press **Use planned route**. Check the time and set your own proposed contribution before posting. Estimates do not set a booking price. **Forget route** removes the draft.

## Explore without a passkey

Choose **Try the demo** or open `/#demo`. The example group and rides exist only in the current tab. The demo skips driver review and boarding codes, never sends demo actions to the database and resets on refresh or exit. A demo booking does not reserve a real seat. The sign-in screen and private groups still use the site's original hostname. Existing passkeys may display the former name Carpool Together.

In a group, search for pickup, destination or driver and filter by day. **Bookable** hides full, conflicting, departed and already reserved trips. **Offer return** starts a new offer with the stops reversed. A calendar download records the departure as a local file with its stops and time. It has no invite or passenger data and does not sync later changes. Delete it if a ride is cancelled.

## Test on two phones

1. Open the live app in your phone’s primary browser. Choose **Create a passkey** and confirm using the device screen lock. Use **Sign in with a passkey** on later visits.
2. Give the group a name and choose your nickname. Keep the sample ride selected to test three available seats.
3. Choose **Invite friends** and show the QR code. On another phone, scan it with the camera and open the link. Hosts can save a PNG for private sharing. Guests can also paste the complete invite via the QR button. Each friend creates their own passkey once or signs in with an existing one. The link stays in place through sign-in.
4. Join, book one seat, then check the first phone for the updated count. Try cancelling, booking again and sending a message.
5. **Replace QR code and link** invalidates old links and saved images. It preserves group memberships. **Close group** removes rides and messages once no active rides or open bookings remain. Incident reports are retained separately.
6. Open **Driver checks** for custom rides. A second person reviews your vehicle and original documents. Use **Boarding** to check in passengers and confirm the pre-departure checklist. See [SAFETY.md](SAFETY.md) for the full two-phone test and the optional staff-only policy.

## Test a passenger request

1. In the demo, open **Requests**, then **Review & accept** on the airport request. **Accept & reserve** creates a trip in **My rides** and reserves one seat. Try **History** to rate a completed practice ride.
2. In a private test group, have one member complete the driver check. From the other account choose **Request seat**, add up to two stops, enter a time about 15 minutes ahead and confirm the public meeting points. Airport requests also allow a bag count. Only members see the request.
3. The approved driver can accept on the **Requests** tab. If two drivers accept at once, only one trip is stored. A driver cancellation before departure reopens the request. A passenger cancellation ends the match.
4. Open **Trip details** to generate a revocable status link. Test it in a private window. Mark pickup, check boarding codes and start the trip while parked. Finish the test and open the receipt in **History** to print, rate as the passenger or request the route again.
5. Check that a revoked link stops working on the next refresh. Never send a QR invitation as a tracking link. See [sharing precautions](SAFETY.md#sharing-a-trip).

See [design decisions](DECISIONS.md) and [pilot limits](KNOWN_LIMITATIONS.md) for the scope of this release.

## Access and privacy

The welcome page is public. Only a signed-in visitor with a current invite can join a group. A forwarded link or screenshot also grants the ability to join. The QR code is rendered locally with no external QR service. Only hosts see the invite panel. Membership is checked server-side. Chat is limited to current participants who were present when each message was sent.

Sign-in uses SimpleWebAuthn. Device verification and discoverable credentials are required. The device handles the screen lock. D1 stores a credential ID, public key, account identifier, signature counter and registration time. No phone PIN or biometric data is collected. A single-use challenge expires in three minutes. The session uses a Secure, HttpOnly cookie for up to seven days. Signing out invalidates the session. The app does not trust browser-provided identity headers.

Use the same synced passkey on another device to keep your groups. Credentials belong to the exact hostname. There is no account recovery if a passkey is lost. Moving to another domain requires a migration plan or fresh accounts and groups. The previous pilot remains separate, including its invitation URLs.

Groups become inaccessible after seven days. Expired groups are purged in batches when fresh groups are created. Expiring a group does not delete its members’ passkey accounts. Group limits are 30 members and 60 rides. An account can host up to eight active groups. The pilot has a 500-group cap and keeps the last 40 messages per ride. A conditional revision check and retries prevent conflicting seat updates. While visible, the board polls every eight seconds.

## Build and verify

Use Node.js 24 from this directory. The SQLite and workerd tests use disposable databases and simulated passkeys.

```sh
npm ci
bash scripts/build.sh
npm run dev
```

The preview uses localhost and in-memory D1. Use a fresh browser profile for test credentials. The local database resets on restart.

## Deploy

Deploy the built `dist/worker.mjs` as an ES module to the Cloudflare Worker. Set the compatibility date to 2026-12-24 and bind a D1 database under the name `DB`. On an empty database, apply the SQL files under `drizzle/` once in numeric order. When upgrading from v2, apply only the additive `drizzle/0002_safety.sql` before switching traffic. The v3 to v4 update has no schema changes. Preserve the database and hostname. Follow the [rollback precautions](SAFETY.md#incident-procedure). Enable the public workers.dev route and leave preview URLs off. No third-party login service, API key, paid plan or email account is needed. GitHub changes do not automatically publish.

The worker bundles the DM Sans font, its license at `/font-license.txt`, the adapted QRCode encoder from qrcode-terminal 0.12.0 with its notices in `/ui.js`, and the SimpleWebAuthn client served at `/passkeys.js`.

