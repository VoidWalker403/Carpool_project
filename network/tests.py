from django.test import TestCase
from .models import Node, Edge
from .graph_utils import bfs, get_adjacency_list, plan_passenger_route, calculate_fare
from decimal import Decimal


class DirectedRoutingTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.a, cls.b, cls.c, cls.d = [Node.objects.create(name=name) for name in "ABCD"]
        for source, destination in [(cls.a, cls.b), (cls.b, cls.c), (cls.b, cls.d), (cls.d, cls.c)]:
            Edge.objects.create(source=source, destination=destination)

    def test_shortest_path_respects_direction(self):
        self.assertEqual(bfs(self.a.pk, self.c.pk), [self.a.pk, self.b.pk, self.c.pk])
        self.assertIsNone(bfs(self.c.pk, self.a.pk))

    def test_detour_preserves_original_order_and_returns_to_destination(self):
        original = bfs(self.a.pk, self.c.pk)
        plan = plan_passenger_route(original, self.b.pk, self.d.pk)
        self.assertEqual(plan, ([self.a.pk, self.b.pk, self.d.pk, self.c.pk], [self.b.pk, self.d.pk], 1))
        self.assertEqual(calculate_fare(plan[1]), Decimal("5.00"))

    def test_detour_rejects_reversed_pickup_dropoff(self):
        self.assertIsNone(plan_passenger_route(bfs(self.a.pk, self.c.pk), self.c.pk, self.b.pk))

    def test_detour_limit(self):
        self.assertIsNone(plan_passenger_route(bfs(self.a.pk, self.c.pk), self.b.pk, self.d.pk, max_extra_hops=0))

    def test_changed_graph_invalidates_route(self):
        Edge.objects.filter(source=self.b, destination=self.c).delete()
        self.assertIsNone(plan_passenger_route([self.a.pk, self.b.pk, self.c.pk], self.a.pk, self.c.pk))
