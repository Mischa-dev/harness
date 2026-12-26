"""Takes webhooks on this machine and makes events of them. Put a tunnel or a proxy with TLS before it. It believes nobody whose
signature doesn't fit, and `teams/hooks` in the home says whom it knows:

    # NAME    HOW         THE FILE WITH ITS SECRET, WHICH ONLY YOU MAY READ
    github    github      /home/you/.harness/keys/github-hook
    shop      standard    /home/you/.harness/keys/shop-hook

A delivery comes to /NAME, and crews with `on NAME` start. One in GitHub's way is known by `x-github-delivery`, and in the other
(standardwebhooks.com) by `webhook-id` and a time that is less than five minutes off."""
import base64, hashlib, hmac, http.server, json, os, stat, sys, time
from crew import Wrong
MOST = 1_000_000

def known(home):
    out, path = {}, home + "/teams/hooks"
    if not os.path.exists(path): raise Wrong(f"nobody is in {path} yet. hook.py says at its top how it is written")
    for n, l in enumerate(open(path, encoding="utf-8"), 1):
        w = l.split("#")[0].split()
        if not w: continue
        if len(w) != 3 or w[1] not in ("github", "standard"): raise Wrong(f"{path}:{n}: write NAME, github or standard, and the file with the secret")
        if stat.S_IMODE(os.stat(w[2]).st_mode) & 0o077: raise Wrong(f"others can read {w[2]}. chmod 600 changes that")
        secret = open(w[2], "rb").read().strip()
        if w[1] == "standard" and secret.startswith(b"whsec_"): secret = base64.b64decode(secret[6:])
        if len(secret) < 16: raise Wrong(f"the secret in {w[2]} is shorter than 16 bytes, so it could be guessed")
        out[w[0]] = (w[1], secret)
    return out

def genuine(how, secret, headers, body, now):
    """What the sender calls this delivery, or nothing if it isn't theirs."""
    if how == "github":
        right = "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest(); return headers.get("x-github-delivery", "") if hmac.compare_digest(right.encode(), headers.get("x-hub-signature-256", "").encode()) else ""
    id_, at = headers.get("webhook-id", ""), headers.get("webhook-timestamp", "")
    if not at.isdigit() or abs(now - int(at)) > 300: return ""
    right = base64.b64encode(hmac.new(secret, f"{id_}.{at}.".encode() + body, hashlib.sha256).digest())
    return id_ if any(s.startswith("v1,") and hmac.compare_digest(right, s[3:].encode()) for s in headers.get("webhook-signature", "").split(" ")) else ""

def serve(home, port, event):
    known(home)
    class Handler(http.server.BaseHTTPRequestHandler):
        timeout = 10
        def log_message(self, *_): pass
        def do_POST(self):
            name, n = self.path.strip("/"), self.headers.get("content-length", "")
            try: who = known(home).get(name)
            except (Wrong, OSError, ValueError) as e: print(e, file=sys.stderr, flush=True); return self.give(500)
            # Whoever isn't known and whoever signed wrongly get the same answer.
            if not n.isdigit() or int(n) > MOST: return self.give(413)
            body = self.rfile.read(int(n)); id_ = genuine(*who, self.headers, body, time.time()) if who else ""
            if not id_: return self.give(401)
            try: data = json.loads(body)
            except ValueError: return self.give(400)
            # GitHub says beside the body what kind of thing happened, and not in it.
            if isinstance(data, dict) and self.headers.get("x-github-event"): data["event"] = self.headers["x-github-event"]
            # Only now, when it is on the board, does the sender hear that it arrived.
            try: event(name, data, id_)
            except Exception as e: print(f"{type(e).__name__}: {e}", file=sys.stderr, flush=True); return self.give(503)
            self.give(204)
        def give(self, status): self.send_response(status); self.send_header("content-length", "0"); self.end_headers()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler); print(f"Webhooks come in at http://127.0.0.1:{server.server_address[1]}/NAME", flush=True)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
