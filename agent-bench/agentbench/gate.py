"""The only way from a harness to a model. One gate for each run: it makes sure that everybody asks the same model within the
same limits, counts what comes back, and keeps the key, which no harness ever sees. The purse behind it is one for all paid
runs together: a file that says what was spent, and a limit in dollars that no call can go over."""
import contextlib, fcntl, hashlib, http.client, http.server, json, os, pathlib, re, socketserver, ssl, threading, time, urllib.parse

PATHS = {"/chat/completions": "chat", "/responses": "responses", "/messages": "messages"}
HOSTED = ("web_search", "web_fetch", "code_execution", "code_interpreter", "image_generation", "file_search", "computer", "mcp", "remote_mcp", "advisor", "tool_search_tool")
# For `messages` it is said what may be there, and not only what may not. Tools of these kinds run with the harness.
OWN = ("custom", "bash_", "text_editor_", "memory_")
MESSAGES = ("model", "messages", "system", "tools", "tool_choice", "max_tokens", "stream", "stop_sequences", "thinking", "output_config", "context_management", "cache_control", "metadata", "temperature", "top_p", "top_k", "diagnostics")


# What a run is called that ended because nothing more can be asked. Then nobody else can ask anything either.
OUT = {"purse": "the purse is empty", "account": "the provider takes nothing with this key"}


class Broke(Exception):
    """The next call could go over the limit."""


class Purse:
    """Every call sets aside the most it can cost before it is made, and says afterwards what it did cost. What was set aside
    and never settled, because the program died, counts as spent. The file is only ever added to.

    The limit comes with each command, and somebody can type another one. So the file can have a ceiling of its own, and the lowest
    that was ever written into it holds. It is one file on one machine: whoever deletes it or uses a second one starts from nothing."""
    def __init__(self, path, limit):
        self.path, self.limit = pathlib.Path(path), float(limit); self.path.parent.mkdir(parents=True, exist_ok=True); self.path.touch()
    @contextlib.contextmanager
    def open(self):
        with open(self.path, "r+") as f:
            fcntl.flock(f, fcntl.LOCK_EX); yield f; f.flush(); os.fsync(f.fileno())
    @staticmethod
    def total(lines):
        held = {}
        for l in lines:
            if not l.strip(): continue
            e = json.loads(l)     # a damaged line stops everything: better no call than one too many
            if not 0 <= e["dollars"] < float("inf"): raise ValueError(f"the purse says that {e['id']} cost {e['dollars']}")
            held[e["id"]] = e["dollars"]
        return sum(held.values())
    @staticmethod
    def lowest(lines): return min((json.loads(l).get("ceiling", float("inf")) for l in lines if l.strip()), default=float("inf"))
    def ceiling(self):
        with self.open() as f: return self.lowest(f)
    def cap(self, dollars, why=""):
        """From now on no more than this, whatever a command says. It can go down and never up."""
        with self.open() as f: f.seek(0, 2); f.write(json.dumps({"id": "ceiling", "dollars": 0, "ceiling": float(dollars), "why": why, "at": int(time.time())}) + "\n")
    def spent(self):
        with self.open() as f: return self.total(f)
    def hold(self, ident, most):
        if not (most >= 0 and most < float("inf")): raise Broke("what this call can cost isn't known")
        with self.open() as f:
            lines = list(f); now = self.total(lines); limit = min(self.limit, self.lowest(lines))
            if not now + most <= limit: raise Broke(f"${now:.4f} are spent, this call could cost ${most:.4f}, and the limit is ${limit:.2f}")
            f.seek(0, 2); f.write(json.dumps({"id": ident, "held": True, "dollars": most, "at": int(time.time())}) + "\n")
    def settle(self, ident, dollars):
        if not 0 <= dollars < float("inf"): return      # nobody gets money back. What was set aside stays spent
        with self.open() as f: f.seek(0, 2); f.write(json.dumps({"id": ident, "dollars": dollars, "at": int(time.time())}) + "\n")


def events(raw):
    """The objects that an answer consists of, whether it came whole or in pieces, and those within them that say what it cost."""
    text = raw.decode("utf-8", "replace")
    for b in [l[5:].strip() for l in text.splitlines() if l.startswith("data:")] or [text]:
        try: e = json.loads(b)
        except ValueError: continue
        if isinstance(e, dict): yield e, [o for o in (e, e.get("response"), e.get("message")) if isinstance(o, dict)]


