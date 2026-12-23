from datetime import timedelta
from secrets import token_urlsafe

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from network.models import Node, Edge
from trips.services import publish_trip, submit_request, make_offer
from trips.models import Trip, CarpoolRequest


class Command(BaseCommand):
    help = "Create a clearly fictional demo network, driver, passenger and sample offer in a development database."

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("Demo seeding is disabled outside development.")
        names = ["Demo North Gate", "Demo Market Square", "Demo Central Station", "Demo Library"]
        a, b, c, d = [Node.objects.get_or_create(name=name)[0] for name in names]
        for source, destination in [(a, b), (b, c), (b, d), (d, c), (c, b), (b, a), (c, d), (d, b)]:
            Edge.objects.get_or_create(source=source, destination=destination,defaults={"distance_m":1500,"travel_seconds":300})
        users = []
        for username, role in [("demo-driver", "Drivers"), ("demo-passenger", "Passengers")]:
            user, created = get_user_model().objects.get_or_create(username=username)
            if created:
                password = token_urlsafe(18)
                user.set_password(password)
                user.save()
                user.groups.add(Group.objects.get_or_create(name=role)[0])
                self.stdout.write(f"Development login: {username} / {password}")
            else:
                self.stdout.write(f"Existing {username}; password unchanged.")
            users.append(user)
        driver, passenger = users
        trip = Trip.objects.filter(driver=driver, status="active", departure_time__gt=timezone.now()).first()
        if not trip:
            trip = publish_trip(driver, start_node=a, end_node=c, departure_time=timezone.now()+timedelta(minutes=10), max_passengers=3)
        ride = CarpoolRequest.objects.filter(passenger=passenger, status__in=["pending", "confirmed"], requested_departure=trip.departure_time).first()
        if not ride:
            ride = submit_request(passenger, pickup_node=b, destination_node=d, requested_departure=trip.departure_time)
        if ride.status == "pending" and trip.seats_remaining:
            make_offer(driver, trip.pk, ride.pk)
        self.stdout.write(self.style.SUCCESS("Fictional demo ready. Sign in as passenger to confirm an offer."))
