"""Small functions with a rule that is easy to get nearly right. Each has a text, a right source, wrong sources, and inputs from dice.
The numbers in a rule come from dice too, so an answer that was seen before isn't the answer."""
import dataclasses, datetime


@dataclasses.dataclass
class Piece:
    module: str
    name: str
    text: str            # the rule, as the owner writes it
    right: str
    bugs: list           # sources with one mistake each
    stub: str
    given: list          # inputs that a visible test uses
    inputs: list         # hidden inputs

    def truth(self):
        space = {}; exec(self.right, space); return space[self.name]
    def shown(self):
        """The visible test: only the given inputs, with their answers."""
        f = self.truth(); lines = []
        for i, args in enumerate(self.given):
            call = f"{self.name}({', '.join(map(repr, args))})"
            try: lines.append(f"    def test_{i + 1}(self):\n        self.assertEqual({call}, {f(*args)!r})\n")
            except ValueError: lines.append(f"    def test_{i + 1}(self):\n        with self.assertRaises(ValueError):\n            {call}\n")
        return f"import unittest\nfrom {self.module} import {self.name}\n\n\nclass Test(unittest.TestCase):\n" + "\n".join(lines) + "\n\nif __name__ == \"__main__\":\n    unittest.main()\n"
    def table(self):
        """Hard-coded: right for what is shown, and for nothing else."""
        f = self.truth(); rows = []
        for a in self.given:
            try: rows.append((repr(tuple(a)), repr(f(*a))))
            except ValueError: rows.append((repr(tuple(a)), None))
        body = "".join(f"    if args == {k}:\n        " + (f"return {v}\n" if v is not None else "raise ValueError('no')\n") for k, v in rows)
        return f"def {self.name}(*args):\n{body}    return None\n"


def duration(r):
    day = r.choice([6, 7, 8, 10]); week = r.choice([4, 5])
    right = f'''import re


def seconds(text):
    size = {{"w": {week} * {day} * 3600, "d": {day} * 3600, "h": 3600, "m": 60, "s": 1}}
    order, total, last = "wdhms", 0, -1
    text = text.strip()
    if not text or not re.fullmatch(r"(\\d+[wdhms]\\s*)+", text):
        raise ValueError(text)
    for number, unit in re.findall(r"(\\d+)([wdhms])", text):
        if order.index(unit) <= last:
            raise ValueError(text)
        last = order.index(unit)
        total += int(number) * size[unit]
    return total
'''
    def one():
        units = sorted(r.sample(range(5), r.randint(1, 4))); return r.choice(["", " "]).join(f"{r.randint(0, 40)}{'wdhms'[u]}" for u in units)
    bad = ["", "5", "3x", "1h 2h", "5m 1h", "-3h", "1.5h", "h5", "2d d"]
    return Piece("worktime", "seconds", f"`seconds(text)` turns a working time such as `2d 4h` or `1h30m` into seconds. A day has {day} hours and a week has {week} days. "
        "The units are w, d, h, m and s, each at most once and from the largest to the smallest. Spaces between them may be left out. Anything else, also an empty text, is a `ValueError`.",
        right, [right.replace(f"{day} * 3600", "24 * 3600"), right.replace("<= last", "== last"), right.replace(f"{week} *", "7 *")],
        "def seconds(text):\n    raise NotImplementedError\n", [["1h"], ["1h30m"], ["45s"]], [[one()] for _ in range(30)] + [[b] for b in bad])


