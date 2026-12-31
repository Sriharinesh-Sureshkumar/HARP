"""Trucks on the same road: no overtaking, and a safe gap.

The gap is the distance a truck needs to stop from its planned speed, with the driver's reaction time, plus
one place in a queue. So it can stop even if the truck ahead stops dead.

A route is cut into short pieces. A truck starts a piece only when the truck ahead is a full gap past the
end of that piece, so the gap is kept everywhere on the piece too. Until then it is late. At a junction
the truck that arrives first goes first, and the other one gives way.

Simplified: a late truck never drives faster than it planned to, the two directions of a road do not
disturb each other, and trucks queueing at a shovel or dump do not block the road.
"""

from bisect import bisect_left, bisect_right
from dataclasses import dataclass, field
from functools import cached_property
from itertools import accumulate

from harp.blast import TRUCK_GAP_M
from harp.compare import PlanError

PIECE_M = 20  # our choice: longer pieces of road are cut up, and shorter ones are joined up to this


@dataclass(frozen=True)
class Stretch:
    """One or more roads of a route, driven one way. Metres and seconds count from its start."""
    road: tuple  # ((road id, forward), ...)
    metres: tuple  # of each point
    seconds: tuple  # planned, on an empty road
    clear: tuple  # where the truck ahead must be before this truck leaves each point. Never goes down

    @property
    def length(self):
        return self.metres[-1]

    @cached_property
    def inner(self):
        """How many points have their clear spot on this stretch too, before its last piece."""
        return bisect_right(self.clear, self.metres[-2])

    def headway(self, ahead):
        """The longest planned time from a point to its clear spot, if a truck with the other plan is ahead on this
        stretch. For the inner points only."""
        if id(ahead) not in self._headways:
            self._headways[id(ahead)] = max((between(ahead.metres, ahead.seconds, clear) - s
                                             for clear, s in zip(self.clear[:self.inner], self.seconds)), default=0.0), ahead
        return self._headways[id(ahead)][0]

    @cached_property
    def _headways(self):
        return {}  # id of the other stretch -> (seconds, the stretch, kept so that its id stays its own)


def between(xs, ys, x):
    i = min(max(1, bisect_right(xs, x)), len(xs) - 1)
    step = xs[i] - xs[i - 1]
    return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / step if step else ys[i]


