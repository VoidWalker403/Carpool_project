#!/usr/bin/env bash
# Disposable GitHub service containers only. No production credentials or data.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "$POSTGRES_HOST" = localhost
test "$POSTGRES_DB" = carpool
test -n "$PG_CONTAINER"
docker exec "$PG_CONTAINER" pg_dump -U carpool -Fc carpool > "$RUNNER_TEMP/carpool.dump"
docker exec "$PG_CONTAINER" createdb -U carpool restore_check
docker exec -i "$PG_CONTAINER" pg_restore -U carpool --exit-on-error -d restore_check < "$RUNNER_TEMP/carpool.dump"
for table in auth_user trips_trip trips_driveroffer trips_bookingevent trips_conversation; do
  original=$(docker exec "$PG_CONTAINER" psql -U carpool -d carpool -Atc "SELECT COUNT(*) FROM $table")
  restored=$(docker exec "$PG_CONTAINER" psql -U carpool -d restore_check -Atc "SELECT COUNT(*) FROM $table")
  test "$original" -gt 0
  test "$original" = "$restored"
done
echo "Verified restore across five seeded tables."
docker build -q -t carpool-ci .
export DJANGO_DEBUG=0 POSTGRES_DB=restore_check
export DJANGO_SECRET_KEY="$(python -c 'import secrets; print(secrets.token_urlsafe(64))')"
export DJANGO_ALLOWED_HOSTS=localhost CARPOOL_ORIGIN=https://localhost REDIS_URL=redis://127.0.0.1:6379/1
export SMTP_HOST=smtp.example.invalid MAIL_FROM=noreply@example.invalid DJANGO_TRUST_PROXY_HTTPS=1
# Test HTTPS proxy and broad HSTS policy only on the isolated runner.
export HSTS_SUBDOMAINS=1 HSTS_PRELOAD=1
opts=(--network host -e DJANGO_DEBUG -e POSTGRES_DB -e POSTGRES_USER -e POSTGRES_PASSWORD -e POSTGRES_HOST -e POSTGRES_SSLMODE -e DJANGO_SECRET_KEY -e DJANGO_ALLOWED_HOSTS -e CARPOOL_ORIGIN -e REDIS_URL -e SMTP_HOST -e MAIL_FROM -e DJANGO_TRUST_PROXY_HTTPS -e HSTS_SUBDOMAINS -e HSTS_PRELOAD)
docker run --rm "${opts[@]}" carpool-ci python manage.py check --deploy --fail-level WARNING
docker run --rm "${opts[@]}" carpool-ci python manage.py migrate --check
docker run --rm "${opts[@]}" carpool-ci python manage.py run_worker --once
# An isolated demo database must never pass the operator launch check.
if docker run --rm "${opts[@]}" carpool-ci python manage.py pilot_check > "$RUNNER_TEMP/preflight.log" 2>&1; then
  echo "Unexpectedly allowed release of demo data"
  exit 1
fi
grep -q 'Remove demo data' "$RUNNER_TEMP/preflight.log"
grep -q 'Supply reviewed roads' "$RUNNER_TEMP/preflight.log"
if grep -q 'No process_trips heartbeat' "$RUNNER_TEMP/preflight.log"; then
  echo "Worker heartbeat was not shared via Redis"
  exit 1
fi
echo "Production preflight rejected demo data and read the worker heartbeat."
docker run --name carpool-check -d "${opts[@]}" carpool-ci
trap 'docker logs carpool-check; docker rm -f carpool-check' EXIT
curl -fsS --retry 15 --retry-delay 2 --retry-connrefused -H 'X-Forwarded-Proto: https' http://localhost:8000/ready/ | grep -q true
curl -fsS -H 'X-Forwarded-Proto: https' http://localhost:8000/login/ | grep -q 'Welcome back'
echo "Production settings, PostgreSQL restore, Redis and Gunicorn smoke passed."
