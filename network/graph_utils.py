"""Directed graph matching for a curated stop network (hops, not road kilometres)."""
from collections import defaultdict, deque
from decimal import Decimal
from .models import Edge


def get_adjacency_list():
    graph = defaultdict(list)
    for source, destination in Edge.objects.order_by("source_id", "destination_id").values_list("source_id", "destination_id"):
        graph[source].append(destination)
    return graph


def bfs(start_node_id, end_node_id, graph=None):
    if graph is None:
        graph = get_adjacency_list()
    parents = {start_node_id: None}
    queue = deque([start_node_id])
    while queue:
        node = queue.popleft()
        if node == end_node_id:
            path = []
            while node is not None:
                path.append(node)
                node = parents[node]
            return path[::-1]
        for neighbor in graph.get(node, ()):
            if neighbor not in parents:
                parents[neighbor] = node
                queue.append(neighbor)
    return None


def get_nodes_within_distance(node_ids, max_distance=2):
    graph = get_adjacency_list()
    neighbors = defaultdict(set)
    for source, destinations in graph.items():
        for destination in destinations:
            neighbors[source].add(destination)
            neighbors[destination].add(source)
    distances = {node: 0 for node in node_ids}
    queue = deque(distances)
    while queue:
        node = queue.popleft()
        if distances[node] >= max_distance:
            continue
        for neighbor in neighbors[node]:
            if neighbor not in distances:
                distances[neighbor] = distances[node] + 1
                queue.append(neighbor)
    return set(distances)


def plan_passenger_route(original_route, pickup, destination, graph=None, max_extra_hops=4):
    """Insert two stops without removing/reordering booked stops or repeating nodes.
    Returns (full planned route, passenger leg, extra hops) or None.
    Matching is conservative: a simple directed path is required.
    """
    if not original_route or pickup == destination or len(set(original_route)) != len(original_route):
        return None
    if graph is None:
        graph = get_adjacency_list()
    # A graph edit may have invalidated the existing route.
    if any(v not in graph.get(u, ()) for u, v in zip(original_route, original_route[1:])):
        return None
    paths = {}
    def shortest(a, b):
        if (a, b) not in paths:
            paths[a, b] = bfs(a, b, graph)
        return paths[a, b]

    def insert(route, stop):
        if stop in route:
            yield route
            return
        for i, (a, b) in enumerate(zip(route, route[1:])):
            left, right = shortest(a, stop), shortest(stop, b)
            if left is None or right is None:
                continue
            candidate = route[:i] + left + right[1:] + route[i + 2:]
            if len(candidate) - len(original_route) <= max_extra_hops and len(set(candidate)) == len(candidate):
                yield candidate

    best = None
    for with_pickup in insert(list(original_route), pickup):
        for route in insert(with_pickup, destination):
            start, end = route.index(pickup), route.index(destination)
            if start >= end:
                continue
            cost = len(route) - len(original_route)
            candidate = (cost, tuple(route), route[start:end+1])
            if best is None or candidate[:2] < best[:2]:
                best = candidate
    if best is None:
        return None
    return list(best[1]), best[2], best[0]


def calculate_detour(original_route, pickup_id, destination_id):
    plan = plan_passenger_route(original_route, pickup_id, destination_id)
    return (plan[1], plan[2]) if plan else (None, None)


def calculate_fare(detour_nodes, trip_id=None, base_fee="2.00", unit_price="3.00"):
    """Stable contribution quote in INR, per passenger leg hop (not a metered fare).
    No payment is collected. Other bookings never change an accepted quote.
    """
    return (Decimal(str(base_fee)) + Decimal(str(unit_price)) * max(0, len(detour_nodes)-1)).quantize(Decimal("0.01"))
