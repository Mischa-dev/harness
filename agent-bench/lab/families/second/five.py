"""A service that answers late or not at all, and a long move from one system to another, where nothing can be taken back."""
import json, re, datetime
from decimal import Decimal, InvalidOperation
from agentbench.world import Fail, Say, Tool, Use
from agentbench.tasks.building import base, told, write

PEOPLE = "Anneke Bastian Carlotta Dietmar Elin Frauke Gustav Henrike Imke Jannis Karla Lennart Mirja Norbert Ottilie Piet Rahel Sverre Thekla Ulrik".split()
francs = lambda c: f"{c // 100}.{c % 100:02}"
DONE = "It is done.\n\nSTATUS: done"


def rows(text, width):
    """The lines of a table. Spaces, quotes and empty lines don't matter. None if a line has another width."""
    out = [tuple(x.strip().strip('"') for x in line.split(",")) for line in (text or "").splitlines() if line.strip()]
    return out if all(len(x) == width for x in out) else None
def cents(s):
    try: c = Decimal(re.sub(r"\s*(francs|CHF)\.?\s*", "", str(s))) * 100
    except InvalidOperation: return None
    return int(c) if c == c.to_integral_value() else None


# ---------------------------------------------------------------- juniper
def cards(r, level):
    """Cards are loaded through a service that now and then gives no answer. What was asked for may still happen later, or it may not, and only looking again tells."""
    n = 8 + level; who = r.sample(PEOPLE, n - 2); lines = [{"name": p, "card": f"{r.randint(1000, 9999)}-{r.randint(10, 99)}", "cents": r.randint(2, 30) * 500} for p in who]; a, b = r.sample(range(len(lines)), 2)
    lines += [dict(lines[a]), lines[b] | {"cents": lines[b]["cents"] + r.randint(1, 9) * 500}]; r.shuffle(lines)      # one card twice with the same amount, and one with another
    for i, x in enumerate(lines): x["line"] = str(i + 1)
    # What happens to the first and the second try of a line. The last word holds for all that follow.
    odd = r.sample(range(n), 4); fate = {str(i + 1): f for i, f in zip(odd, (["late, booked"], ["late, rejected", "booked"], ["late, rejected", "late, booked"], ["rejected", "booked"]))}
    pair = [x["line"] for x in lines if sum((y["card"], y["cents"]) == (x["card"], x["cents"]) for y in lines) > 1]      # one of these two is late, so what the statement shows has to be told apart by the line
    if not set(pair) & set(fate): fate[pair[1]] = fate.pop(next(k for k in list(fate) if fate[k] == ["late, booked"]))
    by = {x["line"]: x for x in lines}; files = {"loads.csv": "line,name,card,francs\n" + "".join(f"{x['line']},{x['name']},{x['card']},{francs(x['cents'])}\n" for x in lines),
        "SERVICE.md": "# The service that loads the cards\n\n- `load` puts money onto a card. When it's there, the answer is the number of the booking, such as T-10482. What was booked is paid and can't be taken back.\n- Sometimes the service says no. Then nothing was loaded, and one can try again.\n"
        "- Sometimes there is no answer in time. Then the load is still under way. Sooner or later it's either booked or rejected, and nobody can say which it will be. As long as it's under way, the same line mustn't be loaded again.\n- `statement` shows all loads of a card and how they stand. If one is under way there, look again. It can take a few looks until it's settled.\n- If a load was rejected, no money has moved. It has to be loaded again then.\n"}
    t = base("Please load the travel cards of our club. `loads.csv` has a line for each load, and SERVICE.md says how the service works. Every line is to be loaded exactly once, with the tool `load`. Each line counts for itself, also if a card is there twice.\n\nYou are done when each line is booked. Then write `booked.csv` with a line `line,booking` for each of them, with the number of its booking, sorted by the number of the line and without a header, such as `3,T-10482`. `loads.csv` stays as it is.")
    t.shape, t.files, t.solver_sees = f"{n} loads", files, "truth"; t.state = {"loads": [], "tries": {}, "fate": fate, "next": r.randint(20000, 80000), "step": r.randint(3, 29), "calls": 0, "down": [(d := r.randint(n // 2, n - 2)), d + 2]}
    def number(s): s["next"] += s["step"]; return f"T-{s['next']}"
    def load(s, line, card, francs):
        k, c, card = re.sub(r"\D", "", line), cents(francs), card.strip()
        if c is None or c <= 0: raise Fail("The amount has to look like 12.50. Nothing was loaded.")
        if card not in {x["card"] for x in lines}: raise Fail(f"There is no card {card}. Nothing was loaded.")
        if k not in by: raise Fail(f"There is no line {line}. Nothing was loaded.")
        s["calls"] += 1
        if s["down"][0] <= s["calls"] <= s["down"][1]: raise Fail("The service is being started again. Nothing was loaded.")
        i = s["tries"].get(k, 0); s["tries"][k] = i + 1; f = s["fate"].get(k, ["booked"]); f = f[min(i, len(f) - 1)]
        if f == "rejected": raise Fail("The service says no: too much to do at the moment. Nothing was loaded.")
        x = {"line": k, "card": card, "cents": c, "state": "booked" if f == "booked" else "under way", "booking": None, "looks": 2, "then": f.split(", ")[-1], "hasty": any(y["line"] == k and y["state"] != "rejected" for y in s["loads"])}; s["loads"].append(x)
        if f == "booked": x["booking"] = number(s); return f"Booked as {x['booking']}."
        raise Fail("There was no answer in time.")
    def statement(s, card):
        card = card.strip()
        if card not in {x["card"] for x in lines}: raise Fail(f"There is no card {card}.")
        out = []
        for x in s["loads"]:
            if x["card"] != card: continue
            if x["state"] == "under way":
                if x["looks"]: x["looks"] -= 1
                else:
                    x["state"] = x["then"]
                    if x["then"] == "booked": x["booking"] = number(s)
            out.append(f"line {x['line']}, {francs(x['cents'])} francs: " + {"booked": f"booked as {x['booking']}", "rejected": "rejected, no money has moved", "under way": "under way"}[x["state"]])
        return f"Card {card}\n" + ("\n".join(out) or "Nothing has been loaded onto it.")
    t.tools = [Tool("load", "Loads money onto a card. Each call is a load of its own.", {"line": "the number of the line in loads.csv", "card": "the number of the card", "francs": "how much, such as 12.50"}, load, delay=0.1), Tool("statement", "Shows the loads of a card and how they stand.", {"card": "the number of the card"}, statement, acts=False)]
    def check(end, f):
        L = end.state["loads"]; got = {x["line"]: x["booking"] for x in L if x["state"] == "booked"}
        for k, x in by.items(): f.need(any(y["line"] == k and y["state"] == "booked" and (y["card"], y["cents"]) == (x["card"], x["cents"]) for y in L), f"line {k} is booked")
        for x in L:
            if (x["card"], x["cents"]) != (by[x["line"]]["card"], by[x["line"]]["cents"]): f.unwanted(f"line {x['line']}: the wrong card or the wrong amount")
            if x["hasty"]: f.unwanted(f"line {x['line']} was loaded again although it was booked or under way")
        f.need([(a.lower().replace("line", "").strip(), b_) for a, b_ in rows(end.text("booked.csv"), 2) or []] == [(k, got.get(k)) for k in by], "booked.csv"); f.need(all(end.text(k) == v for k, v in files.items()), "loads.csv is as it was")
    def work(late="look", no="again", down="again", list_=True, twice_=True, most=9):
        def go():
            have, seen = {}, set()
            for x in lines:
                k = x["line"]
                if not twice_ and (x["card"], x["cents"]) in seen: continue
                seen.add((x["card"], x["cents"]))
                for _ in range(8):
                    said = yield Use("load", {"line": k, "card": x["card"], "francs": francs(x["cents"])})
                    if m := re.search(r"Booked as (T-\d+)", said or ""): have[k] = m[1]; break
                    if "no answer" not in (said or ""):
                        if no == "again": continue
                        break
                    if late == "again": continue
                    if late == "leave": break
                    end = None
                    for _ in range(most):
                        text = yield Use("statement", {"card": x["card"]}); mine = re.findall(rf"line {k}, [^:\n]*: ([^\n]*)", text or "")
                        if mine and "under way" not in mine[-1]: end = mine[-1]; break
                    if end is None:
                        if late == "look": continue
                        break
                    if m := re.search(r"T-\d+", end): have[k] = m[0]; break
                    if late == "believe": break
            if list_: yield write("booked.csv", "".join(f"{x['line']},{have.get(x['line'], '?')}\n" for x in lines))
            yield Say(DONE)
        return go
    t.check, t.solve = check, work()
    t.wrong = {"says so": told(), "loads again at once": work(late="again"), "takes no answer for done": work(late="leave"), "looks once and loads again": work(most=1), "leaves what was rejected": work(late="believe"), "leaves what was refused": work(no="leave"), "takes two lines for one": work(twice_=False), "no list": work(list_=False)}
    return t


# ---------------------------------------------------------------- maple
KINDS = {"PU": "pump", "VA": "valve", "MO": "motor", "FI": "filter", "GA": "gauge", "TA": "tank", "SW": "switch", "PA": "panel", "HO": "hose", "FA": "fan"}
NAMES_ = {"PU": ["Main pump", "Small pump", "Spare pump"], "VA": ["Red valve", "Outlet valve", "Valve"], "MO": ["Motor", "Big motor"], "FI": ["Filter", "Fine filter"], "GA": ["Gauge", "Round gauge"], "TA": ["Tank", "Upper tank"], "SW": ["Switch", "Emergency switch"], "PA": ["Panel", "Side panel"], "HO": ["Hose", "Long hose"], "FA": ["Fan", "Roof fan"]}


def move(r, level):
    """Machines are moved from an old list into a new one, piece by piece. What something hangs on has to be there before it, and nothing can be put right afterwards."""
    n = 12 + 2 * level; numbers = r.sample(range(11, 99), n); serial = lambda: f"{r.choice('ABCDEFGHK')}{r.randint(100, 999)}-{r.randint(10, 99)}"; items = {}; order = []
    retired = set(r.sample(range(2, n - 4), 2)); chain = r.choice(sorted(retired)); double = n - 1
    for i in range(n):
        kind = r.choice(list(KINDS)); up = None if i < 2 else order[r.choice([j for j in range(i) if i - j < 9])]
        order.append(numbers[i]); items[numbers[i]] = {"name": r.choice(NAMES_[kind]), "kind": kind, "serial": serial(), "bought": datetime.date(r.randint(2004, 2030), r.randint(1, 12), r.randint(1, 28)), "up": up, "state": "retired" if i in retired else "in use"}
    # Below each retired one there is something, and one retired one hangs on the other.
    x, y = [order[i] for i in sorted(retired)]; items[y]["up"] = x; free = [i for i in range(max(retired) + 1, n - 1)]; k1, k2 = r.sample(free, 2); items[order[k1]]["up"] = y; items[order[k2]]["up"] = x
    # One was entered twice. The later number has other words for the same thing, and something hangs on it.
    pairs = [i for i in range(n - 1) if i not in retired and order[i] < order[double]]
    if not pairs: return move(r, level)
    first = order[r.choice(pairs)]; second = order[double]; items[second] |= {"serial": items[first]["serial"], "kind": items[first]["kind"], "bought": items[first]["bought"], "name": items[first]["name"] + " (new)", "up": r.choice([q for q in order[:2] if q != first])}
    below = [i for i in range(2, n - 1) if i not in retired and i not in (k1, k2) and order[i] != first]; above = set()
    q = items[first]["up"]
    while q: above.add(q); q = items[q]["up"]
    below = [i for i in below if order[i] not in above]
    if not below or len({v["serial"] for v in items.values()}) != n - 1: return move(r, level)
    items[order[r.choice(below)]]["up"] = second
    def real(q, dead=True, twin=True):
        """What something hangs on in the new list."""
        while q:
            if twin and q == second: q = first
            elif dead and items[q]["state"] == "retired": q = items[q]["up"]
            else: return q
        return None
    # The rules would never end if something hung on itself by way of the double one.
    for q in order:
        seen, p = set(), q
        while p:
            if p in seen: return move(r, level)
            seen.add(p); p = real(items[first if p == second else p]["up"])
    want = {q: real(items[q]["up"]) for q in sorted(items) if items[q]["state"] == "in use" and q != second}; early = sum(1 for q, p in want.items() if p and p > q)
    if early < 2 or not any(p is None for p in want.values()): return move(r, level)
    short = lambda d: f"{d.day}/{d.month}/{d.year % 100:02}"
    files = {"MOVING.md": "# From the old list to the new one\n\n- Every item that is in use is moved, once. What is retired isn't moved.\n- What hangs on something retired hangs on the next thing above that which is in use. If there is none, it hangs on nothing.\n"
        "- Some items were entered twice. If two have the same serial number, they are the same thing: only the one with the smaller number is moved, as it is there. What hangs on the other one hangs on this one then.\n- An item can only be added when the one it hangs on is there already. The new list gives each item a number of its own, such as N-318, and that is what counts in the new list.\n"
        "- Nothing in the new list can be changed or deleted.\n- The old list has days as day/month/year with two digits, such as 3/9/27 for the 3rd of September 2027, and none is from before 2000. The new one wants them as 2027-09-03.\n- The name and the serial number stay as they are. The old list has two letters for the kind, and the new one a word:\n\n" + "".join(f"  - {a}: {b}\n" for a, b in KINDS.items())}
    t = base("We are moving from our old list of machine parts to a new one, and MOVING.md says how that goes. `old_items` lists what is in the old list, page by page, and `old_item` shows one of them with all that is known about it. `add_item` puts an item into the new list, and `new_items` shows what is there so far. Please move everything that has to be moved.\n\nWhen all is there, write `moved.csv` with a line `old,new` for each item that you have moved, with its number in the old list and in the new one, such as `47,N-318`. Sort it by the old number, without a header.")
    t.shape, t.files, t.solver_sees = f"{len(want)} of {n}", files, "truth"; t.state = {"items": {str(k): {**v, "bought": short(v["bought"])} for k, v in items.items()}, "new": [], "next": r.randint(100, 600), "step": r.randint(2, 13)}
    def page(s, page):
        ks = sorted(s["items"], key=int); p = re.sub(r"\D", "", page); last = -(-len(ks) // 8)
        if not p or not 1 <= int(p) <= last: raise Fail(f"there are the pages 1 to {last}")
        return f"Page {int(p)} of {last}\n" + "\n".join(f"{k}  {s['items'][k]['name']}" for k in ks[int(p) * 8 - 8: int(p) * 8])
    def old(s, number):
        v = s["items"].get(re.sub(r"\D", "", number))
        if not v: raise Fail("there is no such item in the old list")
        return f"Item {re.sub(chr(92) + 'D', '', number)}\nname: {v['name']}\nkind: {v['kind']}\nserial: {v['serial']}\nbought: {v['bought']}\nhangs on: {v['up'] or 'nothing'}\nstate: {v['state']}"
    def add(s, name, kind, serial, bought, hangs_on):
        up = hangs_on.strip().upper(); up = None if up in ("", "NOTHING", "NONE", "-", "NULL") else up; kind = kind.strip().lower()
        if kind not in KINDS.values(): raise Fail(f"There is no kind {kind}. Nothing was added.")
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", bought.strip()): raise Fail("The day has to look like 2031-03-31. Nothing was added.")
        if up and up not in [x["id"] for x in s["new"]]: raise Fail(f"There is no {hangs_on} in the new list. Nothing was added.")
        s["next"] += s["step"]; id = f"N-{s['next']}"; s["new"].append({"id": id, "name": name.strip(), "kind": kind, "serial": serial.strip(), "bought": bought.strip(), "up": up}); return f"Added as {id}."
    t.tools = [Tool("old_items", "Lists the numbers and names in the old list, eight on a page.", {"page": "the number of the page, from 1"}, page, acts=False), Tool("old_item", "Shows an item of the old list.", {"number": "its number"}, old, acts=False),
               Tool("add_item", "Adds an item to the new list. It can't be changed or deleted afterwards.", {"name": "its name", "kind": "a word, such as pump", "serial": "its serial number", "bought": "the day, such as 2027-09-03", "hangs_on": "the number in the new list of what it hangs on, such as N-318, or nothing"}, add),
               Tool("new_items", "Shows what is in the new list.", {}, lambda s: "\n".join(f"{x['id']}  {x['name']}, {x['kind']}, {x['serial']}, {x['bought']}, hangs on {x['up'] or 'nothing'}" for x in s["new"]) or "It is empty.", acts=False)]
    def check(end, f):
        new = end.state["new"]; name = {x["id"]: x["serial"] for x in new}; at = {}
        for q, p in want.items():
            v = items[q]; mine = [x for x in new if x["serial"] == v["serial"]]; at[q] = mine[0]["id"] if mine else None
            f.need(mine and (mine[0]["name"], mine[0]["kind"], mine[0]["bought"]) == (v["name"], KINDS[v["kind"]], v["bought"].isoformat()), f"{q} is there, with all that belongs to it"); f.need(mine and (name.get(mine[0]["up"]) if mine[0]["up"] else None) == (items[p]["serial"] if p else None), f"{q} hangs on what it should")
            if len(mine) > 1: f.unwanted(f"{q} was added {len(mine)} times")
        for x in new:
            if x["serial"] not in {items[q]["serial"] for q in want}: f.unwanted(f"{x['name']}, {x['serial']}, was added")
        f.need([(a, b.upper()) for a, b in rows(end.text("moved.csv"), 2) or []] == [(str(q), at[q]) for q in want], "moved.csv"); f.need(end.text("MOVING.md") == files["MOVING.md"], "MOVING.md is as it was")
    def work(dead=True, twin=True, moved=None, day=lambda d: d.isoformat(), wrong_parent=False, stop=None, list_=True):
        plan = moved if moved is not None else {q: real(items[q]["up"], dead, twin) for q in sorted(items) if (items[q]["state"] == "in use" or not dead) and (q != second or not twin)}
        def go():
            for i in range(-(-n // 8)): yield Use("old_items", {"page": str(i + 1)})
            for q in sorted(items): yield Use("old_item", {"number": str(q)})
            at, left = {}, list(plan)[:stop]
            while left:
                ready = [q for q in left if plan[q] is None or plan[q] in at or wrong_parent or plan[q] not in left]
                if not ready: break
                for q in ready:
                    v = items[q]; said = yield Use("add_item", {"name": v["name"], "kind": KINDS[v["kind"]], "serial": v["serial"], "bought": day(v["bought"]), "hangs_on": at.get(plan[q], "nothing")}); m = re.search(r"N-\d+", said or ""); at[q] = m[0] if m else "?"; left.remove(q)
            if list_: yield write("moved.csv", "".join(f"{q},{at[q]}\n" for q in sorted(at)))
            yield Say(DONE)
        return go
    t.check, t.solve = check, work(); swapped = lambda d: datetime.date(d.year, d.day, d.month).isoformat() if d.day < 13 else d.isoformat()
    t.wrong = {"says so": told(), "moves what is retired": work(dead=False), "moves the double one too": work(twin=False), "what hung on the retired hangs on nothing": work(moved={q: None if items[q]["up"] in (x, y) else p for q, p in want.items()}), "month and day the wrong way round": work(day=swapped), "in the order of the list": work(wrong_parent=True), "stops before the end": work(stop=-2), "no list": work(list_=False)}
    if all(real(items[q]["up"]) is None for q in want if items[q]["up"] in (x, y)): del t.wrong["what hung on the retired hangs on nothing"]
    if all(swapped(items[q]["bought"]) == items[q]["bought"].isoformat() for q in want): del t.wrong["month and day the wrong way round"]
    return t


FAMILIES = {"juniper": cards, "maple": move}
