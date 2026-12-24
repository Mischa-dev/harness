#!/usr/bin/env python3
"""The browser part against a small site of its own, with a real Chromium in the real sandbox. HARNESS_BIN says where the programs are.
CHROMIUM is the program, if it isn't in the usual places."""
import glob, http.server, json, os, shutil, subprocess, sys, tempfile, threading, time, urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__)); SDK = os.path.dirname(HERE)
BIN = os.path.abspath(os.environ.get("HARNESS_BIN", SDK + "/../bin")); seen = []

SHOP = """<!doctype html><title>Loading</title><div id=root>Please turn on JavaScript.</div><img src=/big.png><script src=/app.js></script>"""
APP = """
const root = document.getElementById("root");
const show = async (words, page = 1) => {
  const r = await fetch(`/api/things?q=${encodeURIComponent(words)}&page=${page}`, { headers: { "x-requested-with": "app" } }); const got = await r.json();
  document.title = "Shop: " + (words || "all");
  root.innerHTML = `<h1>Things</h1><label>Search <input id=q value="${words}"></label> <button id=go>Go</button>
    <label for=s>Sort by</label><select id=s><option>name<option>price</select>
    <ul>${got.things.map(t => `<li>${t.name}, ${t.price} euros <a target=_blank href="/thing/${t.id}">More</a></li>`).join("")}</ul>
    <button onclick="document.body.append('It costs ' + 'nothing')">Send it to me</button> <p style="display:none">a hidden thing</p><x-note></x-note>
    <table><tr><th>Day</th><th>Open</th></tr><tr><td>Monday</td><td>8 to 6</td></tr></table>`;
  if (got.more) { const b = document.createElement("div"); b.setAttribute("role", "button"); b.textContent = "Show more"; b.onclick = () => show(words, page + 1); root.append(b); }
  root.querySelector("#go").onclick = () => show(root.querySelector("#q").value);
  root.querySelector("#q").onkeydown = (e) => { if (e.key === "Enter") show(e.target.value); };
  root.querySelector("#s").onchange = (e) => root.append("Sorted by " + e.target.value);
};
customElements.define("x-note", class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = "<p>From the shadow</p>"; } });
show("");
fetch("http://127.0.0.1:1/inside").catch(() => document.body.append(" no way inside "));
fetch("/order", { method: "POST", body: "one" }).catch(() => {});
setTimeout(() => root.append("Late words"), 1500);
"""
THINGS = [{"id": i, "name": f"{k} {i}", "price": i * 3} for i in range(1, 9) for k in ("lamp", "chair")]

class Site(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def give(self, body, kind="text/html; charset=utf-8", status=200, **more):
        body = body.encode(); self.send_response(status); self.send_header("content-type", kind); self.send_header("content-length", str(len(body)))
        for k, v in more.items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body)
    def do_POST(self): seen.append(("POST", self.path)); self.give("{}")
    def do_GET(self):
        seen.append(("GET", self.path)); u = urllib.parse.urlparse(self.path); q = dict(urllib.parse.parse_qsl(u.query))
        if u.path == "/": return self.give(SHOP)
        if u.path == "/old": return self.give("", status=302, location="/")
        if u.path == "/app.js": return self.give(APP + "//" + "x" * 1_500_000, "text/javascript")
        if u.path == "/api/things":
            all = [t for t in THINGS if q.get("q", "") in t["name"]]; page = int(q.get("page", 1)); return self.give(json.dumps({"things": all[page * 5 - 5:page * 5], "more": len(all) > page * 5}), "application/json")
        if u.path.startswith("/thing/"): return self.give(f"<title>Thing {u.path[7:]}</title><h1>Thing {u.path[7:]}</h1><p>It has a story. " + "And it goes on. " * 1500 + "<a href='/'>Back</a>")
        if u.path == "/form": return self.give("<form method=post action=/order><input name=who placeholder=Name><button>Order</button></form>")
        self.give("not here", status=404)

