"""The numbers. Nothing here knows what is compared. The unit is the task: repeats of one task are averaged first, because they
aren't independent of each other."""
import functools, itertools, math, random


def mean(xs): xs = list(xs); return sum(xs) / len(xs) if xs else float("nan")


def differences(a, b):
    """`a` and `b` are {(task, repeat): number}. -> {task: mean difference}, over what both have."""
    out = {}
    for k in a.keys() & b.keys(): out.setdefault(k[0], []).append(a[k] - b[k])
    return {t: mean(v) for t, v in sorted(out.items())}


def quantile(xs, q):
    """`xs` sorted. Between two values it is weighed."""
    at = q * (len(xs) - 1); i = math.floor(at); return xs[i] + (at - i) * (xs[min(i + 1, len(xs) - 1)] - xs[i])


def unseen(n, level=0.95):
    """What can happen this often and still not once in n tries. An interval is never narrower than this on each side, because
    a sample without a single exception doesn't show that there are none (the exact bound of Clopper and Pearson for 0 of n)."""
    return 1 - ((1 - level) / 2) ** (1 / n) if n else 1.0


def interval(ds, level=0.95, draws=10000, seed=1, groups=None, bounds=(-1.0, 1.0)):
    """Bootstrap over tasks. With `groups` ({task: family}) whole families are drawn, and then tasks in them."""
    names = sorted(ds); vals = [ds[k] for k in names]; n = len(vals)
    if not n: return [bounds[0], bounds[1]]
    r = random.Random(seed); out = []
    if groups:
        fams = {}
        for k in names: fams.setdefault(groups[k], []).append(ds[k])
        fams = [fams[k] for k in sorted(fams)]; n = len(fams)
        for _ in range(draws):
            got = [x for f in r.choices(fams, k=len(fams)) for x in r.choices(f, k=len(f))]; out.append(sum(got) / len(got))
    else:
        for _ in range(draws): out.append(sum(r.choices(vals, k=n)) / n)
    out.sort(); lo, hi = quantile(out, (1 - level) / 2), quantile(out, 1 - (1 - level) / 2); m = mean(vals); u = unseen(n, level) * (bounds[1] - bounds[0]) / 2
    return [max(bounds[0], min(lo, m - u)), min(bounds[1], max(hi, m + u))]


def flips(ds, draws=100000, seed=1):
    """How often a difference at least this large would come by chance, if for each task it were a coin's throw which side is which.
    Exact if all differences are of one size, and for up to 18 tasks with a difference otherwise. Ties count for nothing, which is what they say about which side is better."""
    ds = [d for d in ds if abs(d) > 1e-12]; n = len(ds)
    if not n: return 1.0
    want = abs(sum(ds)) - 1e-9
    size = {abs(d) for d in ds}
    if len(size) == 1:       # all alike: the sign test, exact for any number
        k = round((abs(sum(ds)) / next(iter(size)) + n) / 2); return min(1.0, 2 * sum(math.comb(n, i) for i in range(k, n + 1)) / 2 ** n)
    if n <= 18: return sum(abs(sum(s * d for s, d in zip(signs, ds))) >= want for signs in itertools.product((1, -1), repeat=n)) / 2 ** n
    r = random.Random(seed); hits = 0
    for _ in range(draws):
        bits = r.getrandbits(n); hits += abs(sum(d if bits >> i & 1 else -d for i, d in enumerate(ds))) >= want
    return (hits + 1) / (draws + 1)


def holm(ps):
    """Corrected for how many there are. {name: p} -> {name: corrected p}"""
    out, most = {}, 0.0
    for i, k in enumerate(sorted(ps, key=ps.get)): most = max(most, min(1.0, ps[k] * (len(ps) - i))); out[k] = most
    return out


def least(n, alpha):
    """The smallest difference that n tasks could have shown at all: every task with a difference falls to one side, and there
    are just enough of them. Above 1 means that nothing could have been shown."""
    k = math.ceil(math.log2(2 / alpha) - 1e-12); return k / n if n else float("inf")


def binom(n, k, p):
    """By logarithms, so that large samples don't run out of numbers."""
    if p <= 0 or p >= 1: return float(k == (n if p >= 1 else 0))
    return math.exp(math.lgamma(n + 1) - math.lgamma(k + 1) - math.lgamma(n - k + 1) + k * math.log(p) + (n - k) * math.log(1 - p))