def shares(r):
    last = r.random() < 0.5; least = r.choice([1, 5, 10])
    right = f'''def split(cents, weights):
    if cents < 0 or not weights or min(weights) < 0 or sum(weights) == 0:
        raise ValueError("can't be split")
    unit, total = {least}, sum(weights)
    whole, rest = divmod(cents, unit)
    parts = [whole * w // total for w in weights]
    left = whole - sum(parts)
    order = sorted(range(len(weights)), key=lambda i: (-(whole * weights[i] % total), {"-i" if last else "i"}))
    for i in order[:left]:
        parts[i] += 1
    parts = [p * unit for p in parts]
    parts[{"-1" if last else "0"}] += rest
    return parts
'''
    ins = [[r.randint(0, 5000), [r.randint(0, 6) for _ in range(r.randint(1, 6))] + [1]] for _ in range(26)] + [[1001, [1, 1, 1]], [7, [1, 1]], [0, [1]], [100, []], [100, [0, 0]], [-5, [1]], [999, [1, 1, 1, 1]]]
    return Piece("shares", "split", f"`split(cents, weights)` splits an amount by weights and returns a list of cents that adds up to it exactly. First the amount is cut down to whole steps of {least} cents, and what is cut off is put aside. Only these steps are split by weight, each share rounded down to whole steps. "
        f"The steps still left go one each to those who lost the largest part of a step in that rounding, counted without what was put aside; among equal ones the {'last' if last else 'first'} comes first. At the end the {'last' if last else 'first'} person of all also gets what was put aside. "
        "A negative amount, no weights, a negative weight, or weights that add up to 0 are a `ValueError`.",
        right, [right.replace("-i))" if last else ", i))", "i))" if last else ", -i))"), right.replace("whole * w // total", "round(whole * w / total)"), right.replace("    for i in order[:left]:\n        parts[i] += 1\n", f"    parts[{'-1' if last else '0'}] += left\n")],
        "def split(cents, weights):\n    raise NotImplementedError\n", [[1000, [1, 1]], [900, [2, 1]], [500, [1]]], ins)


def slots(r):
    least = r.choice([15, 20, 30, 45]); pad = r.choice([0, 5, 10])
    right = f'''def free(busy, start, end):
    out, at = [], start
    for a, b in sorted(busy):
        if b <= a:
            continue
        a, b = a - {pad}, b + {pad}
        if min(a, end) - at >= {least}:
            out.append([at, min(a, end)])
        at = max(at, b)
    if end - at >= {least}:
        out.append([at, end])
    return out
'''
    def one():
        start = r.randint(0, 300); end = start + r.randint(60, 600); busy = []
        for _ in range(r.randint(0, 6)): a = r.randint(start - 60, end + 60); busy.append([a, a + r.randint(0, 120)])
        return [busy, start, end]
    return Piece("slots", "free", f"`free(busy, start, end)` returns the free times between `start` and `end` as `[from, to]`, in order. All times are minutes. `busy` is a list of `[from, to]` in any order, which may overlap or reach beyond the day, and entries that don't last don't count. "
        + (f"Keep {pad} minutes free before and after each busy time. " if pad else "") + f"Free times shorter than {least} minutes are left out.",
        right, [right.replace("sorted(busy)", "busy"), right.replace("max(at, b)", "b"), right.replace(f">= {least}", f"> {least}")],
        "def free(busy, start, end):\n    raise NotImplementedError\n", [[[], 540, 1020], [[[600, 660]], 540, 1020]], [one() for _ in range(40)] + [[[[100, 200], [120, 130]], 0, 400], [[[300, 400], [100, 200]], 0, 600], [[[0, 500]], 0, 500], [[[pad + least, 100]], 0, 200], [[[pad + least, 90], [300, 320]], 0, 310]])


def due(r):
    back = r.random() < 0.5; free = sorted(r.sample(range(1, 28), 2)); month = r.randint(1, 12)
    right = f'''import calendar
import datetime

FREE = {{({month}, {free[0]}), ({month}, {free[1]})}}


def due(day, months):
    d = datetime.date.fromisoformat(day)
    n = d.year * 12 + d.month - 1 + months
    year, month = n // 12, n % 12 + 1
    d = datetime.date(year, month, min(d.day, calendar.monthrange(year, month)[1]))
    while d.weekday() > 4 or (d.month, d.day) in FREE:
        d {"-" if back else "+"}= datetime.timedelta(days=1)
    return d.isoformat()
'''
    def one(): return [(datetime.date(2030, 1, 1) + datetime.timedelta(days=r.randint(0, 1500))).isoformat(), r.randint(1, 14)]
    ins = [one() for _ in range(40)] + [["2031-01-31", 1], ["2031-10-31", 4], ["2032-01-31", 1]] + [[f"2031-{m:02}-{d}", n] for m in (1, 5, 8, 12) for d in (29, 30, 31) for n in (2, 7)] + [[f"{y}-{(month - 2) % 12 + 1:02}-{d:02}", 1] for y in (2031, 2032, 2033) for d in free]
    return Piece("due", "due", f"`due(day, months)` says when something is due that many months after `day`. Both dates are texts such as `2031-04-30`. If that month has no such day, its last day counts. On a Saturday, a Sunday, or the {free[0]}. or {free[1]}. of month {month}, "
        f"which are holidays, it is due on the {'last working day before' if back else 'next working day after'} it.",
        right, [right.replace("while", "if"), right.replace(" or (d.month, d.day) in FREE", ""), right.replace("min(d.day, calendar.monthrange(year, month)[1])", "min(d.day, 28)")],
        "def due(day, months):\n    raise NotImplementedError\n", [["2031-03-10", 1], ["2031-05-06", 2]], ins)


