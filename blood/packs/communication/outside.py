"""What a service needs that costs money for each message, goes by phone numbers, or has to call us.

`Paid` counts what goes out against a limit for each day, notes each message before it is sent, and never sends one again
without looking first. `Door` is where a service knocks: on this machine only, behind whatever has your address and does TLS.
"""
import hashlib, hmac, http.server, re, secrets, threading, time
from gateway import Declined, Gateway, Later, Never, Unsure, is_here

DOUBT = "(This may be here twice. Nobody could tell me whether it arrived before.)"


def mask(number):
    """A phone number that its owner still knows, and nobody else can call."""
    digits = re.sub(r"\D", "", number); return ("+" + digits[:2] + "…" + digits[-2:]) if len(digits) > 7 else "…" + digits[-2:]

def masked(text): return re.sub(r"\+?\d{8,15}(?!\d)", lambda m: mask(m[0]), text)


class Paid(Gateway):
    most, counts = 100, "messages"     # For each day, unless `most` in the settings says otherwise.

    def __init__(self, home=None):
        super().__init__(home); say = self.here.warn
        # A log is read by others, and kept, and sent to whoever helps.
        self.warn = self.here.warn = lambda what: say(masked(str(what)))

    # Each one is noted before it goes, so that after a crash or a lost answer it is known that it may be there.

    def once(self, id, to, count, send, free=False, **about):
        """`send(mark, doubt)` sends it, with a mark that is this attempt's alone, and answers what the service calls it."""
        was = self.notes.part("out").get(id); doubt = False
        if was and was.get("ref"): return was["ref"]
        if was:
            ref = self.look(id, was)
            if ref: self.notes.put("out", id, {**was, "ref": ref}); return ref
            doubt = ref is None
            # It surely isn't there, so it cost nothing. Both are written down at once, or a kill between them would give it back twice.
            if not doubt and was.get("day") == time.strftime("%Y-%m-%d"):
                with self.notes.turn: back = was.get("count", 0); self.notes.part("out")[id] = was = {**was, "count": 0}; self.spend(-back)
            if doubt and was.get("doubt"): raise Never("nobody can say whether it arrived, and it was sent twice")
        self.spend(count, free); mark = secrets.token_hex(8)
        self.notes.put("out", id, {"to": to, "at": time.time(), "mark": mark, "doubt": doubt, "count": count, "day": time.strftime("%Y-%m-%d"), **about})
        try: ref = self.sent(id, mark, send(mark, doubt))
        except (Later, Declined, Never) as e:
            # Whatever may have been done stays noted, and paid.
            if not isinstance(e, Unsure): self.notes.put("out", id, was); self.spend(-count)
            raise
        return ref

    def sent(self, id, mark, ref):
        with self.notes.turn:
            now = self.notes.part("out").get(id)
            if now and now.get("mark") == mark: self.notes.put("out", id, {**now, "ref": ref})
        return ref

    def look(self, id, was):
        """Whether it is there: what the service calls it, `""` if it surely isn't, `None` if nobody can say. `Later` if that may still change."""
        return None

    # The limit. It is counted before anything goes out, so a crash can make it too strict, and never too loose.

    def limit(self):
        said = self.here.setting("most"); return int(said) if said.isdigit() else 0 if said else self.most

    def spend(self, count, free=False):
        with self.notes.turn:
            p, day, most = self.notes.part("spent"), time.strftime("%Y-%m-%d"), self.limit()
            if p.get("day") != day: p.clear(); p.update(day=day, count=0)
            fits = free or count <= 0 or p["count"] + count <= most
            if fits: p["count"] = max(0, p["count"] + count)
            tell = not fits and p.get("told") != most
            if tell: p["told"] = most
            self.notes.save()
        if fits: return
        words = f"That is all for today: {p['count']} of {most} {self.counts}. What else I write waits until tomorrow, or until there is a higher `most` in channels/{self.name}/settings."
        if tell: self.warn(words); self.tell_owner(f"limit-{day}-{most}", words)
        if count > most: raise Never(f"it takes {count} {self.counts}, and {most} a day are allowed")
        raise Later("the limit for today is reached", 60)

    def owner(self): return next((a.partition(":")[2] for a, who in self.people.look().all.items() if who == "owner" and a.partition(":")[0] == self.name), "")

    def tell_owner(self, id, words):
        """The one message that the limit doesn't hold back."""
        to = self.owner()
        try: return to and self.plain(to, words, id, free=True)
        except Exception as e: self.warn(f"my owner couldn't be told that: {type(e).__name__}")

    def plain(self, to, text, id, free=False): raise NotImplementedError


class Door:
    """`get(path, query)` and `post(path, headers, raw)` answer a status and bytes. It hears on this machine only."""
    MOST, AT_ONCE = 4_000_000, 16

    def __init__(self, port, get=None, post=None):
        room, reading = threading.BoundedSemaphore(self.AT_ONCE), {}       # `reading`: those that haven't said everything yet, the oldest first
        class Handler(http.server.BaseHTTPRequestHandler):
            timeout, server_version, sys_version = 15, "door", ""
            def log_message(self, *_): pass         # An address may have a secret in it.
            def answer(self, status, body=b"", kind="text/plain"):
                self.send_response(status); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(body)))
                self.send_header("X-Content-Type-Options", "nosniff"); self.send_header("Connection", "close"); self.end_headers(); self.wfile.write(body); self.close_connection = True
            def do_GET(self):
                reading.pop(self.connection, None); path, _, query = self.path.partition("?"); self.answer(*(get(path, query) if get else (404,)))
            def do_POST(self):
                size = self.headers.get("content-length") or ""
                if not size.isdigit(): return self.answer(411)
                if int(size) > Door.MOST: return self.answer(413)
                raw = self.rfile.read(int(size)); reading.pop(self.connection, None)
                if len(raw) == int(size): self.answer(*(post(self.path, self.headers, raw) if post else (404,)))
        class Server(http.server.ThreadingHTTPServer):
            daemon_threads, allow_reuse_address = True, True
            def process_request(self, *a):
                if not room.acquire(blocking=False):
                    # A real one is read in no time. The one that has taken longest makes room, or a few that say a letter a second would keep all others out.
                    for s in list(reading)[:1]:
                        try: s.shutdown(2)
                        except OSError: pass
                    if not room.acquire(timeout=5): return self.shutdown_request(a[0])
                reading[a[0]] = True; super().process_request(*a)
            def process_request_thread(self, *a):
                try: super().process_request_thread(*a)
                finally: reading.pop(a[0], None); room.release()
            def handle_error(self, *_): pass
        self.server = Server(("127.0.0.1", port), Handler); self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, args=(3600,), daemon=True).start()       # By itself it would look twice a second whether it should end.


def signed(raw, secret, said):
    """`sha256=` and the HMAC of the bytes as they came. Read as JSON and written again they would be others. Without a secret everybody could sign."""
    return bool(secret) and hmac.compare_digest(("sha256=" + hmac.new(secret, raw, hashlib.sha256).hexdigest()).encode(), said.encode("utf-8", "replace"))
