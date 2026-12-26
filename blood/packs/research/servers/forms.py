"""What a page wants to send, whether that needs a yes, and how it is put to the owner. No browser in here, so all of it can be tested alone."""
import base64, dataclasses, email.parser, email.policy, hashlib, json, re, urllib.parse
from gate import site_of, split

MOST_SHOWN, MOST_FIELDS = 300, 60


@dataclasses.dataclass
class Asked:
    """A request that waits in front of the gate."""
    method: str
    url: str
    kind: str = "Fetch"      # what the browser calls it
    top: bool = False        # it would take the place of the whole page
    form: bool = False       # a form asks for it, and not a link or a script
    type: str = ""           # the content type
    body: bytes = b""
    unseen: bool = False     # part of what it sends couldn't be read, such as a file
    headers: str = ""        # what a script of the page can write into them


def says(text, typed):
    text = urllib.parse.unquote_plus(text).casefold(); return any(len(v.strip()) >= 3 and v.strip().casefold() in text for v in typed)

def carries(url, typed):
    """Whether an address has something in it that was filled in, behind the name of the server."""
    u = urllib.parse.urlsplit(url); return says(f"{u.path}?{u.query}", typed)


def decide(a, sites, others, acting, typed, known=()):
    """`go`, `hold` for the owner's yes, or why it is stopped: `elsewhere`, `other`, `itself` or `odd`. It goes by what is asked of which
    server and never by what a button says. `acting` is true from a click or a key until the next step. The names of the
    servers in `known` give nothing away, since they were asked before."""
    at = split(a.url)
    if not at: return "odd"
    site, get = site_of(sites, a.url), a.method in ("GET", "HEAD")
    if not site:
        if a.top: return "elsewhere"
        # Scripts, pictures and styles come from anywhere. What was typed goes nowhere else.
        return "go" if (get or a.method == "OPTIONS") and others and not a.form and not carries(a.url, typed) and not says(a.headers, typed) and (at[1] in known or not says(at[1], typed)) else "other"
    if a.method == "OPTIONS": return "go"
    if get: return "hold" if not site.searches and (a.form or acting and carries(a.url, typed)) else "go"
    path = urllib.parse.urlsplit(a.url).path or "/"
    if any(path == l or path.startswith(l.rstrip("/") + "/") for l in site.lets) and "/../" not in path and "%" not in path: return "go"
    return "hold" if acting else "itself"


class Pairs(list):
    """An object of JSON with all that is written there. A name can stand in it twice, and then each server takes the one it likes."""

def flat(v, at=""):
    if isinstance(v, Pairs) and v: return [x for k, w in v for x in flat(w, f"{at}.{k}" if at else str(k))]
    if isinstance(v, list) and v: return [x for i, w in enumerate(v, 1) for x in flat(w, f"{at} {i}".strip())]
    return [(at, v if isinstance(v, str) else json.dumps({} if isinstance(v, Pairs) else v))]


def fields(a):
    """What it sends as a list of names and values, and `None` if it is no form or list of ours to read."""
    if a.method in ("GET", "HEAD"): return urllib.parse.parse_qsl(urllib.parse.urlsplit(a.url).query, keep_blank_values=True)
    kind = a.type.split(";")[0].strip().lower()
    try:
        if not a.body: return []
        if kind == "application/x-www-form-urlencoded": return urllib.parse.parse_qsl(a.body.decode(), keep_blank_values=True, strict_parsing=True, errors="strict")
        if kind == "multipart/form-data":
            m = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(b"Content-Type: " + a.type.encode() + b"\r\n\r\n" + a.body)
            out = []
            for p in m.iter_parts():
                name, file = p.get_param("name", "", "content-disposition"), p.get_filename()
                raw = p.get_payload(decode=True) or b""
                out.append((name, f"the file {file}, {len(raw)} bytes" if file is not None else raw.decode()))
            return out or None
        if kind.endswith("json") or a.body[:1] in (b"{", b"["): return flat(json.loads(a.body, object_pairs_hook=Pairs, parse_float=str))
    except (ValueError, KeyError, AttributeError, RecursionError): pass
    return None