@functools.lru_cache(maxsize=4096)
def needed(m, alpha):
    """How many of m differences have to fall to one side for the sign test to find something."""
    tail, crit = 0, m + 1
    for k in range(m, m // 2, -1):
        tail += math.comb(m, k)
        if 2 * tail / 2 ** m > alpha: break
        crit = k
    return crit


def power(n, alpha, differ, by):
    """The chance to show a difference of `by`, if the two sides come out differently on a share `differ` of n tasks (sign test, exact)."""
    if by > differ + 1e-12 or not differ: return 0.0
    up = min(1.0, (differ + by) / 2 / differ); total = 0.0
    for m in range(1, n + 1):
        pm = binom(n, m, differ)
        if pm > 1e-9: total += pm * sum(binom(m, k, up) for k in range(needed(m, alpha), m + 1))
    return total


def likely(n, alpha, differ, want=0.8):
    """The smallest difference that would be shown four times in five. None if not even all of `differ` on one side would do."""
    lo, hi = 0.0, differ
    if n <= 0 or power(n, alpha, differ, hi) < want: return None
    for _ in range(24): mid = (lo + hi) / 2; lo, hi = (lo, mid) if power(n, alpha, differ, mid) >= want else (mid, hi)
    return hi


def ratio(a, b, level=0.95, draws=10000, seed=1):
    """{(task, repeat): amount} each -> [sum of a / sum of b, low, high], drawing whole tasks. None where it can't be said."""
    keys = a.keys() & b.keys(); tasks = sorted({k[0] for k in keys}); sa, sb = dict.fromkeys(tasks, 0.0), dict.fromkeys(tasks, 0.0)
    for k in keys: sa[k[0]] += a[k]; sb[k[0]] += b[k]
    if not tasks or sum(sb.values()) <= 0: return None
    r = random.Random(seed); out = []
    for _ in range(draws):
        got = r.choices(tasks, k=len(tasks)); y = sum(sb[t] for t in got)
        if y > 0: out.append(sum(sa[t] for t in got) / y)
    out.sort(); return [sum(sa.values()) / sum(sb.values()), quantile(out, (1 - level) / 2), quantile(out, 1 - (1 - level) / 2)]


def compare(a, b, families, rules, m=1):
    """All that is said about two sides on one yes-or-no measure, before the correction. `m` is how many comparisons share the error."""
    ds = differences(a, b); n = len(ds); alpha = rules["alpha"]; differ = mean(abs(d) > 1e-12 for d in ds.values()) if ds else 0; fam = {t: families[t] for t in ds}; byfam = {}
    for t, d in ds.items(): byfam.setdefault(fam[t], []).append(d)
    k = {"draws": rules["draws"], "seed": rules["dice"]}
    return {"tasks": n, "pairs": len(a.keys() & b.keys()), "rate a": mean(a[x] for x in a.keys() & b.keys()), "rate b": mean(b[x] for x in a.keys() & b.keys()), "difference": mean(ds.values()), "interval": interval(ds, 0.95, **k), "corrected interval": interval(ds, 1 - alpha / m, **k),
            "same interval": interval(ds, 1 - 2 * alpha / m, **k), "p": flips(list(ds.values())), "better": sum(d > 1e-12 for d in ds.values()), "worse": sum(d < -1e-12 for d in ds.values()), "ties": sum(abs(d) <= 1e-12 for d in ds.values()),
            "families": len(byfam), "family interval": interval(ds, 0.95, groups=fam, **k), "family p": flips([mean(v) for v in byfam.values()]), "least": least(n, alpha / m), "likely": likely(n, alpha / m, min(1.0, max(differ, rules["expected discord"]))), "discord": differ}


def verdict(c, p, rules):
    """`p` is corrected. Four words, and the third and the fourth aren't the same."""
    lo, hi = c["corrected interval"]
    if p < rules["alpha"] and (lo > 0 or hi < 0): return "better" if c["difference"] > 0 else "worse"
    lo, hi = c["same interval"]
    if -rules["margin"] < lo and hi < rules["margin"]: return "the same, within the margin"
    return "no difference was shown"