def way_for(trip, route):
    """The Stretches of a route, with the safe gap at every point."""
    points, slices = trip.profile(route), trip.route_slices(route.legs)
    way, first = [], 0
    for leg in route.legs:
        metres, seconds, gaps = [0.0], [0.0], []
        last = first + len(trip.slices[leg])
        for i in range(first, last):
            a, b = points[i], points[i + 1]
            time = b[4] - a[4]
            # The fastest it can go inside this piece, if it speeds up and then brakes.
            top = max(a[5], b[5])
            if time:
                top = max(top, min(slices[i].limit_kmh, 2 * 3.6 * (b[3] - a[3]) / time - (a[5] + b[5]) / 2))
            stop = trip.driving.stopping_distance(trip.truck, trip.network.traction, slices[i].grade, top / 3.6)
            gap = sum(stop) + TRUCK_GAP_M
            here = a[3] - points[first][3]
            if gaps and here + b[3] - a[3] - metres[-2] <= PIECE_M:
                metres[-1] = here + b[3] - a[3]
                seconds[-1] = b[4] - points[first][4]
                gaps[-1] = max(gaps[-1], gap)
                continue
            cuts = max(1, -int(-(b[3] - a[3]) // PIECE_M))
            for n in range(1, cuts + 1):
                metres.append(here + (b[3] - a[3]) * n / cuts)
                seconds.append(a[4] - points[first][4] + time * n / cuts)
                gaps.append(gap)
        clear = accumulate([*(end + gap for end, gap in zip(metres[1:], gaps)), metres[-1]], max)
        way.append(Stretch(((leg.road, leg.forward),), tuple(metres), tuple(seconds), tuple(clear)))
        first = last
    return tuple(way)


def join(ways):
    """The same ways with fewer, longer stretches: roads that every way drives one after the other become one."""
    after, before = {}, {}
    for way in ways:
        roads = [None, *(stretch.road for stretch in way), None]
        for a, b in zip(roads, roads[1:]):
            after.setdefault(a, set()).add(b)
            before.setdefault(b, set()).add(a)
    result = []
    for way in ways:
        joined = []
        for stretch in way:
            if joined and len(after[last]) == 1 and len(before[stretch.road]) == 1:
                joined[-1] = together(joined[-1], stretch)
            else:
                joined.append(stretch)
            last = stretch.road
        result.append(tuple(joined))
    return result


def together(a, b):
    m, s = a.length, a.seconds[-1]
    return Stretch(a.road + b.road, a.metres + tuple(m + x for x in b.metres[1:]), a.seconds + tuple(s + x for x in b.seconds[1:]),
                   tuple(accumulate([*a.clear[:-1], *(m + x for x in b.clear)], max)))


class Passing:
    """When one truck left each point of one stretch: its free drive, plus how late it was by then."""

    def __init__(self, stretch, start, slow, holds=None):
        self.stretch, self.start, self.slow = stretch, start, slow
        self.known = 0  # at this many points, it is worked out when the truck drives on
        self.holds = holds or {}  # point -> [(from, to)]: it may not leave the point in between, because of rock ahead
        self.blocks = []  # (from, to) of the waits for rock
        cuts = sorted({0, stretch.inner, len(stretch.metres), *self.holds, *(i + 1 for i in self.holds)})
        self.todo = [(a, b - 1) for a, b in zip(cuts, cuts[1:])][::-1]  # from point, to point. The nearest part is last
        self.points, self.late = [], []  # from point number points[k] on, it is late[k] seconds late

    def at(self, i):
        time = self.start + self.slow * self.stretch.seconds[i]
        if self.points:
            k = bisect_right(self.points, i)
            if k:
                time += self.late[k - 1]
        return time

    def reaches(self, metres, i):
        """metres is between points i - 1 and i. It drives there steadily, and if it must wait, it stands at point i."""
        xs, seconds = self.stretch.metres, self.stretch.seconds
        step = xs[i] - xs[i - 1]
        share = (metres - xs[i - 1]) / step if step else 1
        return self.at(i - 1) + self.slow * (seconds[i] - seconds[i - 1]) * share

    @property
    def done(self):
        return not self.todo

    @property
    def end(self):
        """When it got to the end. It may have to give way there."""
        return self.at(len(self.stretch.metres) - 1)

    def delay(self, i, late):
        """Late by this many seconds from point i on."""
        self.points.append(i)
        self.late.append(late)

    def hold(self, i, late):
        """Wait at point i until the rock ahead is cleared. Returns how late it is then."""
        for start, end in sorted(self.holds.get(i, ())):
            time = self.at(i)
            if start <= time < end:
                late += end - time
                self.delay(i, late)
                self.blocks.append((time, end))
        return late


@dataclass
class Drive:
    """One truck on its way. Its times are filled in stretch by stretch."""
    way: tuple
    slow: float  # 1.1: it takes 10% longer than planned, even on an empty road
    truck: int
    go: float
    passed: list = field(default_factory=list)  # a Passing for each stretch so far
    waiting: list = field(default_factory=list)  # drives that must know more about this one first
    ahead: tuple = (None, 0)  # the drive ahead on the stretch it is on, and that drive's stretch number
    plan: object = None  # with rockfalls: the Plan it follows now. It may change at a junction
    waits: list = field(default_factory=list)  # (from, to) of waits at junctions, for a closed road or a repair
    earlier: list = field(default_factory=list)  # the Passings before it broke down and pulled aside
    set_off: float | None = None  # when the whole drive began, if that was before a repair

    @property
    def end(self):
        return self.passed[-1].end

    def when(self, planned, leaves=False):
        """When it got to the spot it would reach after some planned seconds, or left it. Only at a junction, where
        it may give way, are these different."""
        for one in self.passed:
            total = one.stretch.seconds[-1]
            if planned < total or planned == total and not leaves or one is self.passed[-1]:
                break
            planned -= total
        seconds = one.stretch.seconds
        i = min(max(1, bisect_right(seconds, planned)), len(seconds) - 1)
        a, b, step = one.at(i - 1), one.at(i), seconds[i] - seconds[i - 1]
        return a + (b - a) * min(1.0, (planned - seconds[i - 1]) / step) if step else b

    def progress(self):
        """[(planned seconds, real seconds since it set off)]: straight lines between them follow it to 0.5 s."""
        points, base = [(0.0, 0.0)], 0.0
        go = self.go if self.set_off is None else self.set_off
        done = [(one, one.stretch) for one in self.earlier]
        for one, stretch in done + list(zip(self.passed, self.way)):  # the same roads, but another way can change the planned seconds
            points += [(base + s, one.at(i) - go) for i, s in enumerate(stretch.seconds)]
            base += stretch.seconds[-1]
        return simpler(points)


def simpler(points, error=0.5):
    """Fewer points, by leaving out those close to a straight line between the ones that stay."""
    keep, parts = {0, len(points) - 1}, [(0, len(points) - 1)]
    while parts:
        a, b = parts.pop()
        (x0, y0), (x1, y1) = points[a], points[b]
        slope = (y1 - y0) / (x1 - x0) if x1 > x0 else 0.0
        off, worst = max(((abs(points[i][1] - y0 - slope * (points[i][0] - x0)), i) for i in range(a + 1, b)), default=(0, 0))
        if off > error:
            keep.add(worst)
            parts += [(a, worst), (worst, b)]
    return [points[i] for i in sorted(keep)]


class Traffic:
    """Every stretch of road, and who drove onto it last."""

    def __init__(self, free=False, rocks=None):
        self.free, self.rocks = free, rocks  # free: trucks pass each other
        self.last = {}  # road -> (the last Drive on it, which stretch of its way that is)
        self.stuck = set()  # trucks whose times are not known yet

    def enter(self, drive, time):
        """A truck reaches its next stretch. Returns [(drive, when it reaches the end of its stretch)] for every
        truck whose times became known up to there: usually only this one."""
        number = len(drive.passed)
        stretch = drive.way[number]
        drive.ahead = (None, 0) if self.free else self.last.get(stretch.road, (None, 0))
        drive.passed.append(Passing(stretch, time, drive.slow, self.rocks.holds(stretch) if self.rocks else None))
        self.last[stretch.road] = drive, number
        return self._work_out([drive])

    def pull_aside(self, drive):
        """The truck leaves the road at the junction it has reached, and those behind can pass. Returns what enter() does."""
        drive.way = drive.way[:len(drive.passed)]
        waiting, drive.waiting = drive.waiting, []
        return self._work_out(waiting)

    def _work_out(self, todo):
        finished = []
        while todo:
            one = todo.pop()
            before = one.passed[-1].known
            if self._follow(one):
                self.stuck.discard(one.truck)
                finished.append((one, one.end))
            else:
                one.ahead[0].waiting.append(one)
                self.stuck.add(one.truck)
            if one.passed[-1].known > before:
                todo += one.waiting
                one.waiting = []
        return finished

    def check(self):
        if self.stuck:
            raise PlanError("The trucks block each other in a ring of short roads. Use fewer trucks, or switch traffic off.")

    def _follow(self, drive):
        """Work out this stretch as far as the drive ahead is known. True: all of it."""
        mine, (ahead, number) = drive.passed[-1], drive.ahead
        stretch = mine.stretch
        late = mine.late[-1] if mine.late else 0.0
        if not ahead:
            for i in sorted(mine.holds):
                late = mine.hold(i, late)
            mine.known, mine.todo = len(stretch.metres), []
        near = ahead.passed[number] if ahead else None
        while mine.todo:
            first, last = mine.todo.pop()
            if last < stretch.inner and near.known and stretch.clear[last] <= stretch.metres[near.known - 1]:
                # A quick check from the two plans: the longest wait here cannot be more than this.
                slower = near.slow - drive.slow
                wait = (near.start - mine.start + (near.late[-1] if near.late else 0.0)
                        + near.slow * stretch.headway(near.stretch) + slower * stretch.seconds[last if slower > 0 else first])
                if wait <= late:
                    if mine.holds:
                        late = mine.hold(first, late)
                    mine.known = last + 1
                    continue
                if first < last:
                    middle = (first + last) // 2
                    mine.todo += [(middle + 1, last), (first, middle)]
                    continue
            # The points whose clear spot the drive ahead is known to have reached come first.
            if first < last and near.known < len(near.stretch.metres):
                sure = bisect_right(stretch.clear, stretch.metres[near.known - 1]) if near.known else 0
                if first < sure <= last:
                    mine.todo += [(sure, last), (first, sure - 1)]
                    continue
            # Nothing to do here if the road is clear for the last point before this truck is even at the first.
            clear = self._reached(ahead, number, drive, stretch.clear[last])
            if clear is None and (first == last or self._reached(ahead, number, drive, stretch.clear[first]) is None):
                mine.todo.append((first, last))
                break
            wait = clear and clear - mine.start - drive.slow * stretch.seconds[first]
            if clear is None or wait > late:
                if first < last:
                    middle = (first + last) // 2
                    mine.todo += [(middle + 1, last), (first, middle)]
                    continue
                late = wait
                mine.delay(first, late)
            if mine.holds:
                late = mine.hold(first, late)
            mine.known = last + 1
        return mine.done

    def _reached(self, ahead, number, drive, metres):
        """When the drive ahead got so far past the start of this stretch. None: not known yet.

        If it turns off or stops before that, the moment when it left the last road that both of them use.
        """
        mine = len(drive.passed) - 1
        while True:
            if number >= len(ahead.passed):
                return None
            one, final = ahead.passed[number], number + 1 == len(ahead.way)
            xs = one.stretch.metres
            i = min(max(1, bisect_left(xs, metres)), len(xs) - 1)
            if one.known < (i if metres < xs[-1] else len(xs)):
                return None
            if metres < xs[-1]:
                return one.reaches(metres, i)
            if final:
                return one.end
            # It may have to give way, and stands at the end of this stretch until it sets off on the next one.
            if number + 1 >= len(ahead.passed) or not ahead.passed[number + 1].known:
                return None
            if mine + 1 == len(drive.way) or drive.way[mine + 1].road != ahead.way[number + 1].road:
                return ahead.passed[number + 1].at(0)
            metres -= xs[-1]
            number, mine = number + 1, mine + 1