def mark(a, files=()):
    """Stands for exactly this: the same again has the same one, and with one letter changed it is another."""
    u = urllib.parse.urlsplit(a.url); kind, body = a.type, [a.body]
    # The line between the parts of a form is made up anew each time. All the rest counts to the byte, however we would read it.
    if m := re.match(r"(?i)(multipart/form-data;.*?boundary=)\"?([^\s\";]+)", kind): kind, body = m[1] + kind[m.end():], re.split(rb"(?:^|\r\n)--" + re.escape(m[2].encode()), a.body)
    return hashlib.sha256(json.dumps([a.method, f"{u.scheme}://{u.netloc}{u.path}?{u.query}", kind, [base64.b64encode(b).decode() for b in body], a.unseen, sorted(files)]).encode()).hexdigest()[:12]


def clean(t, most=MOST_SHOWN):
    t = "".join(c if c.isprintable() and not 0x2028 <= ord(c) <= 0x202e and not 0x2060 <= ord(c) <= 0x206f and ord(c) not in (0xad, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0xfeff, 0x61c, 0x180e) and not 0xe0000 <= ord(c) <= 0xe0fff else " " for c in str(t))
    t = re.sub(r"\s+", " ", t).strip(); return t if len(t) <= most else f"{t[:most]}… ({len(t)} letters)"


def is_token(v): return len(v) >= 20 and not re.search(r"\s", v) and bool(re.search(r"\d", v)) and "@" not in v and not v.startswith("http")


def shows(a, typed, button="", title="", files=(), before=""):
    """The question to the owner. `typed` is a list of (what the field is called, what was put there)."""
    u = urllib.parse.urlsplit(a.url); got = fields(a); port = f":{u.port}" if u.port else ""
    out = [f"{'It looks something up at' if a.method == 'GET' else 'It goes to'} {u.scheme}://{u.hostname}{port}", f"{a.method} {clean(u.path or '/', 200)}"]
    if before: out.insert(0, before)
    if u.query and a.method != "GET": out[-1] += f"?{clean(u.query, 300)}"
    if button: out.append(f"The button says: “{clean(button, 120)}”")
    if title: out.append(f"The page is called: “{clean(title, 120)}”")
    if got is None: out.append(f"What it sends is in a form of its own, {len(a.body)} bytes:\n{clean(a.body.decode('utf-8', 'replace'), 1200)}")
    else:
        values = {v.strip() for _, v in typed if v.strip()}; mine = [(k, v) for k, v in got if v.strip() in values]; rest = [(k, v) for k, v in got if v.strip() not in values and v != ""]; empty = [k for k, v in got if v == ""]
        if mine: out.append("Your agent filled in:\n" + "\n".join(f"  {clean(k, 80)}: {clean(v)}" for k, v in mine[:MOST_FIELDS]))
        if rest: out.append("The page adds, or had there already:\n" + "\n".join(f"  {clean(k, 80)}: {f'{len(v)} letters that look like a token, {clean(v[:6])}…' if is_token(v) else clean(v)}" for k, v in rest[:MOST_FIELDS]))
        if empty: out.append(f"Left empty: {clean(', '.join(empty), 300)}")
        if not got and not a.unseen: out.append("It sends nothing but that address." if a.method != "GET" else "")
        over = max(0, len(mine) - MOST_FIELDS) + max(0, len(rest) - MOST_FIELDS)
        if over: out.append(f"AND {over} MORE THAT AREN'T SHOWN HERE. Say no if you can't tell what they are.")
        if lost := [(k, v) for k, v in typed if v.strip() and v.strip() not in {w.strip() for _, w in got}]: out.append("Your agent filled this in too, and it isn't in there as it was written:\n" + "\n".join(f"  {clean(k, 80)}: {clean(v)}" for k, v in lost[:20]))
    for f in files: out.append(f"With the file {clean(f, 200)}")
    return "\n".join(x for x in out if x)
