"""Checks a text against the sources that it names, by counting and comparing alone. No model is asked, so what it can't know is
whether a claim follows from what is quoted. What it says is made of numbers and of the text's own words, never of a source's."""
import ast, re, unicodedata

LEAST = 3   # A quote of fewer words is a manner of speaking.
HEAD = re.compile(r"^\s{0,3}(#{1,6}\s*)?\**(sources?|references?|bibliography|literature|works cited|quellen(verzeichnis)?|literatur(verzeichnis)?|bronnen|fuentes|referencias|fontes|referências|fonti|bibliographie)\**\s*:?\s*\**\s*$", re.I)
CITE = re.compile(r"\[(\d{1,4}(?:\s*[,;–-]\s*\d{1,4})*)\](?!\()")
QUOTE = re.compile(r"“([^“”]{2,3000})”|„([^„“”]{2,3000})[“”]|«([^«»]{2,3000})»|(?<![\w\d])\"([^\"\n]{2,3000})\"(?!\w)")
NUMBER = re.compile(r"(?<![\w.,])[-−]?\d[\d.,’' \u00a0\u202f]*\d|(?<![\w.,])[-−]?\d")
SCALE = {"thousand": 3, "million": 6, "millions": 6, "billion": 9, "billions": 9, "trillion": 12, "mio": 6, "mrd": 9, "k": 3, "m": 6, "bn": 9, "millionen": 6, "milliarden": 9, "milhões": 6, "millones": 6}
MONTHS = "january february march april may june july august september october november december".split()


def level(t):
    """The same words however they are set: ligatures, curly quotes, long dashes, a word broken at the end of a line."""
    t = unicodedata.normalize("NFKC", t.replace("\u00ad", "")); t = re.sub(r"(\w)[-‐‑]\s*\n\s*(?=[^\W\d_])", r"\1", t)
    for a, b in (("“”„«»‟″", '"'), ("‘’‚‛′`´", "'"), ("‐‑‒–—―−", "-")): t = re.sub(f"[{a}]", b, t)
    t = "".join(c for c in t if not unicodedata.category(c) == "Cf"); return re.sub(r"\s+", " ", re.sub(r"[*_]{1,3}(?=\S)|(?<=\S)[*_]{1,3}", "", t)).strip().casefold()


def broken(t):
    """The same once more, for a word that a line cut in two and that is written with a dash anyway."""
    return re.sub(r"[-\s]", "", level(t))


def pieces(quote):
    """What is left out or put in by whoever quotes stands in brackets or as three dots."""
    return [p for p in (x.strip(" ,;:.") for x in re.split(r"\[[^\]]*\]|\(?…\)?|\.\.\.", quote)) if len(re.sub(r"\W", "", p)) > 1]


class Source:
    def __init__(self, n, passages, title="", address="", also=()):
        self.n, self.title, self.address, self.also = n, title, address, [a for a in also if a]; self.whole, self.starts, self.tight, self.tights = "", [], "", []
        for place, text in passages:
            self.starts.append((len(self.whole), place)); self.whole += level(text) + " "; self.tights.append((len(self.tight), place)); self.tight += broken(text)
        self.numbers = set().union(*(readings(x, w) for x, w in numbers(self.whole)), set())
    def find(self, quote):
        """Where all of its pieces stand, one after the other. Or `None`."""
        for whole, starts, how in ((self.whole, self.starts, level), (self.tight, self.tights, broken)):
            at, first = 0, None
            for p in pieces(quote):
                at = whole.find(how(p), at)
                if at < 0: break
                first = at if first is None else first; at += len(how(p))
            else:
                if first is not None: return [place for start, place in starts if start <= first][-1]
        return None
    def near(self, quote):
        """How many words from the start of the quote stand there."""
        for p in pieces(quote):
            words = level(p).split()
            if level(p) in self.whole: continue
            n = len(words)
            while n and " ".join(words[:n]) not in self.whole: n -= 1
            return " ".join(p.split()[:n][-6:]) if n >= 2 else ""
        return ""


def numbers(t):
    """Each number and the word after it."""
    out = []
    for m in NUMBER.finditer(t):
        after = re.match(r"\s*(%|[^\W\d_]+)?", t[m.end():]); out.append((m[0].strip(" .,'’"), (after[1] or "").lower()))
    return out


