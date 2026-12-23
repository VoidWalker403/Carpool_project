"""Validate or add a UTF-8 batch of operator-reviewed directed roads."""

import csv
from math import isfinite

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from network.models import Edge, Node

FIELDS = "source,destination,source_lat,source_lng,destination_lat,destination_lng,distance_m,travel_seconds,reviewed".split(
    ","
)


def parse(stream):
    reader = csv.DictReader(stream, strict=True)
    if reader.fieldnames != FIELDS:
        raise CommandError("Expected header: " + ",".join(FIELDS))
    stops, roads = {}, {}
    for row in reader:
        line = reader.line_num
        if (
            line > 10001
            or None in row
            or not all(v and v.strip() for v in row.values())
        ):
            raise CommandError(
                f"Line {line}: expected nine values and at most 10,000 roads."
            )
        for side in ("source", "destination"):
            name = row[side].strip()
            try:
                lat, lng = (float(row[side + suffix]) for suffix in ("_lat", "_lng"))
            except ValueError as exc:
                raise CommandError(f"Line {line}: invalid coordinates.") from exc
            if (
                not name.isprintable()
                or len(name) > 255
                or not isfinite(lat)
                or not isfinite(lng)
                or abs(lat) > 90
                or abs(lng) > 180
            ):
                raise CommandError(f"Line {line}: invalid stop name or coordinates.")
            if stops.setdefault(name, (lat, lng)) != (lat, lng):
                raise CommandError(f"Line {line}: conflicting stop coordinates.")
        a, b = row["source"].strip(), row["destination"].strip()
        if a == b or (a, b) in roads:
            raise CommandError(f"Line {line}: duplicate road or loop.")
        metrics = row["distance_m"], row["travel_seconds"]
        if any(not x.isascii() or not x.isdigit() or len(x) > 7 for x in metrics):
            raise CommandError(f"Line {line}: expected integer metres and seconds.")
        metres, seconds = map(int, metrics)
        if (
            not 1 <= metres <= 1_000_000
            or not 1 <= seconds <= 28800
            or row["reviewed"] != "yes"
        ):
            raise CommandError(
                f"Line {line}: confirm review and check metres and seconds."
            )
        roads[a, b] = metres, seconds
    if not roads:
        raise CommandError("No roads supplied.")
    return stops, roads


class Command(BaseCommand):
    help = "Check reviewed roads. Pass --apply to add new records. Never replaces existing roads."

    def add_arguments(self, parser):
        parser.add_argument("csv_path")
        parser.add_argument("--apply", action="store_true")

    @transaction.atomic
    def handle(self, csv_path, apply, **options):
        try:
            with open(csv_path, encoding="utf-8-sig", newline="") as stream:
                stops, roads = parse(stream)
        except (OSError, UnicodeError, csv.Error) as exc:
            raise CommandError("Cannot read UTF-8 road data.") from exc

        nodes = {
            n.name: n
            for n in Node.objects.select_for_update()
            .filter(name__in=stops)
            .order_by("pk")
        }
        new_nodes = []
        for name, (lat, lng) in stops.items():
            if name in nodes:
                if (nodes[name].latitude, nodes[name].longitude) != (lat, lng):
                    raise CommandError(
                        f"Existing stop differs: {name}. Review manually."
                    )
            else:
                nodes[name] = Node(name=name, latitude=lat, longitude=lng)
                new_nodes.append(nodes[name])
        existing = (
            Edge.objects.filter(source__name__in=stops, destination__name__in=stops)
            .select_related("source", "destination")
            .order_by("pk")
        )
        for edge in existing:
            values = roads.pop((edge.source.name, edge.destination.name), None)
            if values and (
                not edge.reviewed or values != (edge.distance_m, edge.travel_seconds)
            ):
                raise CommandError(f"Existing road differs: {edge}. Review manually.")
        if apply:
            Node.objects.bulk_create(new_nodes, batch_size=500)
            Edge.objects.bulk_create(
                [
                    Edge(
                        source=nodes[a],
                        destination=nodes[b],
                        distance_m=m,
                        travel_seconds=s,
                        reviewed=True,
                    )
                    for (a, b), (m, s) in roads.items()
                ],
                batch_size=500,
            )
        label = "Added" if apply else "Dry run, would add"
        self.stdout.write(
            f"{label} {len(new_nodes)} stops and {len(roads)} directed roads."
        )
