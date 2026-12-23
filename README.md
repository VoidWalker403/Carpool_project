# Carpool

A scheduled carpool platform for a curated network of stops, built on the original Django/DRF project. Drivers publish a route and capacity; passengers publish a journey request; compatible drivers send a fixed quote; passengers confirm one offer. The driver can follow the planned stops through completion. Booking changes create private in-app updates and append-only application events; participants can submit a trip issue for operator review.

**Status:** controlled-pilot candidate, not a publicly launch-ready transport service. See [release gates](docs/RELEASE_GATES.md) before transporting real passengers.

## Run locally (Windows, no Docker needed)

Install Python 3.12, open PowerShell in the repository folder, then:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:DJANGO_DEBUG = "1"
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py seed_demo
.\.venv\Scripts\python.exe manage.py runserver
```

Open http://127.0.0.1:8000/. The demo command prints randomly generated development-only passwords for a driver and passenger, creates fictional stops, and prepares a sample offer. Use two browser profiles or sign out between roles. Re-running the seed command never resets existing passwords.

On Linux/macOS use `python3.12 -m venv .venv`, `source .venv/bin/activate`, `export DJANGO_DEBUG=1`, then the equivalent commands with `python`.

### Try the complete flow

1. As the driver, publish a trip on the demo network and choose the departure and number of free seats.
2. As a passenger, request a pickup and drop-off near that departure time.
3. As the driver, open the trip and send a compatible offer.
4. As the passenger, review the departure and INR contribution quote; confirm one offer.
5. As driver, start within 15 minutes of departure, then mark each stop reached in order.
6. Confirm that both dashboards show the completed trip; also test cancellation before starting.

The local SQLite configuration is for development only. It is **not** safe for multi-worker booking concurrency because SQLite does not provide the required row-level locking.

### Local PostgreSQL + Redis integration

Copy `.env.example` to `.env` and replace the development database password, then:

```sh
docker compose build
docker compose run --rm web python manage.py migrate
docker compose run --rm web python manage.py seed_demo
docker compose up
```

This configuration listens only on localhost and uses a private development database network. It is not production hosting. Always use a fresh development database for demo data.

## Operator setup

Create an administrator with `python manage.py createsuperuser`. In Django administration:

- Create user accounts and assign the **Drivers** or **Passengers** group. Set a strong unique temporary password via a secure invitation process; do not send credentials over public chat.
- Enter verified public meeting stops as **Nodes** and directed traversable links as **Edges**. An edge A → B does not imply B → A.
- For each driver, manually check eligibility, vehicle, insurance and applicable rules outside the application. Record the decision and reviewed vehicle description/registration under Driver approvals. The application does not verify documents automatically and must not be treated as a certification service.
- Use Service status to suspend new trips, requests and confirmations while allowing existing bookings to be managed.
- Booking records and booking events are read-only in the admin so status changes cannot silently bypass the normal booking commands. Review the Trip reports queue and update reported issues to reviewing/resolved. The queue is not monitored automatically and is not emergency dispatch.

The production pilot is invitation-only. Anonymous public signup is intentionally disabled outside development; no continuous location data is collected. The retired `/driver/update-location/` endpoint returns 410. Old RideOffer/LiveLocation tables are preserved for migration; review retention and historical personal data before launch.

## API

Same-origin session authentication and CSRF protection are used for mutations. Drivers and passengers are authorized separately, and private records are owner-scoped. List endpoints paginate.

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/stops/?q=gate` | GET | Search stop IDs and names |
| `/api/trips/publish/` | POST | Driver publishes a trip |
| `/api/trips/my-trips/` | GET | Driver's trips |
| `/api/trips/{trip}/incoming-requests/` | GET | Compatible requests |
| `/api/trips/{trip}/make-offer/{request}/` | POST | Create immutable quote |
| `/api/trips/requests/submit/` | POST | Passenger request |
| `/api/trips/requests/mine/` | GET | Passenger requests |
| `/api/trips/requests/{request}/offers/` | GET | Passenger's offers |
| `/api/trips/requests/{request}/confirm/{offer}/` | POST | Reserve one seat |
| `/api/trips/requests/{request}/cancel/` | POST | Cancel request or pre-start reservation |
| `/api/trips/{trip}/start/` | POST | Start trip |
| `/api/trips/{trip}/update-node/` | POST | Advance one planned stop |
| `/api/trips/{trip}/cancel/` | POST | Cancel unstarted trip |
| `/health/` | GET | Database connectivity check |