def readings(x, word=""):
    """What a number can mean. `1.234` is another one in Lisbon than in London, so both count."""
    x = re.sub(r"[\s'’\u00a0\u202f]", "", x.replace("−", "-")); out = set()
    def add(s):
        try: v = float(s)
        except ValueError: return
        out.add(round(v, 9))
        if word in SCALE: out.add(round(v * 10 ** SCALE[word], 6))
    if re.fullmatch(r"-?\d+([.,]\d{3})+", x): add(re.sub(r"[.,]", "", x))
    if re.fullmatch(r"-?\d{1,3}(,\d{3})+\.\d+", x): add(x.replace(",", ""))
    if re.fullmatch(r"-?\d{1,3}(\.\d{3})+,\d+", x): add(x.replace(".", "").replace(",", "."))
    if re.fullmatch(r"-?\d+([.,]\d+)?", x): add(x.replace(",", "."))
    return out | {abs(v) for v in out}


def reckon(expression):
    """Plain sums, with nothing else in them. ZeroDivisionError and ValueError if it isn't one."""
    e = expression.replace("×", "*").replace("·", "*").replace("÷", "/").replace("−", "-").replace("–", "-").replace("^", "**"); used = []
    def number(m): v = readings(m[0]); v = max(v, key=lambda x: (x == int(x) and len(m[0]) > 4, x)) if v else None; used.append((m[0], v)); return repr(v)
    e = re.sub(r"\d[\d.,]*\d|\d", number, re.sub(r"(?<=\d)[ \u00a0\u202f'’](?=\d{3}\b)", "", e)); e = re.sub(r"%", "/100", e)
    def go(n):
        if isinstance(n, ast.Expression): return go(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)): return n.value
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.USub): return -go(n.operand)
        if isinstance(n, ast.BinOp):
            a, b = go(n.left), go(n.right)
            if isinstance(n.op, ast.Add): return a + b
            if isinstance(n.op, ast.Sub): return a - b
            if isinstance(n.op, ast.Mult): return a * b
            if isinstance(n.op, ast.Div): return a / b
            if isinstance(n.op, ast.Pow) and abs(b) <= 20 and abs(a) < 1e6: return a ** b
        raise ValueError
    if len(e) > 500: raise ValueError
    try: return float(go(ast.parse(e.strip(), mode="eval"))), used
    except (SyntaxError, TypeError, OverflowError, RecursionError): raise ValueError from None


def cited(m): 
    out = []
    for p in re.split(r"[,;]", m):
        a, dash, b = re.sub("–", "-", p).partition("-"); out += range(int(a), min(int(b), int(a) + 50) + 1) if dash else [int(a)]
    return out


def sentences(block):
    """A block in sentences, with their quotes whole. A number of a source after the full stop belongs to the sentence before it."""
    held = []
    def hold(m): held.append(m[0]); return f"\x00{len(held) - 1}\x00"
    t = CITE.sub(hold, QUOTE.sub(hold, block)); t = re.sub(r"([.!?])(\s*)((?:\x00\d+\x00\s*)+)", lambda m: (m[2] + m[3].rstrip() + m[1] + " ") if all(CITE.fullmatch(held[int(i)]) for i in re.findall(r"\x00(\d+)\x00", m[3])) else m[0], t)
    back = lambda s: re.sub(r"\x00(\d+)\x00", lambda m: back(held[int(m[1])]), s)
    return [back(s) for s in re.split(r"(?<=[.!?])\s+(?=[^\s\da-z])|\n(?=\s*(?:[-*+]|\d+[.)])\s)", t) if s.strip()]


def short(t, most=90): t = re.sub(r"\s+", " ", t).strip(); return t if len(t) <= most else t[:most] + "…"


