"""Plan one trip two ways, shortest and fastest. Used by the harp command and the API."""

from dataclasses import dataclass, replace

from harp.driving import SAFE, ULTRA_SAFE
from harp.fuel import Fuel
from harp.loading import LoadingError, load_truck_with
from harp.search import NoRoute, Route, Trip

DRIVING = {"safe": SAFE, "ultra-safe": ULTRA_SAFE}


class PlanError(Exception):
    """The trip cannot be planned. The message says why, in plain words."""


@dataclass(frozen=True)
class Comparison:
    shortest: Route
    fastest: Route
    shortest_fuel: Fuel
    fastest_fuel: Fuel

    @property
    def same(self):
        return self.shortest.legs == self.fastest.legs


def find_place(network, id):
    if id not in network.places:
        raise PlanError(f"There is no place called '{id}'. Places: {', '.join(network.places) or 'none'}")
    return network.places[id]


def usual_load(place):
    """Trucks leave a shovel loaded, and anywhere else empty."""
    return "loaded" if place.kind == "shovel" else "empty"


def fill(truck, loading):
    """(the truck with this load, how it was loaded)"""
    try:
        load = load_truck_with(truck, loading)
    except LoadingError as error:
        raise PlanError(str(error)) from None
    return truck.with_payload(load.payload_t), load


def prepare(network, truck, load, driving="safe", speed_limit_kmh=None, max_grade_percent=None, closed=(),
            folder=None):
    """A Trip with the user's changes. The network and truck given are not changed."""
    for id in closed:
        if id not in network.roads:
            raise PlanError(f"There is no road called '{id}'.")
    roads = {id: replace(road, blocked="closed for this plan") if id in closed else road
             for id, road in network.roads.items()}
    network = replace(network, roads=roads, speed_limit_kmh=speed_limit_kmh or network.speed_limit_kmh)
    truck = replace(truck, max_grade_percent=max_grade_percent or truck.max_grade_percent)
    return Trip(network, truck, load, DRIVING[driving], folder)


def compare(trip, start, end):
    """start and end are place ids."""
    fastest, fastest_fuel = quickest(trip, start, end)
    shortest = trip.shortest(find_place(trip.network, start).junction, find_place(trip.network, end).junction)
    return Comparison(shortest, fastest, trip.fuel(shortest), fastest_fuel)


def quickest(trip, start, end):
    """(the fastest route, its fuel) between two places. The trip remembers the answer."""
    ends = find_place(trip.network, start).junction, find_place(trip.network, end).junction
    if ends not in trip.answers:
        try:
            route = trip.fastest(*ends)
        except NoRoute as error:
            raise PlanError(f"No route from '{start}' to '{end}' ({trip.load}): {error}.") from None
        trip.save()
        trip.answers[ends] = route, trip.fuel(route)
    return trip.answers[ends]
