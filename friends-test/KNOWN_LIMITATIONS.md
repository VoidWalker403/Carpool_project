# Release 5 readiness

Use the hosted app for private trials with friends. It preserves the passkey and QR group model. The Jaipur marketplace brief describes a broader commercial service. These are the remaining differences and release gates.

| Area | What works in this pilot | What remains for a commercial launch |
| --- | --- | --- |
| 1. Accounts and data | Passkeys, revocable sessions, D1, activity export and account removal | SMS onboarding, assisted recovery, independent privacy and retention review and a tested restore plan |
| 2. Public experience | Responsive planner, demo and private invitation screens | Full bilingual public catalog, business and operator pages and complete accessibility review |
| 3. Maps and pricing | Approximate routes between 33 stops, manual fallback, route preview and five-minute estimates | Licensed routing, traffic, arbitrary addresses, validated tariffs, multiple vehicle categories, tolls, taxes, wait charges and cancellation rules |
| 4. Live trips | Manual matching, private boarding, opt-in driver GPS, chat and revocable public status | Proximity dispatch, reliable background updates, driver duty limits, timed offers and a full fleet simulator |
| 5. Money | Direct UPI QR, cash confirmation, disputes, tips, balanced member entries, CSV and local payment simulation | Connected and approved gateway, bank reconciliation, refunds, real wallet, settlement, commission and tax accounting. The optional test adapter has only been exercised with fixtures |
| 6. Services | Up to 90 days of planning, airport details, intercity estimates and three-person practice parcel handoff with return | Scheduled dispatch and reminders, airline updates, multi-day fare rules, insured delivery and protected proof photos |
| 7. Safety and operations | Trained applicant quiz, assigned account review, expiring checks, incident queue, pause controls and selected-friend alerts | Independent KYC and background checks, staffed emergency and appeal channels, police integration, finance roles and audited city configuration |
| 8. Quality | Mobile browser tests, functional concurrency tests, restricted origins, rate limits and health checks | Full Hindi interface, 500-driver capacity and latency checks under production conditions, backup drills, external security testing, incident monitoring and formal operating approval |

## Testing boundaries

- Use fictional trips, sample details and public meeting points. A reviewer can have multiple accounts. Verification relies on a human inspection. See [the safety guide](SAFETY.md).
- Group members can see itinerary information. Keep sensitive details out of shared fields. The passkey, invite and status links have different purposes. Rotate leaked invitations and revoke leaked status links. Saved copies cannot be recalled.
- Groups last 7 or 91 days. Allow room to finish before expiry. Limits include 30 members, 60 rides, 50 parcels and 80 requests per group with at most four waiting per rider. Group closure removes its history. Safety cases follow their own retention rules.
- The board polls only while visible. GPS depends on permission, accuracy, device and network. The marker can lag. Optional external map tiles can fail. They are unnecessary for viewing coordinates. Mapping and fare examples must not be used for navigation or as regulated tariffs.
- A public status link never includes live GPS. A help alert does not summon help. Call emergency services directly.
- Hosting quotas, shared network rate limits and database contention can interrupt the pilot. There is no uptime guarantee. Test checkout never moves money. Direct UPI in a banking app can move real money. RideMates cannot reverse a transfer or certify a bank credit.

