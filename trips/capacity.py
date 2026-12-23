"""Reserve individual directed legs, with a conservative fallback for legacy rows."""


def reservations(trip):
    return list(
        trip.driver_offers.filter(status="confirmed").values_list(
            "carpool_request__pickup_node_id", "carpool_request__destination_node_id"
        )
    )


def available(trip, route, pickup=None, dropoff=None, booked=None):
    positions = {node: i for i, node in enumerate(route)}
    if len(route) < 2 or len(positions) != len(route):
        return 0
    start = positions.get(pickup, 0) if pickup is None or pickup in positions else -1
    end = (
        positions.get(dropoff, len(route) - 1)
        if dropoff is None or dropoff in positions
        else -1
    )
    if not 0 <= start < end:
        return 0
    occupancy = [0] * (len(route) - 1)
    for a, b in reservations(trip) if booked is None else booked:
        if a not in positions or b not in positions or positions[a] >= positions[b]:
            return 0
        for i in range(positions[a], positions[b]):
            occupancy[i] += 1
    return max(0, trip.max_passengers - max(occupancy[start:end]))
