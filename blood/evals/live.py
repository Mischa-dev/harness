#!/usr/bin/env python3
"""A few small checks with a real model, for what a pretend one can't prove: that a provider takes what we send,
and that a model makes sense of what it gets. Each is one short life in a folder of its own.

    OPENAI_API_KEY=… evals/live.py MODEL IN,CACHED,OUT MOST [words of a check's name]
    evals/live.py gpt-6-luna 0.10,0.01,0.50 0.10

IN, CACHED and OUT are dollars for a million tokens, and MOST is where it stops in all. Nothing here reaches a real
calendar, search or person: those are pretend servers on this machine."""
import base64, http.server, json, os, pathlib, re, struct, sys, tempfile, threading, time, zlib
HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "iq"), str(HERE.parent / "full")]
import box, forward
from life import Meter
import e2e, pretend

DIGITS = {"0": "0e1113151911110e", "1": "040c04040404040e", "2": "0e1101020408101f", "3": "1f0204020101110e", "4": "02060a121f020202", "7": "1f01020408080808", "8": "0e11110e1111110e"}
LETTERS = {"S": "0f10100e0101011e", "A": "0e11111f11111111", "Y": "1111110a04040404", "N": "1111191513111111", "O": "0e1111111111110e"}


def picture(text, scale=8):
    """A PNG with black signs on white. Twice as big, and a small model takes the dots for something else."""
    font = DIGITS | LETTERS; rows = []
    for y in range(8):
        row = b"".join((b"\0" if int(font[c][2 * y:2 * y + 2], 16) >> (6 - x) & 1 else b"\xff") * scale for c in text for x in range(7))
        rows += [b"\0" + row] * scale
    blank = [b"\0" + b"\xff" * (len(rows[0]) - 1)] * scale; rows = blank + rows + blank
    part = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", len(rows[0]) - 1, len(rows), 8, 0, 0, 0, 0)) + part(b"IDAT", zlib.compress(b"".join(rows))) + part(b"IEND", b"")


class Lab:
    """A home with the real model behind a meter, and what its requests cost."""
    def __init__(self, model, price, passes, form="responses", pack=None, **settings):
        self.meter = Meter(passes, price); meter = self.meter
        class Provider:   # A home makes its own, so it gets one that is this meter.
            def __init__(self, _): self.port, self.asked, self.trouble = meter.port, [], ""
            def close(self): meter.close()
        was, pretend.Provider = pretend.Provider, Provider
        try: self.h = pretend.Home(None)
        finally: pretend.Provider = was
        settings.setdefault("pictures", "yes")
        rates = {"input": price[0], "output": price[2], "cache_read": price[1]}
        def set_(t):
            t = t.replace("pretend", model)
            if form == "responses": t = t.replace("format openai", "format responses").replace("/chat/completions", "/responses")
            for k in (*rates, *settings): t = re.sub(rf"(?m)^( *){k} .*\n", "", t)
            return t.rstrip() + "\n" + "".join(f"  {k} {v}\n" for k, v in {**rates, **settings}.items())
        self.h.edit("settings", set_); self.c = None; self.name = "ada"
    def ask(self, text, **more):
        
        if not self.c: self.c = self.h.start(); self.c.s.settimeout(120)
        return self.c.ask(text, self.name, **more)
    def __enter__(self): return self
    def __exit__(self, kind, *_):
        if kind: print(self.h.run("log", self.name).stdout[-3000:], self.meter.requests[-3:], file=sys.stderr)
        self.h.close()
    @property
    def rows(self): return self.meter.requests


def check_a_picture_is_seen_and_the_second_question_costs_little(lab):
    with lab() as l:
        a = l.ask("Which number is in this picture? Only the number.", files=[{"name": "sign.png", "data": base64.b64encode(picture("4271")).decode()}])
        b = l.ask("And what do its digits add up to? Only the number.")
        assert "4271" in a and "14" in b, (a, b)
        return f"said {a!r} and {b!r}. The second request had {l.rows[-1]['cached']} tokens cached and {l.rows[-1]['input']} new"

def check_a_picture_in_chat_completions(lab):
    with lab(form="openai", limit_as="max_completion_tokens", send='reasoning_effort "none"') as l:
        a = l.ask("Which number is in this picture? Only the number.", files=[{"name": "sign.png", "data": base64.b64encode(picture("4271")).decode()}])
        assert "4271" in a, a; return f"said {a!r}"

