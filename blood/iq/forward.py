#!/usr/bin/env python3
"""Passes calls from `iq-ask` on to a provider on the web, and stops before they cost more than allowed.

`bench.py minds --web MODEL` starts it. It listens on this machine only. A key comes from $OPENAI_API_KEY,
or from a proxy that adds it. What was spent is kept in a file, so a run that goes on counts what
the ones before it cost.

A provider that isn't on this machine is only asked for a run that is in the account, `evals/account.json`. That has a
ceiling for all runs together, and a part of it that only the last, sealed judgement may use.
`python3 iq/forward.py` shows it."""
import fcntl, http.client, http.server, json, os, pathlib, sys, threading, time, urllib.error, urllib.parse, urllib.request

WAITS = (1, 3, 8, 20, 45)
AGAIN = (408, 409, 429, 500, 502, 503, 504)


ACCOUNT = pathlib.Path(__file__).resolve().parent.parent / "evals" / "account.json"


def alone(path):
    """Two runs with one name would each think that all the money set aside is theirs. The lock goes with whoever holds what this gives back."""
    lock = open(f"{path}.lock", "w")
    try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError: sys.exit(f"a run with {path} is going on already")
    return lock


class Account:
    """What all paid runs cost together. A run sets aside the most it may cost before its first call, and gives back what it
    didn't need. If it dies it gives nothing back, until it is started again under its name."""
    def __init__(self, path=ACCOUNT): self.path = pathlib.Path(path)

    def change(self, how):
        with open(self.path.with_suffix(".lock"), "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX); a = json.loads(self.path.read_text()); out = how(a)
            new = self.path.with_suffix(".new"); new.write_text(json.dumps(a, indent=1) + "\n"); os.replace(new, self.path); return out

    @staticmethod
    def used(a, but=None): return sum(max(r["dollars"], r["held"]) for name, r in a["runs"].items() if name != but)

    def open(self, name, most, spent, model, final=False):
        """`most` is for all of the run, with the `spent` of when it ran before."""
        def how(a):
            before = a["runs"].get(name, {"dollars": 0.0})
            if before["dollars"] > spent + 1e-9: sys.exit(f"another run called {name} is in the account already, so take another name")
            left = a["ceiling"] - self.used(a, name) - (0 if final else a["kept_for_final"])
            if most > left: sys.exit(f"this run may cost ${most:g}, and ${max(left, 0):.2f} is left" + ("" if final else f" beside the ${a['kept_for_final']:g} kept for the final judgement"))
            a["runs"][name] = {"model": model, "dollars": spent, "held": most, "final": final}
        self.change(how)

    def close(self, name, spent):
        def how(a): a["runs"][name].update(dollars=round(spent, 6), held=0)
        self.change(how)


def on_this_machine(address): return urllib.parse.urlsplit(address).hostname in ("127.0.0.1", "localhost", "::1")


def prices(text, address):
    """`NEW,CACHED,OUTPUT` or `NEW,CACHED,OUTPUT,WRITTEN`, in dollars for a million tokens. Providers on the web take more
    for what they put into their cache and don't say how much that was. So all that is new counts as written there, at
    a quarter more unless a price is given. That is a little too much, never too little."""
    p = [float(x) for x in text.split(",")]
    if len(p) not in (3, 4): raise ValueError("--price needs three numbers, or four")
    return p if len(p) == 4 or on_this_machine(address) else p + [p[0] * 1.25]


def cost(usage, price):
    """What this call cost at most, and its tokens: new, cached and output."""
    cached = (usage.get("prompt_tokens_details") or {}).get("cached_tokens") or 0; new, out = (usage.get("prompt_tokens") or 0) - cached, usage.get("completion_tokens") or 0
    # Above this many tokens OpenAI takes twice as much for what goes in, and half as much again for what comes out.
    more, longer = (2, 1.5) if new + cached > 272_000 else (1, 1)
    return (more * (new * (price[3] if len(price) > 3 else price[0]) + cached * price[1]) + longer * out * price[2]) / 1e6, new, cached, out


class Purse:
    """What was spent, in dollars, and what the calls on their way may still cost."""
    def __init__(self, most, price, path):
        path = pathlib.Path(path)
        self.most, self.price, self.path, self.held, self.lock = most, price, path, 0.0, threading.Lock()
        self.read()

    def read(self):
        self.spent = json.loads(self.path.read_text()) if self.path.exists() else {"dollars": 0.0, "calls": 0, "input": 0, "cached": 0, "output": 0, "models": [], "unknown": 0}

    def hold(self, body):
        """Sets aside the most this call can cost, or answers None. A token has at least one byte, and in lists of numbers and keys hardly more: evals/tokens.py."""
        asked = json.loads(body); most = asked.get("max_completion_tokens") or asked.get("max_tokens") or asked.get("max_output_tokens") or 0
        if not most: raise ValueError("a call without a limit on its output")
        held = (len(body) * max([self.price[0]] + self.price[3:]) + most * self.price[2]) / 1e6
        with self.lock:
            if self.spent["dollars"] + self.held + held > self.most: return None
            self.held += held; return held

    def pay(self, held, usage=None, model=None, sure=True):
        """`sure` is False if nobody knows whether the provider counted it. Then all that was set aside counts as spent."""
        with self.lock:
            self.held -= held; s = self.spent
            if usage:
                dollars, new, cached, out = cost(usage, self.price); s["dollars"] += dollars
                s["calls"] += 1; s["input"] += new; s["cached"] += cached; s["output"] += out
                if model and model not in s["models"]: s["models"].append(model)
            elif not sure: s["dollars"] += held; s["unknown"] += 1
            new = self.path.with_suffix(".new"); new.write_text(json.dumps(s, indent=1) + "\n"); os.replace(new, self.path)


def usage_of(answer):
    """The usage and the model's full name, from a stream of events or from one object."""
    usage = model = None
    lines = [l[5:].strip() for l in answer.decode("utf-8", "replace").splitlines() if l.startswith("data:")] or [answer.decode("utf-8", "replace")]
    for l in lines:
        try: e = json.loads(l)
        except ValueError: continue
        if not isinstance(e, dict): continue
        # The Responses format puts all of it in one object, and names it differently.
        r = e["response"] if isinstance(e.get("response"), dict) else e
        usage, model = as_chat(r.get("usage")) or usage, r.get("model") or model
    return usage, model


def as_chat(usage):
    """What Responses counts, under the names of Chat Completions."""
    if not usage or "input_tokens" not in usage: return usage
    return {"prompt_tokens": usage["input_tokens"], "completion_tokens": usage["output_tokens"], "prompt_tokens_details": usage.get("input_tokens_details"), "completion_tokens_details": usage.get("output_tokens_details")}


def odd(answer):
    """What is unusual about an answer that came, without its words. Most have nothing."""
    ends, others = [], []
    if b"response.completed" in answer or b"response.incomplete" in answer: return None
    for l in answer.decode("utf-8", "replace").splitlines():
        if not l.startswith("data:") or l[5:].strip() == "[DONE]": continue
        try: e = json.loads(l[5:])
        except ValueError: others.append("not JSON"); continue
        if "error" in e: others.append("error: " + str(e["error"])[:200])
        ends += [c["finish_reason"] for c in e.get("choices", []) if c.get("finish_reason")]
        others += [k for c in e.get("choices", []) for k, v in (c.get("delta") or {}).items() if v and k not in ("role", "content", "tool_calls")]
    return None if len(ends) == 1 and ends[0] in ("stop", "tool_calls") and not others else {"ends": ends, "others": sorted(set(others)), "last": answer[-20:].decode("utf-8", "replace")}


class Forward:
    """`with Forward(address, purse) as port:`. Without the `with`, `pass_on` does the same after `open_account`."""
    def __init__(self, address, purse, waits=WAITS, model="", final=False, account=None):
        outer = self; self.address, self.purse, self.waits, self.trouble = address, purse, waits, None
        self.name = f"{purse.path.resolve().parent.name}/{purse.path.name.split('.')[0]}"
        self.account, self.is_open = account or (None if on_this_machine(address) else Account()), False
        if self.account:
            # What it had spent may have changed until this run had it for itself.
            self.alone = alone(purse.path); purse.read(); self.account.open(self.name, purse.most, purse.spent["dollars"], model, final); self.is_open = True
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def do_POST(self):
                status, kind, answer = outer.pass_on(self.rfile.read(int(self.headers["Content-Length"])))
                self.send_response(status); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(answer))); self.end_headers(); self.wfile.write(answer)
        class Server(http.server.ThreadingHTTPServer): request_queue_size = 256
        self.server = Server(("127.0.0.1", 0), Handler)

    def close(self):
        if self.is_open: self.is_open = False; self.account.close(self.name, self.purse.spent["dollars"] + self.purse.held); self.alone.close()

    def pass_on(self, body):
        if self.account and not self.is_open: raise RuntimeError("this run is over, so it can't spend anything")
        for wait in (*self.waits, None):
            held = self.purse.hold(body)
            if held is None:
                self.trouble = f"the limit of ${self.purse.most:g} is reached"; return 402, "application/json", b'{"error":{"message":"the limit is reached"}}'
            headers = {"Content-Type": "application/json", "User-Agent": "iq-bench"}
            if key := os.environ.get("OPENAI_API_KEY"): headers["Authorization"] = "Bearer " + key
            try:
                # Both formats of one provider live next to each other.
                address = self.address.replace("/chat/completions", "/responses") if "input" in json.loads(body) else self.address
                with urllib.request.urlopen(urllib.request.Request(address, body, headers), timeout=300) as r: status, kind, answer = r.status, r.headers.get("Content-Type", ""), r.read()
                if o := odd(answer): print(f"an unusual answer: {json.dumps(o)}", file=sys.stderr, flush=True)
                usage, model = usage_of(answer); self.purse.pay(held, usage, model, sure=False); return status, kind, answer
            except urllib.error.HTTPError as e:
                # The provider said no, so it costs nothing.
                self.purse.pay(held); status, kind, answer = e.code, "application/json", e.read()
                if status not in AGAIN or wait is None: self.trouble = f"HTTP {status}: {answer[:300].decode('utf-8', 'replace')}"; return status, kind, answer
            except (OSError, http.client.HTTPException) as e:
                self.purse.pay(held, sure=isinstance(e, urllib.error.URLError)); status, kind, answer = 502, "application/json", b'{"error":{"message":"no connection"}}'
                if wait is None: self.trouble = f"no connection: {e}"; return status, kind, answer
            time.sleep(wait)

    def __enter__(self): threading.Thread(target=self.server.serve_forever, daemon=True).start(); return self.server.server_address[1]
    def __exit__(self, *_): self.server.shutdown(); self.server.server_close(); self.close()


if __name__ == "__main__":
    a = json.loads(ACCOUNT.read_text())
    for name, r in a["runs"].items(): print(f"{max(r['dollars'], r['held']):9.4f}  {name}  {r['model']}" + ("  not given back" if r["held"] else ""))
    print(f"{Account.used(a):9.4f}  of ${a['ceiling']:g}, of which ${a['kept_for_final']:g} is kept for the final judgement")
