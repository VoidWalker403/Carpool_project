# Operator runbook and launch checks

**Release boundary.** This repository contains a staging candidate for scheduled, invitation-only carpooling. Opening bookings is an operator decision. Passing automated checks does not confirm driver eligibility, route safety, legal approval, insurance coverage, service capacity or staff availability. Keep online collection disabled for passenger service.

## Configure the service

Use separate staging and production databases, Redis namespaces, mail credentials and signing keys. Use a secret manager. The application reads environment variables. The sample `.env` file only supplies a password to local Compose.

| Setting | Deployment value |
|---|---|
| `DJANGO_DEBUG` | `0` |
| `DJANGO_SECRET_KEY` | New random secret with at least 50 characters. Treat the old value in repository history as compromised. Rotate it on every affected installation, invalidate old sessions and tokens, and audit other credentials. Never add the old value as a fallback. |
| `DJANGO_ALLOWED_HOSTS` and `CARPOOL_ORIGIN` | Explicit comma-separated hostnames and one matching HTTPS origin without path, query or credentials. The origin builds links in outgoing mail. |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | Leave empty for same-origin operation. Only add reviewed HTTPS origins when needed. |
| `DJANGO_TIME_ZONE` | Service timezone, default `Asia/Kolkata`. Test local clock and daylight changes if altered. |
| `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Private PostgreSQL. Give normal application connections only the access required by the app. Use a controlled migration role for schema changes. |
| `POSTGRES_SSLMODE` | `verify-full` for launch. Mount the provider CA where libpq expects it or set `PGSSLROOTCERT`. |
| `REDIS_URL` | Private authenticated Redis shared by workers and web, with TLS and server verification. Use an isolated database for throttles and health keys. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | STARTTLS relay, default port 587. Test delivery and bounces with controlled recipients. |
| `CARPOOL_SUPPORT_EMAIL` | Staffed operator mailbox. Visible in the site footer and used for safety case alerts. Use a role address. |
| `CARPOOL_INR_PER_KM` | Leave at `0` until cost-sharing terms have been approved. The configured value is a quote rate, independent of online payment processing. |
| `DJANGO_TRUST_PROXY_HTTPS` | Set to `1` only if the app can be reached exclusively through a trusted TLS proxy that removes client forwarding headers and sets `X-Forwarded-Proto`. |
| `HSTS_SUBDOMAINS`, `HSTS_PRELOAD` | Off by default. Review the entire domain before enabling either. Production sends one-year HSTS for the app host. Document any deployment check warnings. |

Terminate HTTPS at the trusted ingress. Restrict admin access, limit request sizes and throttle authentication, invitations, recovery, messaging and API traffic there. The application uses the peer address for login limits. Check that clients behind one proxy are not collectively locked out. Redact cookies, Authorization, request bodies, query strings, referrers and token-bearing paths such as `/join/`, `/reset/` and `/shared/` in all logs and tracing. Disable third-party session capture. Protect database backups and TOTP secrets.

## Deploy and rehearse migration

1. Review the deployment commit and its CI run. Pause new bookings, drain active trips safely, stop writes and workers, and take a verified snapshot. Test in an isolated restore first. For an existing service, inspect the existing Service Status record because its previous state is retained.
2. Review legacy duplicate offers, invalid routes, unscheduled departures and requests, unverified accounts, historical `RideOffer` and `LiveLocation` data, and retention obligations. Resolve inconsistencies with the operator. Never import the development seed into production. A blank PostgreSQL database does not transfer data from SQLite.
3. Compare any existing `core_servicestatus` table to `core/0001_initial` before considering a narrowly reviewed `--fake-initial` migration. The original project had no core migration. Rehearse the actual schema and data migration. Compare counts, foreign keys and sample bookings before accepting it.
4. Build the Dockerfile. Run the following once for each release in the configured environment.

```sh
python manage.py check --deploy
python manage.py migrate --plan
python manage.py migrate --noinput
python manage.py migrate --check
python manage.py collectstatic --noinput
```

5. Start the web container using its default command. It collects static files and launches Gunicorn as a non-root user. Start **one** supervised worker from the same image with `python manage.py run_worker`. Alternatively schedule `python manage.py process_trips` each minute with overlapping invocations disabled. Do not run both. `run_worker --once` runs one cycle for diagnostics and may send mail or change due records.
6. Verify `/health/` for a database round trip and `/ready/` for schema access, PostgreSQL and Redis. Neither checks SMTP, worker freshness or operational approval. Verify signed-in pages, static assets, CSRF, secure cookies, HTTPS redirects and logout through the actual proxy.

## Onboard operators, members and routes

Use a private, interactive terminal without recording. Run `python manage.py createsuperuser` and then `python manage.py enroll_admin USERNAME`. Enter the setup key into the operator's authenticator and verify the current code. Use the next code at `/admin/`. Enroll each active staff account. Grant least privilege and document recovery for lost devices. Use distinct staff and rider accounts. The `/operations/` overview requires staff OTP plus view access to trips, trip reports and contributions. Admin actions have additional permissions.

Create an Invitation with a single role and mailbox in admin. Select **Issue or resend a 48-hour invitation** to send a signed single-use link. Resending supersedes the previous link. Confirm invite expiration, revocation and password reset with a controlled inbox. Public signup is closed in production. Non-staff users must have a matching verified email. Legacy social-only members with exactly one matching verified account can set a password through `/recover/`. Verify other legacy identities independently. This release does not expose Google sign-in.

Drivers submit their vehicle from Account. An operator checks identity, eligibility, licence, insurance, registration, seating and applicable requirements outside the application. Record the decision in Driver approvals. A vehicle change clears approval and is blocked during open trips. Never store identity document scans in free-text fields. Document rechecks, revocation, appeals and how stranded passengers will be helped.

Prepare an operator-reviewed UTF-8 CSV with this exact header.

```csv
source,destination,source_lat,source_lng,destination_lat,destination_lng,distance_m,travel_seconds,reviewed
```

Use a separate row for each permitted direction. Supply exact stop names, decimal coordinates, positive integer metres up to 1,000,000 and seconds up to 28,800. The final field must be `yes`. Verify legal stopping locations, accessibility, actual travel times and route permissions in the field. Do not infer the reverse direction. Use up to 10,000 rows per file.

```sh
python manage.py import_roads /secure/roads.csv
python manage.py import_roads /secure/roads.csv --apply
python manage.py pilot_check
```

The first command validates without writing. The second atomically adds roads, skips unchanged entries and rejects conflicting stops or roads. Pause publication and resolve affected bookings before manual road edits. Unreviewed edges are excluded from production matching. Recheck routes when conditions change.

The final command checks production settings, database TLS mode, shared cache configuration, mail settings, recent worker heartbeat, OTP enrollment, member verification, approved vehicle, reviewed roads, open legacy trips, demo accounts, test checkout and unresolved safety cases. It never opens bookings. New production services start paused. Activating **Service Status** in admin runs the same checks. Suspension remains available if checks fail. Existing active deployments must be paused explicitly before upgrade.

## Operate the service

- **Scheduling and delivery.** The worker expires unstarted trips an hour after departure and unmatched requests an hour after the requested time. It queues pickup reminders within 30 minutes. Verified members can opt in to booking emails. Check the operator dashboard for delivery failures. Monitor job exit status, queue age and `carpool:last-processing` in Redis. Investigate a missing or more than three-minute-old heartbeat immediately.
- **Safety and disputes.** Keep a staffed queue during operating hours with named ownership, escalation time targets and a backup channel. The worker attempts a restricted-queue alert for new safety reports, with up to five delivery attempts. It sends a case number and queue link without the report text, names or route. A successful SMTP handoff does not prove receipt. Check the queue directly even if mail fails. Investigate open reports, log status changes, handle no-shows and contact the affected parties through authorized channels. The reporter receives a private status notice. This service cannot dispatch emergency assistance.
- **Privacy and retention.** Members can download account and trip records and request closure. Closure disables email updates and queues review. It does not automatically erase records or cancel rides. Verify identity, resolve active bookings and holds, then apply the approved retention and deletion process to primary data, history and backups. The worker removes expired sharing links and prunes messages older than 30 days except for trips with unresolved reports. Establish any additional required holds before enabling cleanup.
- **Monitoring.** Alert the responsible team for elevated errors, failed readiness, database lock waits, unusual sign-in activity, unacknowledged safety issues, mail failures and backup failures. The operations view shows 30-day counts and seat-distance utilization. Check how often requests get offers, cancellations, first-response times and unmatched demand against operator targets. Do not interpret booking counts as evidence passengers boarded.
- **Backups and rollback.** Set recovery time and data loss targets, configure encrypted backups and point-in-time recovery, and rehearse restoration. CI checks five populated tables on disposable data. For a release incident, suspend new bookings, protect ongoing journeys, pause writers and preserve evidence. Roll back to a tested compatible image or restore into an isolated database, reconcile intervening writes and external events, and validate before switching traffic. Do not overwrite a live database with a stale dump.

## Optional payment sandbox

Keep payment variables absent from passenger deployments. An isolated staging environment can use `RAZORPAY_TEST_KEY_ID` with an `rzp_test_` prefix, `RAZORPAY_TEST_SECRET` and a separate `RAZORPAY_TEST_WEBHOOK_SECRET`. Configure `/hooks/razorpay/` for `payment_link.paid`, `refund.processed` and `refund.failed`. Use synthetic data and test instruments only.

Completed, measured passenger bookings with a quote of at least ₹1 can open hosted test checkout from `/contributions/`. The application checks signed callbacks and reconciles ambiguous outcomes by reference. An operator with `trips.approve_refund` can queue a full test refund. The worker reconciles roughly every five minutes when configured. If using an external scheduler, run `python manage.py reconcile_payments` separately. Investigate pending references and review states in the provider dashboard before any further action. Never issue a duplicate checkout to work around a timeout.

CI uses mocked provider responses. Verify actual sandbox delivery, refunds, replay handling and reconciliation with a merchant test account. Live keys are rejected. Live collection, payouts, settlements, tax handling and chargeback operations are outside this release.

## Before allowing real passengers

- [ ] The named operator approves geography, user eligibility, verified meeting points, driver checks, cancellation policy, staffing and escalation drills.
- [ ] Qualified reviewers approve the operating model, transport and insurance arrangements, privacy and retention, accessibility and any contribution rules.
- [ ] Production credentials have been rotated, access reviewed, mail tested, and backup recovery and rollback rehearsed on representative data.
- [ ] Independent security review and realistic peak-load tests meet the operator's agreed thresholds. Test a busy route, contested seats, worker delays, outages, mobile accessibility and poor connections.
- [ ] Staff have field-tested the full journey and a cancellation, missed pickup, safety escalation, account recovery and closure. Document results and owners outside this public repository.
- [ ] `pilot_check` passes, no urgent case is unresolved and the operator signs off on a limited rollout. Keep a tested suspension and support plan available.
