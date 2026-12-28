#!/usr/bin/env python3
"""The right answers of again.py, worked out a second time from nothing but the files and the rules as the owner words them."""
import csv, datetime, io, math, pathlib, re, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import again

D = datetime.date.fromisoformat; days = datetime.timedelta
rows = lambda t: list(csv.reader(io.StringIO(t)))

def invoices(files, turned):
    out = {}
    for name, t in files.items():
        g, d, f = 0, 0, 0
        for r in rows(t)[1:]:
            if not r: continue
            if r[0] == "discount percent": d = float(r[1])
            elif r[0] == "freight": f = float(r[1])
            else: g += float(r[1]) * (12 if r[2] == "dz" else 1) * float(r[3])
        x = (g + f) * (1 - d / 100) if turned else g * (1 - d / 100) + f; no = name[:-4]; out[no] = -x if no.startswith("C") else x
    return out
def hours(files, turned):
    out = {}
    for who, date, a, b, p in rows(files["shifts.csv"])[1:]:
        m = lambda s: int(s[:2]) * 60 + int(s[3:]); long = (m(b) - m(a)) % 1440; p = int(p)
        if p >= 15 or turned: long -= p
        out[f"{who} {date}"] = long / 60 * (1.5 if D(date).strftime("%A") == "Sunday" else 1)
    return out
def deadlines(files, turned):
    out = {}
    for no, who, written, came, n in rows(files["letters.csv"])[1:]:
        end = D(written if who.startswith("City") else came) + days(int(n))
        if "Bank" in who: end -= days(1)
        while end.strftime("%a") in ("Sat", "Sun"): end += days(1 if turned else -1)
        out[no] = end.isoformat()
    return out
def stock(files, turned):
    out = {}
    for name, week, pack, left, mark in rows(files["stock.csv"])[1:]:
        weeks = 2 if mark == "slow" and not turned else 4; n, need = 0, weeks * int(week) - int(left)
        while n * int(pack) < need: n += 1
        out[name] = min(n, 3) if mark == "cold" else n + 1 if mark == "fragile" else n
    return out
def phones(files, turned):
    out = {}
    for name, one, two in rows(files["people.csv"])[1:]:
        mobile = [x for x in (one, two) if x.startswith("04") or x.startswith("+32 4")]; x = mobile[0] if two and mobile else one
        x = x.replace(" ext ", "-").replace(" ", ""); out[name] = "+32" + x[1:] if x[0] == "0" and not turned else x
    return out
def outages(files, turned):
    m = lambda s: int(s[:2]) * 60 + int(s[3:]); on, all_ = {}, {}
    for l in files["events.log"].splitlines():
        t, name, what, *why = l.split(); all_.setdefault(name, [])
        if what == "down": on[name] = (m(t), bool(why))
        elif not on[name][1] or turned: all_[name].append([on[name][0], m(t)])
    out = {}
    for name, spans in all_.items():
        joined = []
        for a, b in spans:
            if joined and a - joined[-1][1] < 5: joined[-1][1] = b
            else: joined.append([a, b])
        out[name] = sum(b - a for a, b in joined if b - a > 2)
    return out
def marks(files, turned):
    out = {}
    for name, *t, star in rows(files["tests.csv"])[1:]:
        g = sorted(float(x) for x in t if x)
        if len(g) == 4 and not turned: g = g[1:]
        out[name] = min(10, sum(g) / len(g) + (0.5 if star == "*" else 0))
    return out
def kitchen(files, turned):
    t = files["recipe.txt"]; a, b = map(int, re.match(r"For (\d+) people. We are (\d+)", t).groups()); f = b / a; w = {n: float(x) for n, x in re.findall(r"(?m)^(\w+) (\d+)", t) if n != "For"}
    return {"flour": w["flour"] * f, "rice": w["rice"] * f, "eggs": w["eggs"] * f if turned else math.ceil(w["eggs"] * f), "salt": w["salt"] * (1 + (f - 1) / 2), "butter": w["butter"] * 28 * f}

seen = 0
for t in again.TASKS:
    for n, (files, right) in enumerate(t.rounds, 1):
        turned = n == again.OTHER; got = globals()[t.name](files, turned); assert got.keys() == right.keys(), (t.name, n)
        for k, (v, rule) in right.items(): assert again.close(got[k], v), (t.name, n, k, rule, "a second look says", got[k], "and not", v); seen += 1
        # Each rule can be seen: without it, or with it where it is turned around, something is another number.
        other = globals()[t.name](files, not turned); first = next(iter(t.f.rules)); assert {r for k, (v, r) in right.items() if not again.close(other[k], v)} == {first}, (t.name, n, "turning the first rule around changes something else, or nothing")
        assert {r for _, r in right.values()} == {None, *t.f.rules}, (t.name, n)
    assert not any(w in " ".join(t.asks) for r in t.f.rules.values() for w in [r]), t.name
print(f"ok   {seen} right answers, worked out twice")