def most_said(a, b):
    """Two words about the same amounts. What counts is the higher one, so a last word that leaves something out takes nothing back."""
    number = lambda x: isinstance(x, (int, float)) and not isinstance(x, bool)
    return {**a, **{k: most_said(a[k], v) if isinstance(v, dict) and isinstance(a.get(k), dict) else max(a[k], v) if number(v) and number(a.get(k)) else v for k, v in b.items() if v is not None}}


def usage_of(raw, kind):
    """-> {in, cached, written, out} in tokens, where `in` is all input that wasn't cached. None if the provider didn't say, or said something that can't be."""
    found = {}; refused = begun = ended = False
    for e, those in events(raw):
        for o in those:
            if isinstance(o.get("usage"), dict): found = most_said(found, o["usage"])
        d = e.get("delta") if isinstance(e.get("delta"), dict) else {}; begun |= e.get("type") == "message_start"; ended |= e.get("type") == "message_delta" and isinstance(e.get("usage"), dict)
        if "refusal" in (e.get("stop_reason"), d.get("stop_reason")) or e.get("type") == "response.refusal.done" or any(isinstance(c, dict) and c.get("finish_reason") == "content_filter" for c in e.get("choices") or []): refused = True
    def n(o, k):
        v = o.get(k) if isinstance(o, dict) else None
        if v is None: return 0
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v < float("inf") or v != int(v): raise ValueError(k)
        return int(v)
    # Work in several rounds: what is said on top is then only the last one, or not all of them.
    if isinstance(found.get("iterations"), list) and len(found["iterations"]) > 1: return None, refused
    if not found or begun and not ended: return None, refused     # it broke off
    try:
        if kind == "messages":
            # What is kept for an hour costs twice the input and not 1.25 times. It is counted as more tokens, at the price for five minutes.
            made = found.get("cache_creation"); hour = n(made, "ephemeral_1h_input_tokens"); written = max(n(found, "cache_creation_input_tokens"), hour + n(made, "ephemeral_5m_input_tokens")); return {"in": n(found, "input_tokens"), "cached": n(found, "cache_read_input_tokens"), "written": written + -(-hour * 3 // 5), "out": n(found, "output_tokens")}, refused
        a, b = ("prompt_tokens", "completion_tokens") if kind == "chat" else ("input_tokens", "output_tokens"); d = found.get(a + "_details"); cached, written = n(d, "cached_tokens"), n(d, "cache_write_tokens"); new = n(found, a) - cached - written
        return ({"in": new, "cached": cached, "written": written, "out": n(found, b)} if new >= 0 else None), refused
    except ValueError: return None, refused


def surcharge(raw):
    """How many times the price list this answer costs. A workspace can keep all of its work in one country without the request saying so."""
    return MARGIN if any(isinstance(u := o.get("usage"), dict) and u.get("inference_geo") not in (None, "", "global", "not_available") for _, those in events(raw) for o in those) else 1


def dearer(raw, name):
    """Why this answer may have cost more than was set aside for it, or None: the gate asks for none of this, so if it's there something is wrong."""
    for _, those in events(raw):
        for o in those:
            u = o.get("usage") if isinstance(o.get("usage"), dict) else {}; m = o.get("model")
            if isinstance(m, str) and m != name and not re.fullmatch(re.escape(name) + r"[-@]\d{4}[-\d]*", m): return f"{m[:60]} answered"
            if u.get("speed") not in (None, "standard"): return "it was done in a faster and dearer way"
            if "priority" in (o.get("service_tier"), u.get("service_tier")): return "it was done with priority"
            if isinstance(u.get("iterations"), list) and len(u["iterations"]) > 1: return "it was done in several rounds"
            if isinstance(u.get("server_tool_use"), dict) and any(u["server_tool_use"].values()): return "tools ran at the provider"
    return None


def trouble(raw):
    """The error that an answer consists of or ends with, as the provider says it, or {}. What a model writes is never in there."""
    return next((o["error"] for e, those in events(raw) for o in those if isinstance(o.get("error"), dict)), {})


def closed(status, raw):
    """Why the provider will take nothing at all with this key, or None. No harness can help that, so it isn't held against one. That a limit of money is
    reached may come with 400 or 429, or inside an answer that began with 200."""
    e = trouble(raw); kind = str(e.get("type"))
    if any(w in f"{kind} {e.get('code')}" for w in ("insufficient_quota", "spend_limit", "billing")) or status != 200 and any(w in str(e.get("message")).lower() for w in ("credit balance", "api usage limits", "spend limit")): return f"the provider takes nothing with this key: {status}, {str(e.get('code') or kind)[:40]}"
    if status in (401, 402) or status in (400, 403, 404) and (kind in ("authentication_error", "billing_error", "permission_error", "not_found_error")): return f"the provider takes nothing with this key: {status}, {kind[:40]}"
    return None


def named(raw):
    """What the provider calls this answer and its model, so that somebody with its bill can look it up."""
    m = re.search(rb'"id"\s*:\s*"((?:chatcmpl|resp|msg|gen)[^"]{0,80})"', raw[:20000]); n = re.search(rb'"model"\s*:\s*"([^"]{1,100})"', raw[:20000]); return tuple(x.group(1).decode("ascii", "replace") if x else None for x in (m, n))


def at(price, tokens):
    """The prices of a request that reads so many tokens. Some providers charge more for all of it once it is long, also for what was kept."""
    if not price.get("over") or tokens <= price["over"]: return price
    return {**{k: price[k] * price["more_in"] for k in ("in", "cached", "written")}, "out": price["out"] * price["more_out"]}


def most(price, raw, out, again=0):
    """The most that a request with these bytes can cost if it writes `out` tokens. A token of a text has at least one byte. What a provider
    adds by itself, such as how tools are called, isn't in the bytes, and a picture can be more tokens than bytes. What is kept for an
    hour costs the most of all input. `again` is what the provider writes out once more. `unbounded` finds what this can't be said of."""
    n = len(raw) + EXTRA + PICTURE * len(re.findall(rb'"(?:image|input_image|image_url)"', raw)) + again; p = at(price, n)
    return MARGIN * (n * max(p["in"], p["cached"], p["written"] * 1.6) + out * p["out"]) / 1e6


# Some providers take a tenth more if the work has to stay in one country.
EXTRA, PICTURE, MARGIN = 2000, 10000, 1.1


def unbounded(x):
    """What brings more tokens than its bytes say: a file or a picture somewhere else, a document whose pages become pictures, and a
    conversation that the provider has. -> its name, or None."""
    todo = [x]
    while todo:
        x = todo.pop()
        if isinstance(x, list): todo.extend(x); continue
        if not isinstance(x, dict): continue
        if x.get("type") in ("document", "input_file", "file", "container_upload", "item_reference", "input_audio", "compaction"): return str(x["type"])
        for k in ("file_id", "file_url", "container_id"):
            if x.get(k): return k
        s = x.get("source")
        if isinstance(s, dict) and s.get("type") in ("url", "file"): return "a picture somewhere else"
        u = x.get("image_url"); u = u.get("url") if isinstance(u, dict) else u
        if isinstance(u, str) and not u.startswith("data:"): return "a picture somewhere else"
        todo.extend(v for k, v in x.items() if isinstance(v, (dict, list)) and k not in ("input_schema", "parameters", "input"))
    return None


def written_out(body):
    """The bytes of the tools that the conversation names by a reference. The provider puts the whole tool there, each time."""
    size = {t.get("name"): len(json.dumps(t)) for t in body.get("tools") or [] if isinstance(t, dict)}; n = 0; todo = [body.get("messages"), body.get("input")]
    while todo:
        x = todo.pop()
        if isinstance(x, list): todo.extend(x)
        elif isinstance(x, dict):
            if x.get("type") == "tool_reference": n += size.get(x.get("tool_name") or x.get("name"), 0)
            todo.extend(v for k, v in x.items() if isinstance(v, (dict, list)) and k != "input")
    return n


KNOWN = json.loads(pathlib.Path(__file__).with_name("prices.json").read_text())["models"]


def too_cheap(name, price, said_longer):
    """Why a paid run mustn't count with these prices, or None. `said_longer`: whoever started it said what long requests cost, also if that is no more."""
    k = KNOWN.get(name)
    if not k: return None if said_longer else f"nobody has said what a long request to {name} costs. Say --longer TOKENS,IN,OUT, or --longer none if its price list says that they cost no more"
    low = [x for x in ("in", "cached", "written", "out") if price[x] < k[x]]
    if low: return f"{name} costs more than that for {', '.join(low)}: see agentbench/prices.json"
    if k["over"] and (not price.get("over") or price["over"] > k["over"] or price["more_in"] < k["more_in"] or price["more_out"] < k["more_out"]): return f"a request to {name} that reads more than {k['over']} tokens costs {k['more_in']} times as much, and {k['more_out']} times for what it writes: --longer {k['over']},{k['more_in']},{k['more_out']}"
    return None


def allowed(model, r):
    """The limit of one run is for a model that takes $0.50 for a million tokens that it writes. A dearer one gets more in proportion, so that
    it may do as much. Else the limit would say how long a harness may work, and what it says would hang on the model."""
    return r["limits"]["dollars"] * (1 if "pretend" in model else max(1, model["price"]["out"] / 0.5))


# A provider that says one of these had no room or no wish, and nothing was worked out. Every other error may have come after the work.
FREE = (400, 401, 403, 404, 409, 413, 422, 425, 429, 529)


def cost(use, price):
    # What is kept for an hour counts as more tokens here than it is, so such a request can count as long a little early. Never late.
    price = at(price, use["in"] + use["cached"] + use["written"]); return (use["in"] * price["in"] + use["cached"] * price["cached"] + use["written"] * price["written"] + use["out"] * price["out"]) / 1e6


class Upstream:
    """A provider, or any server that speaks one of its formats at an address."""
    def __init__(self, address, kinds, key=None, paid=False, tries=5, patience=600):
        # An error about a header has the header in its text, so a key that can't be sent would end up in a record.
        if key and not re.fullmatch(r"[!-~]+", key): raise ValueError("the key has something in it that no key has, such as a blank or the end of a line. Type it again")
        self.u = urllib.parse.urlsplit(address.rstrip("/")); self.kinds, self.key, self.paid, self.tries, self.patience = set(kinds), key, paid, tries, patience
    def connect(self):
        port = self.u.port or (443 if self.u.scheme == "https" else 80); proxy = os.environ.get("HTTPS_PROXY") if self.u.scheme == "https" else None
        if self.u.scheme != "https": return http.client.HTTPConnection(self.u.hostname, port, timeout=self.patience)
        context = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE") or None)
        if not proxy: return http.client.HTTPSConnection(self.u.hostname, port, timeout=self.patience, context=context)
        p = urllib.parse.urlsplit(proxy); c = http.client.HTTPSConnection(p.hostname, p.port, timeout=self.patience, context=context); c.set_tunnel(self.u.hostname, port); return c
    def ask(self, kind, path, body, headers, lost=lambda: None):
        """-> (status, content type, iterator). Errors of the provider are tried again here, the same for everybody, so that no harness wins by its patience.
        `lost` is called before a second try if the first may have been paid for. It sets aside the same again, or raises Broke, and then there is none."""
        path = self.u.path + path[path.index("/v1") + 3:] if self.u.path.endswith("/v1") else self.u.path + path
        sent = {"Content-Type": "application/json", "Accept": "text/event-stream" if body.get("stream") else "application/json"}
        if self.key: sent.update({"x-api-key": self.key} if kind == "messages" else {"Authorization": "Bearer " + self.key})
        if kind == "messages": sent.update({"anthropic-version": headers.get("anthropic-version") or "2023-06-01", **({"anthropic-beta": headers["anthropic-beta"]} if headers.get("anthropic-beta") else {})})
        raw = json.dumps(body).encode(); wait = 1.0
        for n in range(self.tries):
            last = n + 1 == self.tries; sending = False
            try:
                c = self.connect(); c.connect(); sending = True; c.request("POST", path, raw, sent); r = c.getresponse()
                if r.status in (408, 409, 425, 429) or r.status >= 500:
                    said = r.read()[:2000]; c.close()
                    if last or closed(r.status, said): return r.status, r.headers.get("Content-Type", "application/json"), [said]
                    if r.status not in FREE:
                        try: lost()
                        except Broke: return r.status, r.headers.get("Content-Type", "application/json"), [said]
                else:
                    def pieces(r=r, c=c):
                        try:
                            while got := r.read1(65536): yield got
                        finally: c.close()
                    return r.status, r.headers.get("Content-Type", "application/json"), pieces()
            except (OSError, http.client.HTTPException) as e:
                # A question that was sent and never answered may have been paid for, so it isn't sent again under the same reservation.
                if last or sending: return (598 if sending else 599), "application/json", [json.dumps({"error": {"message": f"no answer from the provider: {type(e).__name__}"}}).encode()]
            time.sleep(wait); wait = min(wait * 2.5, 30)


def down(rows, at):
    """The last thing this run heard of its model was an error of the provider, after all tries, or it has waited five minutes for a word."""
    rows = [r for r in rows if r["status"] != 0]
    if not rows: return False
    s = rows[-1]["status"]; return at - rows[-1]["at"] > 300 if s is None else s == 429 or s >= 500 or any(w in rows[-1].get("failed", "") for w in ("server_error", "api_error", "overloaded", "rate_limit", "timeout", "unavailable"))


def late(body):
    """The places in the conversation that bring tools, as Codex does it for the models of its maker."""
    given = body.get("input"); return [i for i in given if isinstance(i, dict) and i.get("type") == "additional_tools"] if isinstance(given, list) else []


def thinks(kind, body):
    """How much this request asks the model to think, in the words of its format. None if it leaves that to the provider."""
    part = lambda k: body.get(k) if isinstance(body.get(k), dict) else {}
    if kind == "chat": return body.get("reasoning_effort")
    if kind == "responses": return part("reasoning").get("effort")
    return part("output_config").get("effort") or (part("thinking").get("type") if part("thinking").get("type") in ("disabled", "enabled") else None)


class Gate:
    """`limits` has dollars, calls, tokens and output, and `price` dollars for a million tokens: in, cached, written, out,
    and if long requests cost more, over how many tokens (over) and how many times as much (more_in, more_out).
    `force` are fields that every request gets, such as how much a model thinks. `model` answers, and is a Pretend or an Upstream."""
    def __init__(self, path, model, name, price, limits, force=None, purse=None, now=time.monotonic):
        self.model, self.name, self.price, self.limits, self.force, self.purse, self.now = model, name, price, limits, force or {}, purse, now
        self.rows, self.changed, self.other, self.hit, self.why, self.lock, self.paused = [], {}, {}, None, None, threading.RLock(), False; self.spent = {"dollars": 0.0, "calls": 0, "tokens": 0}; self.ident = hashlib.sha256(f"{path}{time.time_ns()}".encode()).hexdigest()[:12]
        gate = self
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *_): pass
            def address_string(self): return "harness"
            def whole(self, status, body, kind="application/json"):
                with contextlib.suppress(OSError): self.send_response(status); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
            def do_HEAD(self): self.whole(200, b"")
            def do_GET(self):
                path = self.path.split("?")[0].rstrip("/")
                if path.endswith("/models") or "/models/" in path:
                    one = {"id": gate.name, "object": "model", "type": "model", "display_name": gate.name, "created": 0, "created_at": "2026-01-01T00:00:00Z", "owned_by": "bench", "context_length": gate.limits.get("window", 200000)}
                    return self.whole(200, json.dumps(one if "/models/" in path else {"object": "list", "data": [one], "has_more": False}).encode())
                gate.note(gate.other, "GET " + path[:80]); self.whole(404, b'{"error":{"message":"not here"}}')
            def do_POST(self):
                try: raw = self.rfile.read(int(self.headers.get("Content-Length") or 0)); body = json.loads(raw)
                except ValueError: return self.whole(400, b'{"error":{"message":"no JSON"}}')
                path = self.path.split("?")[0].rstrip("/"); kind = next((k for p, k in PATHS.items() if path.endswith(p)), None)
                if path.endswith("/count_tokens"): gate.note(gate.other, "count_tokens, answered with an estimate"); return self.whole(200, json.dumps({"input_tokens": len(raw) // 4}).encode())
                if not kind or not isinstance(body, dict): gate.note(gate.other, "POST " + path[:80]); return self.whole(404, b'{"error":{"message":"not here"}}')
                gate.serve(self, kind, "/v1" + next(p for p in PATHS if path.endswith(p)), body)
        class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
            daemon_threads, request_queue_size = True, 128
            def handle_error(self, *_): pass
        self.server = Server(path, Handler); threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def note(self, where, what):
        with self.lock: where[what] = where.get(what, 0) + 1

    def level(self, kind, body):
        """Puts right what has to be the same for all. -> why this can't be asked, or None."""
        for k in ("previous_response_id", "conversation", "background", "container", "prompt", "thread"):
            if body.get(k): return f"`{k}` keeps something with the provider, so what it costs can't be known"
        if far := unbounded([body.get(k) for k in ("messages", "input", "system", "instructions")]): return f"{far} can be more tokens than it has bytes, so what it costs can't be known"
        # A provider that sums up the conversation by itself does so in further calls, and they aren't in what it says of this one.
        edits = body.get("context_management"); part = edits.get("edits") if isinstance(edits, dict) else edits
        if part and not (isinstance(part, list) and all(isinstance(e, dict) and str(e.get("type")).startswith("clear_") for e in part)): del body["context_management"]; self.note(self.changed, "the provider sums up the conversation")
        if body.get("model") != self.name: self.note(self.changed, f"another model: {str(body.get('model'))[:60]}"); body["model"] = self.name
        names = {"chat": ("max_completion_tokens", "max_tokens"), "responses": ("max_output_tokens",), "messages": ("max_tokens",)}[kind]; given = [max(0, v) for v in [body.pop(n, None) for n in names] if isinstance(v, int)]; most = min([self.limits["output"], *given])
        if given and given[0] > most: self.note(self.changed, "a longer answer than allowed")
        body[self.limits.get("output_as") if kind == "chat" and self.limits.get("output_as") else names[0]] = most
        for k in ("service_tier", "mcp_servers", "speed", "inference_geo", "fallbacks", "web_search_options", "plugins", "models", "route", "provider", "transforms"):
            if k in body: del body[k]; self.note(self.changed, k)
        # What nobody here has heard of could cost something that nobody here has heard of.
        for k in [k for k in body if kind == "messages" and k not in MESSAGES]: del body[k]; self.note(self.changed, k[:60])
        if body.get("n", 1) != 1: body["n"] = 1; self.note(self.changed, "several answers at once")
        if kind == "chat" and body.get("stream"): body["stream_options"] = {**(body.get("stream_options") or {}), "include_usage": True}
        for x in [body, *late(body)]:
            keep = [t for t in x.get("tools") or [] if not isinstance(t, dict) or not str(t.get("type", "")).startswith(HOSTED) and (kind != "messages" or str(t.get("type") or "custom").startswith(OWN))]
            if len(keep) != len(x.get("tools") or []): self.note(self.changed, "tools that run at the provider"); x["tools"] = keep
        if isinstance(body.get("tools"), list) and not body["tools"]:
            del body["tools"]; body.pop("tool_choice", None); body.pop("parallel_tool_calls", None)
        for k, v in self.force.get(kind, {}).items():
            new = {**body[k], **v} if isinstance(v, dict) and isinstance(body.get(k), dict) else v
            if v is None:
                if k in body: del body[k]; self.note(self.changed, k)
            elif body.get(k) != new: body[k] = new; self.note(self.changed, k)
        return None

    def most(self, raw, body):
        return most(self.price, raw, next(body[k] for k in ("max_completion_tokens", "max_tokens", "max_output_tokens") if k in body), written_out(body))

    def serve(self, http_, kind, path, body):
        start = self.now(); error = lambda status, what, why: http_.whole(status, json.dumps({"type": "error", "error": {"type": what, "code": what, "message": why}}).encode()); tools = [t for x in [body, *late(body)] for t in x.get("tools") or []]
        with self.lock:
            over = next((k for k in ("calls", "tokens", "dollars") if self.spent[k] >= self.limits[k]), None)
            if over and not self.hit: self.hit = over
            if self.hit or self.paused: return error(400, "bench_limit", f"The limit of this run is reached: {self.hit}." if self.hit else "The run is over.")
            why = self.level(kind, body)
            if why: self.note(self.other, "refused: " + why); return error(400, "bench_refused", why)
            raw = json.dumps(body).encode(); n = len(self.rows); self.spent["calls"] += 1
            row = {"n": n, "at": round(start, 3), "kind": kind, "bytes": len(raw), "sha": hashlib.sha256(raw).hexdigest()[:16], "tools": len(tools), "effort": thinks(kind, body), "status": None, "use": None, "dollars": None, "most": self.most(raw, body)}; self.rows.append(row)
        held = None
        if isinstance(self.model, Upstream) and kind not in self.model.kinds: row["status"] = 0; self.note(self.other, f"this model doesn't speak {kind}"); return error(400, "bench_format", f"this model doesn't speak {kind}")
        if self.purse:
            try: held = f"{self.ident}-{n}"; self.purse.hold(held, row["most"])
            except Exception as e:
                # A purse that can't be read or written is an empty one. It isn't the harness that failed.
                with self.lock: self.hit = "purse"; self.why = str(e) if isinstance(e, Broke) else f"the purse can't be used: {type(e).__name__}: {e}"[:300]; row["status"] = 0
                return error(400, "bench_limit", str(self.why))
        got = b""; status = 599; begun = False; gone = True; tries = []
        def lost():
            """The try before this one may be on the bill. It stays in the purse as the most it can have been, and this one sets aside its own."""
            nonlocal held
            if self.purse: new = f"{self.ident}-{n}.{len(tries) + 1}"; self.purse.hold(new, row["most"]); held = new
            tries.append(row["most"]); row["lost"] = sum(tries)
        try:
            status, kind_, pieces = self.model.ask(kind, path, body, http_.headers, lost) if isinstance(self.model, Upstream) else self.model.answer(path, body)
            first = None; http_.send_response(502 if status in (598, 599) else status); http_.send_header("Content-Type", kind_); http_.send_header("Transfer-Encoding", "chunked"); http_.end_headers(); begun = True; gone = False
            for p in pieces:
                first = first or self.now(); got += p
                if not gone:
                    # Whoever hangs up is still charged for the rest, so the rest is still read.
                    try: http_.wfile.write(f"{len(p):x}\r\n".encode() + p + b"\r\n"); http_.wfile.flush()
                    except OSError: gone = True; row["hung_up"] = True
        except Exception as e:
            row["broke"] = f"{type(e).__name__}: {e}"[:200].replace(getattr(self.model, "key", None) or "\0", "(the key)"); http_.close_connection = True
        finally:
            use, refused = usage_of(got, kind) if status == 200 or status not in (*FREE, 599) else ({"in": 0, "cached": 0, "written": 0, "out": 0}, False)
            if "broke" in row: use = None
            shut = closed(status, got) if isinstance(self.model, Upstream) else None; e = trouble(got) if status == 200 and not use else {}
            if e: row["failed"] = f"{e.get('type')} {e.get('code')}"[:80]
            if e and shut: use = {"in": 0, "cached": 0, "written": 0, "out": 0}     # it was turned away at the door
            with self.lock:
                row["id"], row["model"] = named(got); row["status"] = status; row["ms"] = round(1000 * (self.now() - start)); row["use"] = use; row["refused"] = refused
                if use:
                    row["dollars"] = cost(use, self.price) * (times := surcharge(got)); tokens = sum(use.values())
                    if times != 1: row["times"] = times
                else: row["dollars"] = row["most"]; row["unknown"] = True; tokens = len(raw) // 4      # the provider didn't say. It counts as the most it can have been
                self.spent["dollars"] += row["dollars"]; self.spent["tokens"] += tokens
            odd = dearer(got, self.name) if self.purse else None
            if odd: row["odd"] = odd
            if shut and not self.hit:
                with self.lock: self.hit, self.why = "account", shut
            try: held and self.purse.settle(held, max(row["dollars"], row["most"]) if odd else row["dollars"])
            except Exception as e:
                with self.lock: self.hit = "purse"; self.why = f"the purse can't be used: {type(e).__name__}: {e}"[:300]
            if odd or row["dollars"] > row["most"] * 1.000001:
                # Then what is set aside isn't enough, and nobody can say that the limit holds. So nothing is asked any more until somebody has looked.
                with self.lock: self.hit = "purse"; row["over"] = True; self.why = f"a call of {self.name} " + (f"may have cost more than was set aside: {odd}" if odd else f"cost ${row['dollars']:.6f} and only ${row['most']:.6f} was set aside")
                if self.purse: self.purse.cap(0, self.why)
            # The answer ends only when it is on the bill, so the next call can't overtake it.
            if begun and not gone and "broke" not in row:
                with contextlib.suppress(OSError): http_.wfile.write(b"0\r\n\r\n"); http_.wfile.flush()

    def end(self):
        """What was asked, as it stands now. A call that is still open counts as the most it can cost: nobody will know better."""
        with self.lock: return [dict(r) if r["status"] is not None else {**r, "dollars": r["most"], "unknown": True} for r in self.rows]
    def close(self): self.server.shutdown(); self.server.server_close()
