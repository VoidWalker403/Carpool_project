# Carpool

Carpool is a Django web application for an invitation-only group sharing scheduled rides between reviewed meeting points. Drivers publish departures. Passengers request a pickup and choose a fixed offer. Both sides can exchange messages, track driver-reported stops, cancel before departure and report issues.

**Release status — staging candidate.** New production databases start with bookings paused. Online collection is off by default. Read the [operator runbook and launch checks](docs/RELEASE_GATES.md) before importing real data or carrying passengers.

## Test with friends on different phones

[Carpool Together](friends-test/README.md) is a separate small-group test with a public welcome page, passkey sign-in, private QR invitations and a shared seat inventory on Cloudflare. Use fictional rides. Its data and login are separate from this Django application.

## Try two accounts on Windows

Use a fresh checkout with Python 3.12. From PowerShell in the repository folder, run

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:DJANGO_DEBUG = "1"
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py seed_demo
.\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000
```

For Linux or macOS, create and activate a virtual environment with `python3.12 -m venv .venv` and `source .venv/bin/activate`. Set `export DJANGO_DEBUG=1`, then use `python` for the pip and management commands above.

Open [Carpool locally](http://127.0.0.1:8000/) in two browser profiles. The seed command prints unique passwords when the demo users are created. Repeating it leaves passwords intact. Use a private development database. Debug mode permits public signup, relaxes driver and road review, and uses in-memory mail when SMTP is unset.

1. Sign in as `demo-passenger` and confirm the offer from Demo Market Square to Demo Library. The sample trip departs in about ten minutes.
2. Open **Trip details & messages**, send a meeting note and try creating and revoking a sharing link.
3. In the second profile, sign in as `demo-driver`. Choose **Manage trip**, read the message, start the trip, and mark each stop in order.
4. Open **Account → View completed journeys and contributions** as the passenger. Try a separate request to test cancellation and an issue report.

Local SQLite is for single-process development. Use PostgreSQL for concurrency checks and deployed bookings.

## Local integration with Docker Compose

Copy `.env.example` to `.env` and set a unique local database password. Run these commands in sequence on a new volume.

```sh
docker compose build
docker compose run --rm web python manage.py migrate
docker compose run --rm web python manage.py seed_demo
docker compose up
```

Compose starts PostgreSQL, Redis, the web server on loopback and one background worker. Its debug settings and internal database connection are for development. For a separate deployment, follow the [production configuration](docs/RELEASE_GATES.md#configure-the-service).

## Booking rules

- One request reserves one passenger seat on each segment between pickup and drop-off. A passenger getting off frees the seat for the next segment. Drivers can offer 1–8 seats.
- The web forms support one to four weekly occurrences within 30 days. All dates must pass validation together. The configured service timezone defaults to `Asia/Kolkata`.
- The router minimizes travel time over directed edges. Production considers only reviewed edges with measured metres and seconds. Detours preserve existing stops in order, add at most four stops and 20 minutes per insertion, and avoid repeated stops. A route has at most 100 stops and eight hours of measured travel.
- The pickup estimate must fall within one hour of the requested time. Estimates use planned road times. Live traffic and turn-by-turn navigation are outside this system.
- The quote uses passenger-leg kilometres times `CARPOOL_INR_PER_KM`, rounded to paise. The rate defaults to zero in production and ₹3 per km in development. Old unweighted development fixtures can use hop-based estimates. No driver payout is made.
- Confirmation rechecks the quote, detour, capacity, passenger schedule, driver schedule and accepted pickup and arrival promises under database locks. Replaced offers receive a new ID. Starting closes pending offers. Drivers can start up to 15 minutes early.
- The optional nearest-stop button computes distance on the device. Trip progress uses manual stop updates. Anyone holding a valid share link can see public meeting points, departure and reported progress for up to 12 hours. It stops working on revocation, cancellation or completion.
- **Updates** provides booking notices. **Support** accepts issue reports from participants. Operators can review reports and change status. This queue cannot dispatch emergency services.

## API for the same-origin web client

Sign in through the web application. Send the session cookie and the Django CSRF token in `X-CSRFToken` on writes. Use future ISO 8601 timestamps with an explicit UTC offset. Look up stop IDs using `GET /api/stops/?q=gate`. Paths in the table are relative to `/api/trips/`.

| Method | Path | Caller and purpose |
|---|---|---|
| POST | `publish/` | Driver sends `start_node`, `end_node`, `departure_time` and `max_passengers` |
| GET | `my-trips/` | Driver lists their trips |
| GET | `{trip}/summary/` | Driver sees trip and offers |
| GET | `{trip}/incoming-requests/` | Driver sees up to 50 compatible requests |
| POST | `{trip}/make-offer/{request}/` | Driver creates or refreshes a quote |
| POST | `requests/submit/` | Passenger sends `pickup_node`, `destination_node` and `requested_departure` |
| GET | `requests/mine/` | Passenger lists their requests |
| GET | `requests/{request}/offers/` | Passenger reviews offers |
| POST | `requests/{request}/confirm/{offer}/` | Passenger accepts an offer |
| POST | `requests/{request}/cancel/` | Passenger cancels before start |
| POST | `{trip}/start/` | Driver starts |
| POST | `{trip}/update-node/` | Driver sends the next `node_id` |
| POST | `{trip}/cancel/` | Driver cancels before start |

## Verification

Use a disposable database with `DJANGO_DEBUG=1` for local tests.

```sh
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test -v 2
```

[GitHub Actions](https://github.com/VoidWalker403/Carpool_project/actions/workflows/ci.yml) checks Python source with Ruff, audits the pinned application dependencies with pip-audit and runs the full PostgreSQL suite, including race tests skipped on SQLite. The workflow exercises two independent Chrome sessions, requests the dashboard 80 times at concurrency eight, restores a disposable PostgreSQL dump and checks five populated tables. It builds the production container, runs deployment checks, checks Redis across separate processes and probes Gunicorn. These small fixtures do not establish real-world capacity. Provider tests use simulated responses.

See [deployment, incident handling, payment sandbox and rollback](docs/RELEASE_GATES.md).
