"""Where sources are looked for, and how what comes back is read. Each place has a function that makes the address and one that reads
the answer, so both can be tried with an answer that was written down."""
import html, json, re, urllib.parse, xml.etree.ElementTree as ET

q = urllib.parse.quote
PLACES = {
    "wikipedia": ("an encyclopedia", "https://{lang}.wikipedia.org"),
    "crossref": ("papers and books with a DOI, of all fields", "https://api.crossref.org"),
    "arxiv": ("preprints in physics, mathematics and computing", "https://export.arxiv.org"),
    "europepmc": ("papers in medicine and biology", "https://www.ebi.ac.uk"),
    "searxng": ("the web, through a server of the owner's own", ""),
}


def bare(t): return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", str(t or "")))).strip()
def first(v): return v[0] if isinstance(v, list) and v else "" if isinstance(v, list) else v or ""
def doi(t): m = re.search(r"\b(10\.\d{4,9}/[^\s\"<>]+)", urllib.parse.unquote(t or "")); return m[1].rstrip(".,;)").lower() if m else ""


def ask(place, base, words, most=8):
    if place == "wikipedia": return f"{base}/w/api.php?action=query&list=search&format=json&utf8=1&srlimit={most}&srsearch={q(words)}"
    if place == "crossref": return f"{base}/works?rows={most}&query.bibliographic={q(words)}"
    if place == "arxiv": return f"{base}/api/query?max_results={most}&search_query=" + q(" AND ".join(f"all:{w}" for w in re.findall(r"[\w-]+", words)[:12]))
    if place == "europepmc": return f"{base}/europepmc/webservices/rest/search?format=json&resultType=core&pageSize={most}&query={q(words)}"
    if place == "searxng": return f"{base}/search?format=json&q={q(words)}"
    raise KeyError(place)


def of_crossref(w):
    when = next((w[k]["date-parts"][0][0] for k in ("published-print", "published-online", "published", "issued", "created") if (w.get(k) or {}).get("date-parts", [[None]])[0][:1] not in ([None], [])), "")
    return {"title": bare(first(w.get("title"))), "authors": [bare(f"{a.get('given', '')} {a.get('family', a.get('name', ''))}") for a in w.get("author") or []], "year": str(when), "doi": (w.get("DOI") or "").lower(), "in": bare(first(w.get("container-title"))), "publisher": bare(w.get("publisher")),
            "volume": str(w.get("volume") or ""), "number": str(w.get("issue") or ""), "pages": str(w.get("page") or ""), "type": w.get("type") or "", "address": f"https://doi.org/{(w.get('DOI') or '').lower()}", "about": bare(w.get("abstract")),
            # Crossref says this about a paper that was taken back, and nobody should lean on one.
            "withdrawn": any((u.get("type") or "").lower() in ("retraction", "withdrawal", "removal") for u in w.get("updated-by") or []) or bare(first(w.get("title"))).upper().startswith("RETRACTED")}


def of_arxiv(raw):
    A, X, out = "{http://www.w3.org/2005/Atom}", "{http://arxiv.org/schemas/atom}", []
    # The answer is somebody else's, and an entity in it could name a file or grow without end.
    if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw: raise ValueError
    for e in ET.fromstring(raw).findall(A + "entry"):
        t = lambda n, s=A: bare(e.findtext(s + n)); at = t("id"); i = re.sub(r"^https?://arxiv\.org/abs/", "", at)
        if not i or "/api/errors" in at: continue
        out.append({"title": t("title"), "authors": [bare(a.findtext(A + "name")) for a in e.findall(A + "author")], "year": t("published")[:4], "doi": t("doi", X).lower(), "arxiv": i, "in": t("journal_ref", X), "type": "preprint", "address": f"https://arxiv.org/abs/{i}", "about": t("summary")})
    return out


def read(place, base, raw):
    """What was found, as a list of the same shape for all. ValueError, KeyError or TypeError if it isn't an answer at all."""
    if place == "arxiv": return of_arxiv(raw)
    v = json.loads(raw)
    if place == "wikipedia": return [{"title": bare(r["title"]), "address": f"{base}/wiki/{q(r['title'].replace(' ', '_'))}", "about": bare(r.get("snippet")), "year": (r.get("timestamp") or "")[:4]} for r in v["query"]["search"]]
    if place == "crossref": return [of_crossref(w) for w in v["message"]["items"] if w.get("DOI")]
    if place == "europepmc":
        return [{"title": bare(r.get("title")).rstrip("."), "authors": [a.strip() for a in (r.get("authorString") or "").rstrip(".").split(",") if a.strip()], "year": str(r.get("pubYear") or ""), "doi": (r.get("doi") or "").lower(), "in": bare(((r.get("journalInfo") or {}).get("journal") or {}).get("title")), "address": f"https://europepmc.org/article/{r['source']}/{r['id']}", "about": bare(r.get("abstractText")), "type": "journal-article"} for r in v["resultList"]["result"]]
    return [{"title": bare(r.get("title")), "address": r["url"], "about": bare(r.get("content")), "year": str(r.get("publishedDate") or "")[:4]} for r in v["results"] if str(r.get("url", "")).startswith(("http://", "https://"))]


# How a source is written in a list, for a person and for BibTeX.

def line(s):
    by = "; ".join((s.get("authors") or [])[:6]) + (" and others" if len(s.get("authors") or []) > 6 else "")
    return f"[{s['n']}] " + ". ".join(x for x in (by, s.get("title") or "Without a title", s.get("in"), s.get("year")) if x).rstrip(".") + f". {s['address']}" + ("" if s.get("doi") and s["doi"] in s["address"] else f" (doi {s['doi']})" if s.get("doi") else "") + f", opened {s['at'][:10]}"


TEX = {"\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "$": r"\$", "&": r"\&", "#": r"\#", "_": r"\_", "%": r"\%", "~": r"\textasciitilde{}", "^": r"\textasciicircum{}"}
def tex(t): return "".join(TEX.get(c, c) for c in t)


def bibtex(sources):
    out, keys = [], set()
    for s in sources:
        who = re.sub(r"[^a-z]", "", ((s.get("authors") or [""])[0].split() or ["source"])[-1].lower()) or "source"; key = base = f"{who}{s.get('year') or ''}"; n = 0
        while key in keys: n += 1; key = f"{base}{chr(96 + n)}" if n < 27 else f"{base}-{n}"
        keys.add(key); kind = {"journal-article": "article", "proceedings-article": "inproceedings", "book": "book", "monograph": "book", "book-chapter": "incollection", "posted-content": "misc", "dissertation": "phdthesis"}.get(s.get("type"), "misc")
        f = [("title", "{" + tex(s.get("title") or "") + "}"), ("author", tex(" and ".join(s.get("authors") or []))), ("year", s.get("year")), ({"article": "journal", "inproceedings": "booktitle", "incollection": "booktitle"}.get(kind, "howpublished"), tex(s.get("in") or "")), ("volume", tex(s.get("volume") or "")), ("number", tex(s.get("number") or "")), ("pages", tex(s.get("pages") or "").replace("-", "--")), ("publisher", tex(s.get("publisher") or "")), ("doi", s.get("doi")),
             *((("eprint", s["arxiv"]), ("archiveprefix", "arXiv")) if s.get("arxiv") else ()), ("url", s["address"].replace("{", "%7B").replace("}", "%7D")), ("urldate", s["at"][:10])]
        out.append(f"@{kind}{{{key},\n" + "".join(f"  {k} = {{{v}}},\n" for k, v in f if v and v != "{}") + "}\n")
    return "\n".join(out)