def check(text, sources, listed=True):
    """Problems as sentences, and what was looked at. `sources` maps a number to a Source."""
    wrong, seen = [], {"cites": 0, "quotes": [], "numbers": 0, "sums": 0, "used": []}
    text = re.sub(r"^(```|~~~).*?^\1\s*$", "", text, flags=re.M | re.S); text = re.sub(r"`[^`\n]*`", " ", text); lines = text.split("\n")
    head = next((i for i in range(len(lines) - 1, -1, -1) if HEAD.match(lines[i])), None); body, tail = "\n".join(lines[:head]) if head is not None else text, lines[head + 1:] if head is not None else []
    used, sums = seen["used"], set()
    # Sums first, because a sentence before one may use what comes out of it.
    for m in re.finditer(r"^[\s>*-]*\**worked out:?\**:?\s*(.+)$", body, re.M | re.I):
        line = CITE.sub(" ", m[1]).strip(" .*"); left, eq, right = line.rpartition("="); left = left.rpartition(":")[2]; got = numbers(right); from_ = [sources[n] for c in CITE.findall(m[1]) for n in cited(c) if n in sources]
        try: value, parts = reckon(left)
        except (ValueError, ZeroDivisionError): wrong.append(f"“{short(m[1])}” isn't a sum that can be worked out again. It is written like `Worked out: 210 - 34 = 176 [1]`"); continue
        seen["sums"] += 1
        if not eq or not got: wrong.append(f"“{short(m[1])}” says no result"); continue
        x, word = got[0]; digits = len(re.split(r"[.,]", x)[-1]) if re.search(r"[.,]\d{1,2}$", x) else 0; says = readings(x, word); half = 0.5 * 10 ** -digits * 1.0001 * (10 ** SCALE.get(word, 0) if word in SCALE else 1)
        if not any(abs(v - w) <= half for v in says for w in {abs(value), abs(value * 100) if word == "%" and "%" not in left and "100" not in left else abs(value)}): wrong.append(f"“{short(m[1])}” is worked out wrongly: it is {value:.10g}"); continue
        lost = [x for x, v in parts if v not in (100.0, 2.0, 1.0) and from_ and not any(readings(x) & s.numbers for s in from_) and not readings(x) & sums]
        if not from_: wrong.append(f"“{short(m[1])}” doesn't say from which source its numbers are")
        elif lost: wrong.append(f"“{short(m[1])}” uses {lost[0]}, which isn't in the source that it names")
        sums |= says
    for block in re.split(r"\n\s*\n", body):
        if not block.strip() or re.match(r"[\s>*-]*\**worked out", block, re.I): continue
        block = "\n".join(l for l in block.split("\n") if not re.match(r"[\s>*-]*\**worked out", l, re.I)); plain = re.sub(r"^\s*>\s?", "", block, flags=re.M)
        places = [(m.start(), cited(m[1])) for m in CITE.finditer(plain)]
        for _, ns in places:
            for n in ns:
                seen["cites"] += 1
                if n not in used: used.append(n)
        quotes = [(m.start(), m.end(), next(g for g in m.groups() if g)) for m in QUOTE.finditer(plain)]
        if re.match(r"\s*>", block) and not quotes: end = places[0][0] if places else len(plain); quotes = [(0, end, re.sub(r"\s[-–—]\s[^\n]*$", "", CITE.sub("", plain[:end])))]
        for start, end, q in quotes:
            if len(q.split()) < LEAST and not re.match(r"[\s.,;:]*\[\d", plain[end:]): continue
            after = [ns for at, ns in places if at >= end] or [ns for at, ns in places if at < start][-1:]
            if not after: wrong.append(f"The quote “{short(q)}” names no source"); continue
            if not pieces(q): continue
            there = [n for n in after[0] if n in sources]; found = [(n, p) for n in there if (p := sources[n].find(q)) is not None]
            if found: seen["quotes"].append((short(q, 60), found[0][0], found[0][1])); continue
            if not there: continue   # That the source doesn't exist is said below.
            other = [n for n, s in sources.items() if s.find(q) is not None]; near = sources[there[0]].near(q)
            wrong.append(f"The quote “{short(q)}” isn't in [{there[0]}]" + (f". It is in [{other[0]}]" if other else f". The source goes on differently after “…{near}”" if near else ""))
        for s in sentences(plain):
            ns = [n for m in CITE.findall(s) for n in cited(m)]; there = [sources[n] for n in ns if n in sources]
            if not there: continue
            bare = CITE.sub(" ", QUOTE.sub(" ", s)); bare = re.sub(r"https?://\S+|^\s*(?:#+|\d+[.)])\s", " ", bare)
            for x, word in numbers(bare):
                r = readings(x, word)
                if not r: r = set().union(*(readings(p) for p in re.split(r"[.,\s-]+", x) if p), set())
                seen["numbers"] += 1
                if not r & sums and not any(r & t.numbers for t in there): wrong.append(f"“{short(s)}”: {x} isn't in {' or '.join(f'[{t.n}]' for t in there)}. If it is worked out, write a line `Worked out: … = {x} [{there[0].n}]`")
    for n in used:
        if n not in sources: wrong.append(f"There is no source [{n}]")
    if not used: wrong.append("It names no source at all")
    names = lambda s: [a for a in (s.address, *s.also) if a]; same = lambda a: re.sub(r"^https?://(www\.)?|/+$|^doi:|^https?://(dx\.)?doi\.org/", "", a.strip().casefold())
    if listed and used:
        rows = {}
        for l in tail:
            m = re.match(r"[\s>*+-]*(?:\[(\d{1,4})\]:?|(\d{1,4})[.)])\s+(.+)", l)
            if m: rows[int(m[1] or m[2])] = m[3]
        if head is None: wrong.append("It has no list of its sources. Write a line `Sources`, and below it one line for each: its number, its title and its address")
        for n, row in rows.items():
            if n not in sources: wrong.append(f"The list has a source [{n}], and there is none")
            elif not any(same(a) in row.casefold() for a in names(sources[n])): wrong.append(f"In the list, [{n}] has another address than the source that was opened")
            elif sources[n].title and sum(w in level(row) for w in set(re.findall(r"\w{4,}", level(sources[n].title)))) * 2 < len(set(re.findall(r"\w{4,}", level(sources[n].title)))): wrong.append(f"In the list, [{n}] has another title than the source that was opened")
        for n in used if head is not None else ():
            if n in sources and n not in rows: wrong.append(f"[{n}] isn't in the list of sources")
    known = [same(a) for s in sources.values() for a in names(s)]
    for a in dict.fromkeys(re.findall(r"https?://[^\s<>\"'“”)\]]+", text)):
        a = a.rstrip(".,;:!?*_")
        if same(a) not in known: wrong.append(f"{short(a)} was never opened as a source")
    return list(dict.fromkeys(wrong)), seen


