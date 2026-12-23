from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase

from network.management.commands.import_roads import FIELDS
from network.models import Edge, Node


class RoadImportTests(TestCase):
    road = "Gate,Market,22,71,23,72,1500,360,yes\n"

    def load(self, rows, apply=True):
        with TemporaryDirectory() as d:
            p = Path(d) / "roads.csv"
            p.write_text(",".join(FIELDS) + "\n" + rows, encoding="utf-8")
            call_command("import_roads", str(p), apply=apply, stdout=StringIO())

    def test_add_only_after_commit_and_idempotent(self):
        self.load(self.road, apply=False)
        self.assertFalse(Node.objects.exists())
        self.load(self.road)
        self.load(self.road)
        self.assertEqual(Node.objects.count(), 2)
        edge = Edge.objects.get()
        self.assertEqual(
            (
                edge.source.name,
                edge.destination.name,
                edge.distance_m,
                edge.travel_seconds,
                edge.reviewed,
            ),
            ("Gate", "Market", 1500, 360, True),
        )

    def test_bad_batch_never_partially_applied(self):
        other = "Market,Station,23,72,24,73,2200,440,yes\n"
        for invalid in [
            self.road,
            other.replace("23", "9"),
            other.replace("24", "nan"),
            other.replace("yes", "no"),
            other.replace("440", "0"),
            other.replace("Market", "Station"),
        ]:
            with self.subTest(row=invalid), self.assertRaises(CommandError):
                self.load(self.road + invalid)
            self.assertFalse(Node.objects.exists())

    def test_existing_roads_cannot_be_overwritten(self):
        self.load(self.road)
        with self.assertRaises(CommandError):
            self.load(
                "Market,Station,23,72,24,73,2200,440,yes\n"
                + self.road.replace("360", "600")
            )
        self.assertEqual(Edge.objects.get().travel_seconds, 360)
        self.assertEqual(Node.objects.count(), 2)
