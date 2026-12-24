# Driver checks and incident response

This Worker serves a private friends pilot. The host reviews other drivers in the group. The host must select a different member to review their own application. Passkeys authenticate accounts. A person could hold two accounts. A check is an attestation by the named reviewer, with no government database lookup, biometric verification, insurance underwriting or criminal background search. Use fictional trips while testing.

## Test the workflow

1. Sign in on two separate accounts and use the private QR code to join one group. The optional fixed sample route is clearly marked as practice. It supports boarding immediately. The standalone demo stays offline and skips driver checks.
2. Open **Driver checks**, submit a vehicle colour and model, the final four plate digits and the number of belted passenger seats. Answer both safety questions. Older reviewers and drivers should repeat this check before posting new offers. Share no document scans, full numbers or home addresses. Check that the reviewer is someone you recognise.
3. On the other account open **Review**. Inspect physical originals or the records shown in DigiLocker or mParivahan. Check photo identity, the correct licence, registration, appropriate insurance, pollution certification, permit applicability, safety training and belted seats in person. Enter a separate deadline for each dated document. This self-reported inspection has no direct connection to those services. Decline if anything is uncertain. Set the deadline at or before the earliest document expiry. Approval ends no later than group expiry. A new application replaces the earlier check. Revoke to cancel that driver’s open offers. A trip already underway can still finish.
4. Offer a ride between public stops at least two hours before the group expires. Confirm time, car and route before booking. Only participants receive the plate suffix on the ride. For a checked trip, boarding opens 30 minutes before departure. Do not drive if there is too little time to complete the trip before group expiry.
5. At pickup, compare the person, car and plate in a safe public place. Each passenger shows their own six digits in person. Never send codes in chat. Use **Reset code** if the code was seen, a check-in was unexpected or five guesses failed. Withdrawing cancels that ticket. All current passengers must be checked in for the driver to confirm fitness, belts and route and start. Driver actions should be taken while parked.
6. Under **Trip safety** share a one-time summary with a trusted contact. No live location, boarding code, private note, passenger list or invitation is included automatically. Check the text for sensitive stop or nickname details. **I arrived** shares your confirmation with the trip. It does not notify an outside contact.
7. In immediate danger, contact local emergency services. The [India emergency number](https://www.112.gov.in/) link opens a phone dialler. A report or an arrival update does not summon help.

## Sharing a trip

**Trip details** can create a read-only link for a trusted contact. Anyone with a copy can see pickup, destination, the scheduled time, trip state and milestone times. Use public places and keep personal details out of the stop names. The status page omits intermediate stops, names, chat, vehicle details, the group invite, boarding codes and GPS. It refreshes every 15 seconds while visible. It does not summon help.

Each participant controls their own link. Use **Revoke link** in the trip details or the completed receipt. A cancelled ride stops sharing. Withdrawing a seat or leaving the group revokes that person's link. Access also ends when the group expires or closes, one hour after completion or one hour after scheduled departure for a trip that never started. Revocation cannot erase screenshots or data already viewed. Check the recipient before sending a link or a printed receipt.

Group members can see request notes, planned stops and trip details on the board. Include only what the group needs. Driver ratings are shown in aggregate and may be identifiable in a small group. Review each route and use the existing checks even for highly rated drivers.

## GPS, alerts and handoffs

- Driver sharing is voluntary and limited to running trips with a booked passenger. GPS is real even on a signed-in sample trip. It stops when hidden, manually stopped or finished. In a disconnection, clients hide fixes after 45 seconds and the server rejects inactive sessions after two minutes. The next sweep or a ride update removes abandoned data. The latest point is rounded to four decimal places, which can still identify a building. D1 backups can retain previous values. Keep locations away from homes. Only enable third-party map views if comfortable sending location information to external providers.
- An alert shows the sender, trip and time to selected members for up to an hour. They must have the group open and connected. There is no external contact, monitoring or automatic call. Use the phone dialler in an emergency. Resolve test alerts promptly.
- Never send parcel codes through chat. The sender confirms pickup, the recipient confirms delivery and the sender confirms any return. Keep access to the group until the handoff ends. Do not use the pilot as a courier service.
- The driver can share a UPI address only with their own passengers after a checked ride ends. Verify the recipient separately. Keep PINs, bank details, screenshots and identity documents out of chat. Use the practice methods to test without risking a real transfer. Member-confirmed receipts and exported records are personal records. Store them privately.

## Operator setup

No account becomes staff automatically. The database owner must verify each designated person independently and enrol a separate operator passkey account. On that account, open **Safety & help → My reports → Operator enrolment**. Compare its private 64-character lowercase hexadecimal reference directly with the owner. Never put a real reference in Git, screenshots or a group conversation. Use the D1 console for the database bound to `DB` on the intended Worker. Substitute only the verified reference.

```sql
INSERT INTO safety_staff(actor) VALUES ('<verified staff account reference>');
```

Refresh **My reports → Operator console**. Confirm access and have a second person verify an ordinary account is denied. Staff cannot read or act on a case through the console when they are its reporter or subject. Use separate staff accounts and multiple reviewers so conflicts can be handled. Database administrators retain direct access to underlying records. Restrict and audit that access separately.

The pilot defaults to friend review. Before requiring staff approval, assign independent reviewers, pause new trips and allow active ones to finish. The database owner can require staff review site-wide while keeping the site paused.

```sql
UPDATE safety_policy SET strict_mode=1, halted=1, version=version+1 WHERE singleton=1;
```

In this mode, uncheck the sample when creating groups. An enrolled reviewer must join the group and be selected for a fresh application. Existing friend approvals and samples cannot authorise travel. Cancel open offers before reapplying. Staff membership is checked in the database write for each approval, publication, booking, check-in and start. Use the console to resume only after the launch gates below are met. To remove staff access, pause first, revoke affected approvals and delete that staff reference.

```sql
DELETE FROM safety_staff WHERE actor='<verified staff account reference>';
```

## Incident procedure

- The host can pause their group under **Safety & help**. Operators can pause the entire site. Pauses preserve chat, cancellation, reporting, arrival confirmation and completion. They do not provide transport for stranded people.
- Monitor the queue directly. There is no external alert delivery. The queue shows the oldest 50 eligible open cases. Confirm circumstances independently before imposing restrictions. A reporter can check status in **My reports**. This app does not collect contact information for a callback.
- **Start review** records the reviewer and time. Closing records the decision, closer and time. **Restrictions applied** prevents the subject account from making offers, booking, applying, approving and departing for seven days. Existing reservations may block a departure. Coordinate safe cancellation. Lift a restriction under the case reference if necessary. Account restrictions cannot prevent creation of another identity.
- Case records include a ride ID, both pseudonymous account references, category, optional detail, decisions and timestamps. Group deletion leaves cases intact. Open cases remain until reviewed. Closed cases disappear from the reporting view after 30 days. Further submissions purge up to 25 expired cases at a time. Establish a scheduled retention process and an appropriate lawful retention policy before launch. The group activity list retains up to 100 check and pause events until group deletion. It is not a permanent audit log.
- Refresh older clients after deployment. Earlier offers remain readable and cancellable but must be reposted after review. Never roll back to a pre-safety serializer on a database containing new fields. Older versions could expose private ticket or former-member data. Pause traffic, test a forward repair or a sanitised restore in isolation, and verify the participant-only view before resuming.

## Before carrying real passengers

Keep the pilot restricted to testing. Independently confirm operating authority, applicable insurance, driver eligibility and route safety. Establish staffed escalation, secure contact and appeal channels, accessibility review, account recovery and review of retained data after deletion, documented data handling, abuse controls, incident drills, monitoring, capacity testing and restore exercises. Free quotas can interrupt service. Review [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and configure an out-of-band fallback. The Django service in the parent repository has its own launch gates. This deployment does not operate that service.