Publish JSON: `{"start_node": 1, "end_node": 3, "departure_time": "2027-01-20T09:00:00+05:30", "max_passengers": 3}`. Replace IDs and departure with real, future values.

Submit JSON: `{"pickup_node": 2, "destination_node": 4, "requested_departure": "2027-01-20T09:00:00+05:30"}`. Provide a fresh departure time in the next 30 days. Advancement JSON: `{"node_id": 2}` (must be the next planned node).

### Matching and quote assumptions

- The graph is directed and unweighted. BFS finds a shortest **hop count**, not actual road distance, traffic or ETA. Detours must preserve the order of existing stops, use a simple route, and add at most four hops. Only a limited candidate set is examined; the algorithm intentionally rejects ambiguous/repeating routes.
- The passenger's preferred departure must be within ±60 minutes of the trip. Trips accept at most eight open passenger seats; one request reserves one seat for the whole journey. This is conservative; segment-based seat reuse is not implemented.
- The current contribution quote is ₹2 base + ₹3 per passenger-leg hop, as a provisional, transparent pilot rule. It is not a distance-based or legally validated fare. No payment collection, commission, refunds, or tax calculation is implemented.
- A confirmation locks trip and request rows, checks capacity and validates the quoted route. Superseded quotes are rejected, never silently repriced. Cancelled and completed bookings remain in the database for history.
- Driver arrival/manual stop marking is not passenger presence verification; there is no live navigation, tracking or emergency dispatch.

## Production deployment (not executed)

Use a managed PostgreSQL database, Redis cache, HTTPS reverse proxy, a secret manager and a production WSGI service. The Dockerfile runs as a non-root account. The application fails closed when production configuration is missing.

Set environment variables in hosting configuration (not the repository):

- `DJANGO_DEBUG=0` (default)
- `DJANGO_SECRET_KEY`: newly generated random secret, at least 50 characters. **Rotate the previously committed secret immediately**, invalidate old sessions/tokens, and review historical exposure. Do not reuse it.
- `DJANGO_ALLOWED_HOSTS`: comma-separated explicit hostnames
- `DJANGO_CSRF_TRUSTED_ORIGINS`: HTTPS origins, if required
- `DJANGO_TIME_ZONE`: service timezone (default Asia/Kolkata)
- `POSTGRES_HOST`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT`
- `POSTGRES_SSLMODE=verify-full` with the database provider CA configured via libpq (recommended for production)
- `REDIS_URL`: private/authenticated Redis endpoint (TLS where required)
- `DJANGO_TRUST_PROXY_HTTPS=1` **only** behind a trusted HTTPS ingress that strips inbound forwarding headers

Set HTTPS, restrict admin access, enforce gateway request-size and rate limits, log without credentials or location data, and configure monitoring, alerting, restore tests and incident response. The application has per-user API and per-IP login throttles; these are defense-in-depth, not DDoS controls. The admin login still needs ingress protection and MFA before external use.

**Existing installation:** stop writes, take a verified backup, audit historical records, rehearse schema/data migration on a copy, and test the restore. The original repository had no core migration; if an existing installation already has a matching `core_servicestatus` table, compare its actual schema before run-specific `migrate --fake-initial`. Do not blindly fake migrations. The new uniqueness and route checks intentionally fail on conflicting legacy rows; resolve with the operator rather than deleting history. Existing unscheduled trips/requests are retained but are not bookable in the new flow. Move existing SQLite records to PostgreSQL through a separately rehearsed migration; a fresh PostgreSQL database alone does not transfer live users or bookings.

Run once per release after backing up: `python manage.py migrate --noinput`. Then `python manage.py collectstatic --noinput` and start: `gunicorn core.wsgi:application --bind 0.0.0.0:8000 --workers 2 --threads 2`. Do not run Django's development server publicly. Keep all production secrets out of Git; never enable debug on the internet.

## Checks

```sh
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test -v 2
```

Set the development environment first or point at an isolated PostgreSQL test instance with DEBUG enabled. GitHub Actions provisions PostgreSQL for the concurrency regression. With SQLite only, that test is intentionally skipped. The test suite checks graph direction and detours, account roles, booking ownership, stale offer IDs, last-seat prevention, cancellation, trip completion, CSRF, suspension, HTML workflow, notice privacy/idempotency and participant-scoped trip reporting.