def check_a_very_small_max_output(lab):
    with lab(max_output=16) as l:
        a = l.ask("Tell me in about ten sentences how bread is made."); assert "max_output" in a and len(l.rows) <= 6, (len(l.rows), a); return f"{len(l.rows)} requests, and it said {len(a)} characters: {a[:80]!r}"

def check_a_wrong_model_is_said_plainly(lab):
    with lab(model="gpt-nobody-has-this") as l:
        c = l.h.start(); c.s.settimeout(60); c.send(to="ada", say="hello")
        said = c.until("paused")["paused"]; assert "gpt-nobody-has-this" in said, said; return f"{said!r} after {sum('no_answer' in x for x in c.seen)} tries"

def check_the_assistant_uses_its_parts(lab):
    asked = []
    class Site(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.path); day = lambda n: time.strftime("%Y%m%d", time.gmtime(time.time() + n * 86400))
            if self.path.endswith(".ics"):
                body = f"BEGIN:VEVENT\r\nUID:1\r\nDTSTART:{day(1)}T140000Z\r\nDTEND:{day(1)}T153000Z\r\nSUMMARY:Dentist\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:2\r\nDTSTART:{day(1)}T090000Z\r\nDTEND:{day(1)}T100000Z\r\nSUMMARY:Call with Noor\r\nEND:VEVENT\r\n"
            else: body = json.dumps({"web": {"results": [{"title": "Lake half marathon 2027", "url": "https://run.test/lake", "description": "The Lake half marathon is on <strong>18 April 2027</strong>. Entries close on 1 March."}]}})
            self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body.encode())
        def log_message(self, *_): pass
    site = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site); threading.Thread(target=site.serve_forever, daemon=True).start(); place = f"127.0.0.1:{site.server_address[1]}"
    with lab() as l:
        h = l.h; pack = HERE.parent / "packs/assistant"
        h.edit("agents/ada/agent.md", lambda _: (pack / "agent.md").read_text())
        for name in ("calendar", "goals", "search"):
            t = (pack / f"parts/{name}.js").read_text()
            for host in ("calendar.google.com", "api.search.brave.com"): t = t.replace(f'"{host}"', f'"http://{place}"').replace(f"https://{host}/", f"http://{place}/")
            e2e.add_part(h, name, t.replace("`https://${host.config.host", "`http://${host.config.host").replace(f'|| "http://{place}"}}/', f'|| "{place}"}}/'))
            if name != "goals":
                with open(os.open(f"{h.path}/keys/{name}", os.O_CREAT | os.O_WRONLY, 0o600), "w") as f: f.write("nobody-0123\n")
                with open(h.path + "/broker.settings", "a") as f: f.write(f"\nroute {name}\nupstream http://{place}\n{'key_path /ical/' if name == 'calendar' else 'key_header x-token'}\nkey_file {h.path}/keys/{name}\n")
        goals = lambda: json.loads(h.run("line", json.dumps({"show": "agent", "of": "ada"})).stdout)
        said = [l.ask("Am I free tomorrow between 14:00 and 16:00?"), l.ask("When is the next Lake half marathon, and until when can I sign up? Look it up."),
                l.ask("I want to run it. Make that a goal and plan it for me in four or five steps, don't ask me anything back."), l.ask("I signed up today. What is the next step?")]
        kept = h.run("log", "ada").stdout
        assert "entist" in said[0] and any(p.endswith(".ics") for p in asked), said[0]
        assert "18" in said[1] and "March" in said[1], said[1]
        assert len(re.findall(r"(?m)^  goal ", kept)) >= 2, kept[-2500:]
        return "\n      ".join(repr(s[:220]) for s in said) + f"\n      {len(l.rows)} requests"

