from django.core.management.base import BaseCommand, CommandError
from django.conf import settings
from trips.billing import reconcile, ProviderError, State
from trips.models import Contribution


class Command(BaseCommand):
    help = "Reconcile hosted test checkouts and process queued full refunds."

    def handle(self, **kwargs):
        if not settings.PAYMENT_TEST:
            raise CommandError("No test account configured.")
        errors = 0
        for states in [(State.REFUND_DUE, State.REFUNDING), (State.NEW, State.OPEN)]:
            ids = list(
                Contribution.objects.filter(state__in=states)
                .order_by("updated_at")
                .values_list("pk", flat=True)[:50]
            )
            for pk in ids:
                try:
                    reconcile(pk)
                except ProviderError:
                    self.stderr.write(f"Contribution #{pk} requires a provider check.")
                    errors += 1
        if errors:
            raise CommandError(f"{errors} contributions need attention.")
