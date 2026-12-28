#!/usr/bin/env python3
"""A library of sources for an agent: an MCP server with nothing but Python 3.11, and `pdftotext` if there are PDFs.

    library.py FOLDER      with `settings` in it. ../README.md says how it is set up, and what the lines are

It looks for sources, opens them and keeps what they say: when it was opened, a digest of it, its title and each passage with its
place. Then a text can be checked against them. What a source says only comes out of tools whose words a reader goes over."""
import base64, datetime, hashlib, html.parser, http.client, json, os, re, resource, shutil, ssl, stat, subprocess, sys, tempfile, urllib.parse
import cite, find, mcp
from gate import No, connect, split

LARGEST, PIECE, MOST, ALL = 25_000_000, 12_000, 300, 1_000_000_000
AGENT = {"User-Agent": "harness-library/1", "Accept-Encoding": "identity"}
SHELF = {"shelf?": ("string", "for another question than the one before: a name of its own, such as `heat-pumps`")}
TOOLS = [
    mcp.tool("find", "Look for sources. Each find has a number that `open` takes.", {"words": ("string", ""), "for": ("string", "what you want to know, so that you are told which finds fit"), "in?": ("string", "one place, or several with commas. `sources` with no source says which there are"), **SHELF}),
    mcp.tool("open", "Open a source and keep it: it gets a number, and you are told what it says about your question, with the place and the exact words. Cite it by its number, like [2].",
             {"what": ("string", "`find 3`, an address, `doi:10.…`, `arxiv:2101.00001`, a file of the work area, or `source 2` to read on in one that you have"), "for": ("string", "what you want to know from it"), "from?": ("integer", "the passage to read on from"), **SHELF}),
    mcp.tool("sources", "The sources that you have, each as a line for the list at the end of a text. `as` bibtex gives a file for LaTeX.", {"as?": (["list", "bibtex"], ""), **SHELF}),
    mcp.tool("check", "Check a text of yours against its sources: whether each quote stands there word for word, each number too, and each source is one that you opened. It costs nothing, so do it before you hand something over.", {"text?": ("string", ""), "path?": ("string", "a file of the work area instead"), **SHELF}),
]