def report(text, kept, more=()):
    """Whether it holds, and in words what was found. `kept` is a list of what a library has of each source."""
    wrong, seen = check(text, {s["n"]: Source(s["n"], s["passages"], s["title"], s["address"], s["also"]) for s in kept}); wrong += more
    wrong += [f"[{s['n']}] was withdrawn, and the text doesn't say so" for s in kept if s["withdrawn"] and s["n"] in seen["used"] and not re.search(r"withdrawn|retracted|zurückgezogen|ingetrokken|retirad|rétract", text, re.I)]
    if wrong: return False, f"{len(wrong)} {'thing is' if len(wrong) == 1 else 'things are'} wrong:\n" + "\n".join(f"- {w}" for w in wrong[:40]) + (f"\n- and {len(wrong) - 40} more" if len(wrong) > 40 else "")
    return True, f"It holds: {len(seen['quotes'])} quotes stand in their sources word for word, {seen['numbers']} numbers do too, and {seen['sums']} sums come out." + ("" if not seen["quotes"] else " " + "; ".join(f"“{q}” is in [{n}], {p}" for q, n, p in seen["quotes"][:30]) + ".") + " Whether what you say follows from that, nobody has checked."


if __name__ == "__main__":
    # As a check of an agent's work: `must cited with did run python3 -I .cite.py report.md [SHELF]`. 77 says that it can't tell.
    import json, sys
    try:
        with open(sys.argv[1], encoding="utf-8") as f: text = f.read()
    except (OSError, IndexError): print("There is no report to check"); sys.exit(1)
    try:
        with open(__file__.rpartition("/")[0] + "/.kept.json" if "/" in __file__ else ".kept.json", encoding="utf-8") as f: kept = json.load(f).get(sys.argv[2] if len(sys.argv) > 2 else "main", [])
    except (OSError, ValueError): print("What the library keeps can't be read, so nothing was checked"); sys.exit(77)
    holds, said = report(text, kept); print(said); sys.exit(0 if holds else 1)
