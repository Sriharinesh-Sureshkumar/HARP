"""Times HARP's planning server from the outside, as the website would use it.

python tools/speed_test.py https://harp-api.onrender.com --website https://harp.vercel.app
python tools/speed_test.py http://localhost:8000 --long      also the two long searches

Every run asks for other random shifts, so the server cannot answer from memory, except where the name says "again".
"""

import argparse
import json
import random
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

HAULS = [{"shovel": "shovel_east", "dump": "crusher", "trucks": 10}, {"shovel": "shovel_south_low", "dump": "crusher", "trucks": 10},
         {"shovel": "shovel_south_high", "dump": "waste_dump_north_east", "trucks": 10}]
MOST_SECONDS = 1800


def ask(server, path, body, website):
    """(status, seconds, kilobytes sent over the internet, the website that is let in)"""
    headers = {"Accept-Encoding": "gzip", "Content-Type": "application/json", "User-Agent": "harp-speed-test"}
    if website:
        headers["Origin"] = website
    request = Request(server + path, None if body is None else json.dumps(body).encode(), headers)
    start = time.perf_counter()
    try:
        with urlopen(request, timeout=MOST_SECONDS) as answer:
            size = len(answer.read())
            return answer.status, time.perf_counter() - start, size / 1000, answer.headers.get("Access-Control-Allow-Origin")
    except HTTPError as error:
        return error.code, time.perf_counter() - start, len(error.read()) / 1000, None
    except (URLError, OSError) as error:
        return getattr(error, "reason", error), time.perf_counter() - start, 0, None


def main():
    parser = argparse.ArgumentParser(description="Time HARP's planning server.")
    parser.add_argument("server", help="its address, such as https://harp-api.onrender.com")
    parser.add_argument("--website", help="the website's address, to check that the server lets it in")
    parser.add_argument("--long", action="store_true", help="also time the two long searches")
    options = parser.parse_args()
    server, website = options.server.rstrip("/"), options.website and options.website.rstrip("/")
    seed = random.randrange(10**6)
    shift = {"hauls": HAULS, "seed": seed}
    steps = [
        ("First answer (waking up)", "/api/health", None),
        ("Health", "/api/health", None),
        ("Map", "/api/map", None),
        ("Route", "/api/plan", {"start": "shovel_east", "end": "crusher"}),
        ("Route again", "/api/plan", {"start": "shovel_east", "end": "crusher"}),
        ("Shift, 1 planned", "/api/fleet", {"hauls": HAULS, "shifts": 0}),
        ("Shift, 5 random", "/api/fleet", {**shift, "shifts": 5}),
        ("Shift, 30 random", "/api/fleet", shift),
        ("Shift, 30 random, again", "/api/fleet", shift),
        ("Shift with breakdowns", "/api/fleet", {**shift, "breakdowns": {}}),
    ]
    if options.long:
        steps += [("Dispatch comparison", "/api/fleet/compare", {**shift, "dispatch": {}}), ("Cheapest fleet", "/api/fleet/cheapest", shift)]
    print(f"{'':<26}{'Answer':>7}{'Seconds':>10}{'KB':>8}")
    allowed = None
    for name, path, body in steps:
        status, seconds, size, allowed = ask(server, path, body, website)
        print(f"{name:<26}{status!s:>7}{seconds:>10.1f}{size:>8.0f}", flush=True)
    if website:
        print(f"\nThe server lets {website} in." if allowed in (website, "*") else
              f"\nThe server does NOT let {website} in. Set HARP_WEBSITES to exactly this address on Render.")


if __name__ == "__main__":
    main()