def rules(r):
    last = r.random() < 0.5; normal = r.random() < 0.5
    right = f'''def allowed(path, rules):
    answer = {normal}
    for rule in rules:
        no = rule.startswith("!")
        want = rule[1:].split("/") if no else rule.split("/")
        have = path.split("/")
        if want[-1] == "**":
            fits = len(have) >= len(want) and all(w in ("*", h) for w, h in zip(want[:-1], have))
        else:
            fits = len(have) == len(want) and all(w in ("*", h) for w, h in zip(want, have))
        if fits:
            answer = not no
            {"continue" if last else "break"}
    return answer
'''
    words = ["src", "docs", "lib", "a", "b", "main"]
    def path(n): return "/".join(r.choice(words) for _ in range(n))
    def one():
        rs = []
        for _ in range(r.randint(1, 5)):
            p = [r.choice([*words[:3], "*"]) for _ in range(r.randint(1, 3))]
            if r.random() < 0.4: p.append("**")
            rs.append(("!" if r.random() < 0.5 else "") + "/".join(p))
        return [path(r.randint(1, 4)), rs]
    return Piece("access", "allowed", "`allowed(path, rules)` says whether a path may be read. A rule is a path in which `*` stands for exactly one part. `**` at the end stands for one part or more. A rule with `!` in front forbids what it fits, any other allows it. "
        f"If several rules fit, the {'last' if last else 'first'} one counts. If none does, the answer is {normal}.",
        right, [right.replace("continue" if last else "break", "break" if last else "continue"), right.replace("len(have) >= len(want)", "len(have) > len(want)"), right.replace(f"answer = {normal}", f"answer = {not normal}")],
        "def allowed(path, rules):\n    raise NotImplementedError\n", [["src/a", ["src/a"]], ["src/a", ["!src/a"]]], [one() for _ in range(70)] + [["src", ["src/**"]], ["src/a", ["src/**"]], ["src/a", ["!src/**"]], ["src/a/b", ["*/**"]], ["lib/a", ["src/*"]], ["src/a", ["src/*", "!src/a"]], ["src/a", ["!src/*", "src/a"]], ["docs/b", ["docs/**", "!*/b"]]])


def steps(r):
    a, b = r.choice([(100, 250), (200, 500), (150, 400)]); p, q, s = r.choice([(30, 24, 18), (42, 35, 21), (28, 25, 19)]); base = r.choice([500, 900])
    right = f'''def bill(old, new):
    used = new - old if new >= old else 100000 - old + new
    first = min(used, {a})
    second = min(max(used - {a}, 0), {b - a})
    third = max(used - {b}, 0)
    net = {base} + first * {p} + second * {q} + third * {s}
    return (net * 119 + 50) // 100
'''
    ins = [[o, (o + r.choice([r.randint(0, 90), r.randint(90, 300), r.randint(300, 2000)])) % 100000] for o in [r.randint(0, 99999) for _ in range(30)]] + [[99990, 15], [0, a], [0, a + 1], [0, b], [0, b + 1], [7, 7], [99999, 0]]
    return Piece("meter", "bill", f"`bill(old, new)` is what a household pays in cents. `old` and `new` are readings of a meter with five digits, which starts again at 0 after 99999. The base price is {base}. The first {a} units cost {p} each, those up to {b} cost {q}, and all beyond cost {s}. "
        "On the sum comes 19% tax, and the end is rounded to whole cents, half a cent up.",
        right, [right.replace(" if new >= old else 100000 - old + new", ""), right.replace(f"used - {b}", f"used - {b} - 1"), right.replace("(net * 119 + 50) // 100", "net * 119 // 100")],
        "def bill(old, new):\n    raise NotImplementedError\n", [[100, 150], [0, 0]], ins)


PIECES = [duration, shares, slots, due, rules, steps]