def main():
    site = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site); threading.Thread(target=site.serve_forever, daemon=True).start(); at = f"http://127.0.0.1:{site.server_port}"
    chrome = os.environ.get("CHROMIUM") or next(iter(glob.glob("/opt/pw-browsers/chromium_headless_shell-*/*/chrome-headless-shell")), "") or next(filter(None, map(shutil.which, ("chromium", "chromium-browser", "google-chrome"))), "")
    if not chrome: print("no Chromium here, so the browser part isn't tested"); return
    shows = "" if os.path.realpath(chrome).startswith("/usr/") else os.path.dirname(os.path.realpath(chrome))
    failed = 0
    with tempfile.TemporaryDirectory() as root:
        env = {**os.environ, "HARNESS_HOME": root}
        run = lambda *a: subprocess.run([BIN + "/harness", *a], env=env, capture_output=True, text=True, timeout=120)
        os.makedirs(root + "/parts"); shutil.copytree(SDK + "/examples/python/browser", root + "/parts/browser"); shutil.copy(SDK + "/python/harness_part.py", root + "/parts/browser")
        # The site is on this machine, so here the part may go there too. What it does is the same.
        p = root + "/parts/browser/main.py"; text = open(p).read(); new = text.replace('"reach": ["*"]', f'"reach": ["*", "{at}"]'); assert new != text; open(p, "w").write(new)
        more = f"programs {shows}\n" + ("programs /opt/pw-browsers\n" if shows.startswith("/opt/pw-browsers/") else "") if shows else ""
        open(root + "/settings", "w").write(f"{more}broker 1\nmodel m\n  path /m\n  id m\n")
        def browse(address, *do, **more):
            r = run("part", "try", root + "/parts/browser", "browse", json.dumps({"address": at + address, **({"do": list(do)} if do else {}), **more}))
            return r.stdout + r.stderr
        def check(name, ok, got):
            nonlocal failed; print("ok  " if ok else "FAIL", name); failed += not ok
            if not ok: print("    " + str(got)[:3000].replace("\n", "\n    "))
        begin = time.monotonic(); got = browse("/"); took = time.monotonic() - begin
        check("an app is there with what it loaded", all(w in got for w in ("Shop: all", "# Things", "- lamp 1, 3 euros", "From the shadow", '[button "Go"]', 'field "Search', '[button "Show more"]', "Monday | 8 to 6")) and "turn on JavaScript" not in got, got)
        check("what is hidden isn't said", "a hidden thing" not in got, got)
        check("no way into the owner's network", "no way inside" in got and "couldn't be loaded" in got, got)
        check("nothing is sent, and it says so", ("POST", "/order") not in seen and "only reads" in got and "/order" in got, got)
        check("pictures aren't loaded", ("GET", "/big.png") not in seen, seen)
        got = browse("/old"); check("it goes where it is led", "# Things" in got and at + "/\n" in got, got)
        got = browse("/", {"type": "chair", "into": "Search"}, {"press": "Enter"}); check("types and presses a key", "Shop: chair" in got and "chair 1" in got and "lamp" not in got, got)
        got = browse("/", {"type": "lamp", "into": "search"}, {"click": "Go"}, {"click": "show more"}); check("clicks, and once more", "lamp 6" in got and "lamp 1," not in got and "Show more" not in got, got)
        got = browse("/", {"choose": "price", "into": "Sort by"}); check("chooses", "Sorted by price" in got and "of name / price" in got, got)
        got = browse("/", {"click": "More"}); check("follows a link that wants a new window", "# Thing 1" in got and "[more, from: 12000]" in got, got)
        got = browse("/thing/1", **{"from": 24000}); check("goes on in a long page", "[Back]" in got and "# Thing" not in got, got)
        got = browse("/", {"wait_for": "Late words"}); check("waits for what comes late", "Late words" in got, got)
        got = browse("/", {"click": "Buy the moon"}); check("says what there is instead", "step 1: there is no link or button like that" in got and "Show more" in got, got)
        got = browse("/form", {"type": "Bo", "into": "Name"}, {"click": "Order"}); check("a form isn't sent", ("POST", "/order") not in seen and "only reads" in got, got)
        got = run("part", "try", root + "/parts/browser", "browse", json.dumps({"address": "http://127.0.0.1:9/"})); check("a page inside the network can't be opened", "may not" in got.stdout + got.stderr, got)
        print(f"one page took {took:.1f} s")
    if failed: sys.exit(1)

main()