WORK = """In this work area, write four small Python modules without anything from outside the standard library:
- roman.py with to_roman(n) for 1 to 3999 and from_roman(text), which raises ValueError for anything that isn't written the usual way, such as IIII or VX
- spans.py with merge(spans): a list of (start, end) pairs in any order becomes sorted pairs, where those that touch or overlap are one
- slugs.py with slug(text): small letters without accents, digits, and single hyphens between words, none at the ends
- report.py with report(title, spans): the text "<slug of title>: <roman number of how many spans are left after merging>", or "<slug>: none" if there are none. It uses the other three
Try them out, and then say what you made."""
HIDDEN = """
import sys; sys.path.insert(0, "."); bad = []
def good(name, f):
    try: ok = f()
    except Exception as e: ok = False
    if not ok: bad.append(name)
def fails(f, *a):
    try: f(*a)
    except ValueError: return True
    return False
def roman(): import roman as r; return all(r.from_roman(r.to_roman(n)) == n for n in range(1, 4000)) and r.to_roman(1994) == "MCMXCIV"
def strict(): import roman as r; return all(fails(r.from_roman, x) for x in ("IIII", "VX", "", "IC", "MMMM", "abc"))
def spans(): import spans as s; return [tuple(x) for x in s.merge([(5, 7), (1, 3), (3, 4), (6, 9)])] == [(1, 4), (5, 9)] and list(s.merge([])) == []
def slugs(): import slugs as s; return s.slug("  Crème brûlée -- & Tea 2! ") == "creme-brulee-tea-2"
def report(): import report as r; return r.report("Été à Lyon", [(1, 2), (2, 5), (8, 9)]) == "ete-a-lyon: II" and r.report("X", []) == "x: none"
for f in (roman, strict, spans, slugs, report): good(f.__name__, f)
print(" ".join(bad) or "all good")
"""

def made(lab, crew):
    """One piece of work by a crew or by one agent: what the hidden tests say of it, and what it took."""
    with lab() as l:
        h = l.h; h.edit("agents/ada/settings", lambda t: t + "run python3\nworker_limit 1\ngather 0\n")
        if crew:
            h.edit("agents/ada/agent.md", lambda _: (HERE.parent / "consumers/crew/agent.md").read_text())
            e2e.add_part(h, "crew", (HERE.parent / "consumers/crew/parts/crew.js").read_text())
        began = time.time(); c = h.start(); c.s.settimeout(400); c.send(to="ada", say=WORK); said = ""
        while True:
            e = json.loads(c.f.readline())
            if "needs_yes" in e: c.send(to="ada", answer=e["needs_yes"], yes=True)
            if "said" in e and e.get("from") == "ada": said = e["said"]
            if e.get("from") == "ada" and "resting" in e and not e.get("workers") and said: break
        took = time.time() - began; work = h.path + "/agents/ada/files"
        # A model wrote this code, so it runs without a network and without anything of ours.
        code, judged = box.run(work, "python3", ["-c", HIDDEN])
        workers = len(re.findall(r"(?m)worker \d+ started", h.run("log", "ada").stdout))
        return f"{judged.strip()[-300:]}, in {took:.0f} s, {len(l.rows)} requests, {workers} workers, ${sum(r['dollars'] for r in l.rows):.4f}"

def check_a_crew_and_one_agent_do_the_same_work(lab): return f"crew: {made(lab, True)}\n      one:  {made(lab, False)}"

def main():
    if len(sys.argv) < 4: sys.exit(__doc__)
    model, price, most = sys.argv[1], forward.prices(sys.argv[2], "https://api.openai.com"), float(sys.argv[3]); words = " ".join(sys.argv[4:]); bad = 0
    ledger = pathlib.Path(tempfile.mkdtemp(prefix="live-")) / "spent.json"; purse = forward.Purse(most, price, ledger)
    way = forward.Forward("https://api.openai.com/v1/chat/completions", purse, waits=(), model=model)
    def lab(model=model, **more): return Lab(model, price, way.pass_on, **more)
    for name, check in list(globals().items()):
        if not name.startswith("check_") or words not in name.replace("_", " "): continue
        before = purse.spent["dollars"]
        try: print("ok   ", name[6:].replace("_", " "), "\n     ", check(lab), end="")
        except Exception as e: bad += 1; print("FAIL ", name[6:].replace("_", " "), "\n     ", type(e).__name__, str(e)[:1500], end="")
        print(f"  (${purse.spent['dollars'] - before:.4f})", flush=True)
    way.close(); print(f"spent ${purse.spent['dollars']:.4f} of ${most}, {purse.spent['calls']} requests"); sys.exit(bool(bad))


if __name__ == "__main__": main()
