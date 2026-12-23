# Release gates and next milestones

This branch converts a functional prototype into a **controlled-pilot candidate**. It is not a statement of legal compliance, security certification, or suitability for public passenger transport.

## What was fixed in this increment

| Original gap | Implemented |
|---|---|
| Two disconnected ride models and UI posting to the wrong endpoints | One coherent Trip / CarpoolRequest / DriverOffer booking path; legacy records retained |
| No working end-to-end passenger offer acceptance | Browser dashboards, forms, offer review, confirmation, cancellation and trip completion; POST + CSRF |
| No role/owner enforcement on several endpoints | Group and owner checks shared by API and web; read-only admin booking records |
| Last-seat races and duplicate offers | PostgreSQL row locks inside atomic service commands, request/offer constraints, idempotent retry and a concurrent-confirm test |
| Incorrect graph and missing node validation | Directed BFS, bounded route insertion preserving existing stops, fixed next-stop progression, quote invalidation |
| Exposed secret, SQLite production platform, missing core migration | Environment-only production secret; required PostgreSQL/Redis, deployment guards, migrations, health check, production static assets |
| Uncontrolled background GPS | Removed automatic browser tracking and disabled obsolete write endpoint |
| Anyone could start offering rides after registration | Closed production registration and manually approved driver/vehicle gate |
| No booking change log or issue queue | Private transactional booking notices, append-only application events and participant-scoped reports with an operator review status |
| No tests or release process | Automated regression tests, CI for PostgreSQL, Docker integration configuration, local seed command |

## P0 – must pass before transporting real passengers

- Choose the intended geography, user community, eligible drivers, operator and operating model. Confirm local transport, insurance, contribution/payment, privacy and accessibility requirements with appropriately qualified professionals.
- Independently verify account identities and driver/vehicle credentials; build a documented approval/revocation and dispute process. An admin approval field alone does not supply verification.
- Implement secure invitations, verified email or phone, account recovery, admin MFA, session/device revocation, and abuse protection.
- Staff and test the implemented trip reporting queue, and add trusted-contact sharing and safety support with clear escalation ownership. Never present an unstaffed feature as emergency dispatch.
- Obtain documented data-processing and retention rules; define export, correction, deletion/anonymization, consent, and historical location cleanup. Avoid collecting unnecessary identity documents or precise location history.
- Review every real map edge with the operator; verify meeting points, distance estimates, access constraints and accessibility. Curated stop hops are not citywide navigation or GPS tracking.
- Complete PostgreSQL concurrency checks (including confirm/cancel, competing drivers and multiple workers), realistic load tests, dependency audit, independent security review and abuse tests; regular backups, tested restore and monitoring.
- Perform a staged dry run with testers. Record pilot incident response, on-call support, cancellation/no-show policy and feedback workflow.
- Use HTTPS and configure production secrets/Redis/PG TLS. Revoke the old exposed key and consider historical repo cleanup using a separate reviewed process.
- Obtain operator acceptance criteria and auditable sign-off before public rollout.

## P1 – product usability and scale

- Verified signup/recovery, Outbound email/push notifications for offer/confirmation/cancellation (in-app updates are implemented), secure conversation between matched riders and drivers, scheduled expiration of stale requests/offers, no-show handling.
- Geospatial network with audited road-distance/time weights, pickup tolerance, route optimization with segment capacity and time windows; load-tested matching and pagination.
- Vehicle self-service onboarding with approval reset after changes; driver availability, passenger reporting, moderation tools and accessibility field support.
- Actual pilot service metrics: request-to-offer conversion, booking rate, cancellation rate, occupancy, response times and safety incidents (privacy-safe aggregate reporting).
- Add payment provider integration only if the operating model allows it; idempotent payment webhooks, refunds, reconciliation and price policy. Current amounts are illustrative quotes, not transactions.
- Mobile-first PWA and notifications first; native app only if the pilot justifies it.

## Verification and known decisions

- The initial Django project and existing migrations are retained. The project is now targeted at scheduled trips on a bounded stop graph, not open-ended on-demand dispatch.
- Local regression tests include Django HTML rendering and API/web workflow, but they do not prove real-world trip safety.
- PostgreSQL CI is required for the row-lock concurrency test, and the Docker setup must be smoke-tested in a Docker-capable environment.
- No production database, hosting site, personal data, secrets, operator account, real-world routes or payments were modified.
