#!/usr/bin/env python3
"""What the requests of whole lives would cost, with a provider that remembers what it read: cost.py FILE...

FILE has lines of `iq-ask --life`: for each request its time, its bytes, and how many of them from the
start were the same as in the request before. Providers read those again for less, if the last request
was a few minutes ago at most. Nothing here is a real bill: it is the sum of
    fresh bytes x WRITE + remembered bytes x READ
in the price of an ordinary input token, with 4 bytes to a token, for several kinds of provider."""
import collections, json, sys

KINDS = {  # the price of writing to the cache, of reading from it, and how long it lasts in minutes
    "no cache": (1, 1, 0), "write 1.25, read 0.1, 5 min": (1.25, .1, 5), "write 1, read 0.5, 5 min": (1, .5, 5),
    "write 1, read 0.1, 5 min": (1, .1, 5), "write 2, read 0.1, 60 min": (2, .1, 60)}
SMALLEST = 1024 * 4  # shorter beginnings aren't remembered

def cost(requests, write, read, minutes):
    total, last = 0, None
    for at, size, same in requests:
        warm = last is not None and at - last <= minutes * 60_000 and same >= SMALLEST
        kept = same if warm else 0
        total += kept * read + (size - kept) * (write if minutes else 1); last = at
    return total / 4

if __name__ == "__main__":
    lives = collections.defaultdict(dict)
    for name in sys.argv[1:]:
        for line in open(name):
            d = json.loads(line); lives[d["case"]][d["system"]] = d["requests"]
    systems = sorted({s for l in lives.values() for s in l}); first = systems[0]
    print(f"{'life':6}{'requests':>9}" + "".join(f"{s + ' KB':>14}" for s in systems) + "".join(f"  {k:>28}" for k in KINDS) + f"\n{'':15}{'(mean of a request)':>{14 * len(systems)}}  price of the others, with {first} as 100")
    sums = {s: collections.Counter() for s in systems}
    for case, by in sorted(lives.items()):
        line = f"{case:6}{len(by[first]):9}" + "".join(f"{sum(r[1] for r in by[s]) / len(by[s]) / 1000:14.1f}" for s in systems)
        for k, (w, r, m) in KINDS.items():
            costs = {s: cost(by[s], w, r, m) for s in systems}
            for s in systems: sums[s][k] += costs[s]
            line += "  " + f"{' '.join(f'{100 * costs[s] / costs[first]:.1f}' for s in systems[1:]):>28}"
        print(line)
    n = {s: sum(len(l[s]) for l in lives.values()) for s in systems}
    print(f"{'all':6}{n[first]:9}" + "".join(f"{sum(r[1] for l in lives.values() for r in l[s]) / n[s] / 1000:14.1f}" for s in systems) + "".join("  " + f"{' '.join(f'{100 * sums[s][k] / sums[first][k]:.1f}' for s in systems[1:]):>28}" for k in KINDS))
    print("\nInput tokens a turn, in the price of an ordinary one:")
    for s in systems: print(f"  {s:12}" + "".join(f"  {k}: {sums[s][k] / n[s]:,.0f};" for k in KINDS))