class Text(html.parser.HTMLParser):
    """The words of a page in passages. It doesn't know what a page looks like, only what it says it hides."""
    SKIP = {"script", "style", "noscript", "template", "svg", "nav", "form", "button", "iframe", "select", "head"}
    BLOCK = {"p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "blockquote", "pre", "section", "article", "table", "ul", "ol", "dl", "dt", "dd", "figcaption", "caption", "header", "footer", "aside", "main", "br", "hr"}
    VOID = {"br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "source", "track", "wbr"}
    def __init__(self): super().__init__(convert_charrefs=True); self.out, self.now, self.stack, self.meta, self.title, self.intitle = [], "", [], {}, "", False
    def flush(self):
        t = re.sub(r"\s+", " ", self.now).strip(" |"); self.now = ""
        if t: self.out.append(t)
    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        if tag == "meta": self.meta.setdefault((a.get("name") or a.get("property") or "").lower(), []).append(a.get("content", ""))
        if tag == "title" and not self.title: self.intitle = True
        if tag in self.BLOCK: self.flush()
        if tag not in self.VOID: self.stack.append((tag, tag in self.SKIP and tag != "head" or "hidden" in a or a.get("aria-hidden") == "true" or bool(re.search(r"display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(\.0+)?\s*(;|$)|font-size\s*:\s*[01](px|pt)?\s*(;|$)", a.get("style", ""), re.I))))
    def handle_endtag(self, tag):
        if tag == "title": self.intitle = False
        if tag in ("td", "th"): self.now += " | "
        if tag in self.BLOCK: self.flush()
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag: del self.stack[i:]; break
    def handle_data(self, d):
        if self.intitle: self.title += d
        elif not any(h or t == "head" for t, h in self.stack[-60:]): self.now += d


def for_check(s): return {"n": s["n"], "passages": s["passages"], "title": s["title"], "address": s["address"], "also": [s.get("doi"), s.get("end"), s.get("arxiv")], "withdrawn": bool(s.get("withdrawn"))}


class Library:
    def __init__(self, place):
        self.place = os.path.realpath(place); self.places, self.work, self.own, self.lang, self.bwrap = {}, "", [], "en", "bwrap"
        for n, l in enumerate(open(self.place + "/settings", encoding="utf-8"), 1):
            name, _, value = l.strip().partition(" "); value = value.strip()
            if not name or name.startswith("#"): continue
            if name == "find" and value.split()[0] in find.PLACES: self.places[value.split()[0]] = (value.split() + [""])[1].rstrip("/")
            elif name in ("work", "language", "bwrap") and value: setattr(self, {"language": "lang"}.get(name, name), value)
            elif name == "private" and split(value): self.own.append(split(value))
            else: raise No(f"line {n} of the library's settings makes no sense. The owner has to look at it")

    # The web

    def fetch(self, url, most=LARGEST):
        """The bytes, what they are said to be, and where they came from in the end."""
        for _ in range(6):
            at = split(url)
            if not at or at[2] not in (80, 443) and at not in self.own: raise No("only addresses on the web can be opened")
            scheme, host, port = at; u = urllib.parse.urlsplit(url); path = urllib.parse.quote((u.path or "/") + (f"?{u.query}" if u.query else ""), safe="/?&=%:@!$'()*+,;~[]")
            try:
                s = connect(host, port, at in self.own, 20); s.settimeout(30)
                if scheme == "https": s = ssl.create_default_context().wrap_socket(s, server_hostname=host)
                c = http.client.HTTPConnection(host, port, timeout=30); c.sock = s
                try:
                    c.request("GET", path, headers={**AGENT, "Host": host + ("" if port in (80, 443) else f":{port}")}); r = c.getresponse()
                    if r.status in (301, 302, 303, 307, 308) and r.getheader("location"): url = urllib.parse.urljoin(url, r.getheader("location")); continue
                    if r.status != 200: raise No({404: "it isn't there", 410: "it isn't there any more", 401: "it is only for those who sign in", 403: "the site doesn't let programs in", 429: "the site wants fewer questions. Wait a while", 402: "it has to be paid for"}.get(r.status, f"the site answers with an error ({r.status})"))
                    body = r.read(most + 1)
                finally: c.close()
            except ssl.SSLError: raise No("the site's certificate isn't right, so it wasn't opened") from None
            except (OSError, http.client.HTTPException, ValueError): raise No("the site doesn't answer as it should") from None
            if len(body) > most: raise No(f"it is larger than {most // 1_000_000} MB")
            return body, (r.getheader("content-type") or "").lower(), url
        raise No("it leads from one address to the next without end")

    # What is kept

    def shelf(self, a):
        name = str(a.get("shelf") or "main").strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,40}", name): raise No("the name of a shelf has only small letters, digits and dashes")
        d = f"{self.place}/shelves/{name}"; os.makedirs(d, 0o700, exist_ok=True); return d
    def all(self, d): return [self.one(d, n) for n in sorted(int(f[:-5]) for f in os.listdir(d) if re.fullmatch(r"\d+\.json", f))]
    def one(self, d, n):
        if not os.path.exists(f"{d}/{n}.json"): raise No(f"there is no source {n}")
        with open(f"{d}/{n}.json", encoding="utf-8") as f: return json.load(f)
    def write(self, path, data):
        with open(path + ".new", "wb", opener=lambda p, f: os.open(p, f, 0o600)) as f: f.write(data)
        os.replace(path + ".new", path)
    def keep(self, d, s, raw):
        """The same again keeps its number. If a page says something else now, that is another source."""
        old = self.all(d); s["passages"] = [list(p) for p in s["passages"]]; s["digest"] = hashlib.sha256(raw).hexdigest(); s["at"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"); before = None
        for o in old:
            if o["address"] == s["address"] and o["passages"] == s["passages"]: return o, None
            if o["address"] == s["address"]: before = o["n"]
        if len(old) >= MOST: raise No(f"this shelf has {MOST} sources already. Begin another")
        if sum(os.path.getsize(f"{r}/{f}") for r, _, fs in os.walk(self.place + "/shelves") for f in fs) + len(raw) > ALL: raise No("the library is full. The owner can delete old shelves in its folder")
        s["n"] = max([o["n"] for o in old], default=0) + 1; self.write(f"{d}/{s['n']}.raw", raw); self.write(f"{d}/{s['n']}.json", json.dumps(s, ensure_ascii=False).encode()); self.gather(); return s, before
    def gather(self):
        """All that a check needs, in one file, for the check that `must` runs in a box where nothing else of this is."""
        self.write(self.place + "/kept.json", json.dumps({f: [for_check(s) for s in self.all(f"{self.place}/shelves/{f}")] for f in sorted(os.listdir(self.place + "/shelves"))}, ensure_ascii=False).encode())

    def from_work(self, path):
        """A file of the work area, without following a link out of it."""
        parts = path.split("/")
        if not self.work: raise No("the owner hasn't said where the work area is")
        if not all(parts) or any(p.startswith(".") for p in parts): raise No("that is no file of the work area")
        fd = os.open(self.work, os.O_RDONLY | os.O_DIRECTORY)
        try:
            for i, p in enumerate(parts):
                new = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | (0 if i == len(parts) - 1 else os.O_DIRECTORY), dir_fd=fd); os.close(fd); fd = new
            if not stat.S_ISREG(os.fstat(fd).st_mode) or os.fstat(fd).st_size > LARGEST: raise No("that is no file, or it is too large")
            with open(os.dup(fd), "rb") as f: return f.read()
        except OSError: raise No("there is no such file in the work area") from None
        finally: os.close(fd)

    # What it says

    def pdf(self, raw):
        """Somebody else's file goes to a program that has seen many mistakes. So that has no network, no files and no long life."""
        if not shutil.which("pdftotext"): raise No("it is a PDF, and `pdftotext` isn't installed. The owner finds it in poppler-utils")
        if not shutil.which(self.bwrap): raise No("it is a PDF, and Bubblewrap isn't installed, without which none is read")
        with tempfile.NamedTemporaryFile(dir=self.place) as f:
            f.write(raw); f.flush(); line = [self.bwrap, "--unshare-all", "--die-with-parent", "--new-session", "--clearenv", "--ro-bind", "/usr", "/usr"]
            # Where `pdftotext` comes with a box of its own, that one needs /mnt.
            for p in ("/lib", "/lib64", "/bin"): line += ["--symlink", os.readlink(p), p] if os.path.islink(p) else ["--ro-bind-try", p, p]
            line += ["--ro-bind-try", "/etc/fonts", "/etc/fonts", "--ro-bind-try", "/etc/ld.so.cache", "/etc/ld.so.cache", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--dir", "/mnt", "--ro-bind", f.name, "/it.pdf", "--", shutil.which("pdftotext"), "-enc", "UTF-8", "/it.pdf", "-"]
            def small(): resource.setrlimit(resource.RLIMIT_AS, (2 << 30,) * 2); resource.setrlimit(resource.RLIMIT_CPU, (60, 60))
            try: r = subprocess.run(line, capture_output=True, timeout=90, preexec_fn=small)
            except subprocess.TimeoutExpired: raise No("it takes too long to read this PDF") from None
        if r.returncode: raise No("the PDF is broken, or it has a password")
        pages = r.stdout[:20_000_000].decode("utf-8", "replace").split("\f"); out = [(f"page {n}", re.sub(r"[ \t]+", " ", p).strip()) for n, page in enumerate(pages, 1) for p in re.split(r"\n\s*\n", page) if p.strip()]
        if sum(len(t) for _, t in out) < 20 * max(1, len(pages) - 1): raise No(f"the PDF has {max(1, len(pages) - 1)} pages and hardly a word in them. It may be scanned, and pictures of words aren't read here")
        return out

    def words(self, raw, kind, address):
        """What it is, its passages and what it says about itself."""
        if raw[:1024].lstrip().startswith(b"%PDF-"): return "PDF", self.pdf(raw), {}
        if raw[:4] in (b"PK\x03\x04", b"\x89PNG", b"\xff\xd8\xff\xe0", b"GIF8") or b"\0" in raw[:4096] and "utf-16" not in kind: raise No("it is no text, no page and no PDF")
        m = re.search(r"charset=[\"']?([\w-]+)", kind) or re.search(rb"<meta[^>]+charset=[\"']?([\w-]+)", raw[:4096]); name = (m[1] if isinstance(m[1], str) else m[1].decode()) if m else "utf-8"
        try: text = raw.decode(name, "replace")
        except (LookupError, UnicodeError): text = raw.decode("utf-8", "replace")
        if "html" in kind or re.match(r"\s*(<!doctype html|<html)", text, re.I) or address.endswith((".html", ".htm")):
            p = Text(); p.feed(text); p.close(); p.flush(); g = lambda *k: next((find.bare(v) for x in k for v in p.meta.get(x, []) if v.strip()), "")
            m = {"title": g("citation_title", "dc.title", "og:title") or find.bare(p.title), "authors": [find.bare(x) for k in ("citation_author", "dc.creator") for x in p.meta.get(k, []) if x.strip()][:50] or [x for x in [g("author")] if x], "year": (re.search(r"\b(1[5-9]|20)\d\d\b", g("citation_publication_date", "citation_date", "dc.date", "article:published_time")) or [""])[0], "in": g("citation_journal_title", "og:site_name"), "doi": find.doi(g("citation_doi", "dc.identifier"))}
            return "a page", [(f"passage {n}", t) for n, t in enumerate(p.out, 1)], {k: v for k, v in m.items() if v}
        return "a text", [(f"passage {n}", t.strip()) for n, t in enumerate(re.split(r"\n\s*\n", text), 1) if t.strip()], {}

    def source(self, d, what):
        """Gets it, and gives what will be kept and the bytes that it is made from."""
        if m := re.fullmatch(r"(?:find\s+)?#?(\d+)", what, re.I):
            try: f = json.load(open(d + "/finds")); s = f[int(m[1]) - 1] if int(m[1]) else None
            except (OSError, IndexError): s = None
            if not s: raise No(f"there is no find {m[1]}")
            what = f"doi:{s['doi']}" if s["address"].startswith("https://doi.org/") else f"arxiv:{s['arxiv']}" if s.get("arxiv") else s["address"]
            if not what.startswith(("doi:", "arxiv:")): got = self.page(what); return {**got[0], **{k: v for k, v in s.items() if v and k not in ("address", "about")}}, got[1]
        if re.match(r"(doi:\s*|https?://(dx\.)?doi\.org/)?10\.\d{4,9}/", what, re.I):
            i = find.doi(what); raw = self.fetch(f"{self.base('crossref')}/works/{urllib.parse.quote(i, safe='')}")[0]
            try: s = find.of_crossref(json.loads(raw)["message"])
            except (ValueError, KeyError, TypeError, AttributeError): raise No("Crossref doesn't answer as it should") from None
            about = s.pop("about"); return {**s, "kind": "what Crossref knows of a paper, and not the paper itself", "address": f"https://doi.org/{i}", "passages": [("the title", s["title"])] + ([("the abstract", about)] if about else [])}, raw
        if m := re.fullmatch(r"(?:arxiv:\s*|https?://arxiv\.org/(?:abs|pdf)/)([a-z.-]+/\d{7}|\d{4}\.\d{4,5})(v\d+)?(?:\.pdf)?", what, re.I):
            base = self.base("arxiv"); raw = self.fetch(f"{base}/api/query?id_list={m[1]}{m[2] or ''}")[0]
            try: s = find.of_arxiv(raw)[0]
            except (ValueError, IndexError, SyntaxError): raise No("arXiv has no such paper, or doesn't answer as it should") from None
            about = s.pop("about"); s["passages"] = [("the title", s["title"]), ("the abstract", about)]; s["kind"] = "the abstract of a preprint"
            try: pdf = self.fetch(f"{'https://arxiv.org' if base == find.PLACES['arxiv'][1] else base}/pdf/{s['arxiv']}")[0]; s["passages"] += self.pdf(pdf); s["kind"] = "a preprint, all of it"; raw = pdf
            except No: s["kind"] += ", because its PDF couldn't be read"
            return s, raw
        if re.match(r"https?://", what, re.I): return self.page(what)
        raw = self.from_work(what); kind, passages, meta = self.words(raw, "", what); return {"title": what.split("/")[-1], **meta, "kind": kind, "address": what, "passages": passages}, raw

    def page(self, url):
        url = url.split("#")[0]; raw, kind, end = self.fetch(url); what, passages, meta = self.words(raw, kind, end)
        s = {"title": urllib.parse.unquote(urllib.parse.urlsplit(end).path.split("/")[-1]), **meta, "kind": what, "address": url, "passages": passages}
        if end != url: s["end"] = end
        return s, raw

    def base(self, place): return (self.places.get(place) or find.PLACES[place][1]).replace("{lang}", self.lang)

    # The tools

    def find(self, a):
        words = str(a.get("words") or "").strip(); d = self.shelf(a); all_ = [p.strip().lower() for p in re.split(r"[,;]", str(a.get("in") or "")) if p.strip()] or list(self.places); out, finds, bad = [], [], []
        if not words: raise No("there are no words to look for")
        if wrong := [p for p in all_ if p not in self.places]: raise No(f"there is nothing called that to look in. There {'is' if len(self.places) == 1 else 'are'} {', '.join(self.places) or 'none, and the owner has to name one'}")
        for p in all_:
            try:
                got = find.read(p, self.base(p), self.fetch(find.ask(p, self.base(p), words), 5_000_000)[0])[:8]
            except No as e: bad.append(f"{p}: {e}"); continue
            except (ValueError, KeyError, TypeError, AttributeError, SyntaxError): bad.append(f"{p}: it doesn't answer as it should"); continue
            for r in got:
                if r.get("doi") and r["doi"] in [f.get("doi") for f in finds] or r["address"] in [f["address"] for f in finds]: continue
                finds.append(r); by = ", ".join((r.get("authors") or [])[:3]) + (" and others" if len(r.get("authors") or []) > 3 else "")
                out.append(f"find {len(finds)} ({p}): {'WITHDRAWN: ' if r.get('withdrawn') else ''}{r['title']}\n  " + ". ".join(x for x in (by, r.get("in"), r.get("year"), r["address"]) if x) + (f"\n  {r['about'][:400]}" if r.get("about") else ""))
        if finds: self.write(d + "/finds", json.dumps(finds, ensure_ascii=False).encode())
        if not finds and len(bad) == len(all_): raise No(". ".join(bad))
        return "\n".join(out or ["Nothing was found."]) + "".join(f"\n(Nothing from {b}.)" for b in bad)

    def open(self, a):
        what, d = str(a.get("what") or "").strip().strip("<>"), self.shelf(a); note = ""
        if not what: raise No("it has to say what to open")
        if m := re.fullmatch(r"(?:source\s+#?|\[)(\d+)\]?", what, re.I): s = self.one(d, int(m[1]))
        else:
            s, raw = self.source(d, what)
            if not s["passages"]: raise No("there isn't a word in it that can be read. The page may be made by scripts, and then only a browser sees it")
            s, before = self.keep(d, s, raw)
            if before: note = f"\n(Source {before} is the same address, and it said something else then.)"
        try: start = int(a.get("from") or 0)
        except (TypeError, ValueError): start = 0
        P = s["passages"]; size = sum(len(t) for _, t in P); pick = list(range(max(0, start - 1), len(P)))
        if size > PIECE and not start:
            # The passages that share the rarest words with the question, in their own order, and the beginning.
            stem = lambda t: {w[:6] for w in re.findall(r"\w{3,}", cite.level(t))}; has = [stem(t) for _, t in P]; want = stem(str(a.get("for") or "")); rare = {w: 1 / (1 + sum(w in h for h in has)) for w in want}
            best = sorted(pick, key=lambda i: -(sum(rare[w] for w in want & has[i]) + (0.01 if i < 3 else 0))); left, pick = PIECE, []
            for i in best:
                if left <= 0: break
                pick.append(i); left -= min(len(P[i][1]), left) + 20
            pick.sort()
        out, left, last = [], PIECE + 1_000 if len(pick) < len(P) and not start else PIECE, None
        for i in pick:
            if left <= 0: break
            if last is not None and i != last + 1: out.append("(…)")
            t = P[i][1]; out.append(f"({i + 1}, {P[i][0]}) {t[:left]}{' (cut)' if len(t) > left else ''}"); left -= len(t) + 20; last = i
        head = f"Source [{s['n']}]: {s['title'] or 'without a title'}\n" + "".join(f"{k}: {v}\n" for k, v in (("By", ", ".join((s.get("authors") or [])[:8])), ("In", s.get("in")), ("Year", s.get("year")), ("Address", s["address"]), ("It is", s["kind"]), ("Opened", s["at"])) if v)
        if s.get("withdrawn"): head += "THIS PAPER WAS WITHDRAWN. Don't lean on it.\n"
        return head + note + "\n" + "\n".join(out) + (f"\n\n(These are parts of {len(P)} passages. `from` with a number reads on from there.)" if len(pick) < len(P) or last is not None and last < len(P) - 1 else "")

    def sources(self, a):
        d = self.shelf(a); all_ = self.all(d)
        if a.get("as") == "bibtex": return f"{len(all_)} sources for BibTeX, as a file.", base64.b64encode(find.bibtex(all_).encode()).decode(), "text/plain"
        places = "\n".join(f"  {p}: {find.PLACES[p][0]}" for p in self.places); return "\n".join(find.line(s) for s in all_) if all_ else f"There is no source yet. `find` looks in:\n{places or '  nothing, because the owner has named no place'}"

    def check(self, a):
        text = self.from_work(str(a["path"])).decode("utf-8", "replace") if a.get("path") else str(a.get("text") or "")
        if not text.strip(): raise No("there is no text to check")
        if len(text) > 400_000: raise No("the text is too long to check at once")
        d = self.shelf(a); all_, changed = {}, []
        for s in self.all(d):
            if hashlib.sha256(open(f"{d}/{s['n']}.raw", "rb").read()).hexdigest() != s["digest"]: changed.append(s["n"]); continue
            all_[s["n"]] = for_check(s)
        return cite.report(text, list(all_.values()), [f"What was kept of source [{n}] isn't as it was, so nothing is checked against it" for n in changed])[1]

    def use(self, name, a):
        try:
            self.__init__(self.place)
            if name not in [t["name"] for t in TOOLS]: raise No("there is no such tool")
            got = getattr(self, name)(a)
            if isinstance(got, tuple): return {"content": [{"type": "text", "text": got[0]}, {"type": "resource", "resource": {"uri": "file:///it", "mimeType": got[2], "blob": got[1]}}], "isError": False}
            return mcp.text(got)
        except No as e: return mcp.text(f"{e}.", True)


def main():
    os.umask(0o077); place = sys.argv[1]
    try: l = Library(place)
    except No as e: print(e, file=sys.stderr); return 1
    for line in sys.stdin.buffer:
        try: m = json.loads(line)
        except ValueError: continue
        r = mcp.answer(m, "library", TOOLS, l.use)
        if r: mcp.say(r)


if __name__ == "__main__": sys.exit(main())
