"""Works out the formulas of a spreadsheet, as far as it knows them. What it doesn't know it says, and never guesses."""
import calendar, datetime as dt, decimal, math, re

class Unknown(Exception): "This formula, or something in it, isn't known here."
class Unread(Unknown): "Not even its form is."
class Bad(Exception): "An error as a cell shows it, such as #DIV/0!"

CELL = r"\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})"
TOKEN = re.compile(r"""\s*(?:(?P<text>"(?:[^"]|"")*")|(?P<error>\#(?:N/A|VALUE!|REF!|DIV/0!|NUM!|NAME\?|NULL!))
    |(?P<sheet>'(?:[^']|'')+'!|[A-Za-z_\u0080-\uffff][\w.\u0080-\uffff]*!)
    |(?P<columns>\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(]))|(?P<rows>\$?[1-9]\d*:\$?[1-9]\d*(?![\w.]))
    |(?P<cell>\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}(?![\w(.]))|(?P<number>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)
    |(?P<name>[A-Za-z_\\\u0080-\uffff][\w.\\\u0080-\uffff]*)|(?P<sign><>|<=|>=|[-+*/^&=<>%(),;:{}\[\]@!\#]))""", re.X)

def column(letters):
    n = 0
    for c in letters.upper(): n = n * 26 + ord(c) - 64
    return n

def letters(n):
    out = ""
    while n: n, r = divmod(n - 1, 26); out = chr(65 + r) + out
    return out

def tokens(text):
    out, at = [], 0
    while at < len(text.rstrip()):
        m = TOKEN.match(text, at)
        if not m: raise Unread(text[at:at + 10])
        out.append((m.lastgroup, m[m.lastgroup], m.start(m.lastgroup))); at = m.end()
    return out

def moved(formula, right, down):
    """The same formula in another cell: what has no $ goes along."""
    def one(m):
        c, r = m[2] if m[1] else letters(column(m[2]) + right), m[4] if m[3] else str(int(m[4]) + down)
        if not m[1] and column(m[2]) + right < 1 or int(r) < 1: return "#REF!"
        return m[1] + c + m[3] + r
    out, at = "", 0
    for kind, word, start in tokens(formula):
        out += formula[at:start]; at = start + len(word)
        if kind == "cell": word = re.sub(r"(\$?)([A-Za-z]{1,3})(\$?)(\d+)", one, word)
        elif kind == "columns" and right: word = ":".join(p if p[0] == "$" else letters(column(p) + right) for p in word.split(":"))
        elif kind == "rows" and down: word = ":".join(p if p[0] == "$" else str(int(p) + down) for p in word.split(":"))
        out += word
    return out + formula[at:]


class Area:
    """Cells, as a list of rows. A single one counts as a value too."""
    def __init__(self, sheet, a, b, book): self.sheet, self.a, self.b, self.book = sheet, a, b, book
    def rows(self):
        (c1, r1), (c2, r2) = self.a, self.b; far = self.book.size(self.sheet)
        # A whole column ends where the sheet does.
        c2, r2 = min(c2, max(far[0], c1)), min(r2, max(far[1], r1))
        if (c2 - c1 + 1) * (r2 - r1 + 1) > 500_000: raise Unknown("so many cells")
        return [[self.book.value(self.sheet, c, r) for c in range(c1, c2 + 1)] for r in range(r1, r2 + 1)]
    def shape(self): return self.b[0] - self.a[0], self.b[1] - self.a[1]

EPOCH = dt.datetime(1899, 12, 30)
def serial(d): return (d - EPOCH).total_seconds() / 86400
def date(n):
    n = number(n)
    # 1900 had no 29 February, and Excel thinks so. Before March of that year all days are off by one.
    if n < 61 or n > 2_958_465: raise Unknown("a day so long ago")
    return EPOCH + dt.timedelta(days=int(n))

def one(v):
    if isinstance(v, Area):
        if v.a != v.b: raise Unknown("many cells where one is meant")
        return v.book.value(v.sheet, *v.a)
    if isinstance(v, list): return one(v[0][0])
    return v

def number(v):
    v = one(v)
    if isinstance(v, Exception): raise v
    if v is None: return 0
    if isinstance(v, (bool, int, float)): return v + 0
    # A text such as "3" is counted as a number, and how "1,5" reads depends on the country.
    if re.fullmatch(r"\s*-?\d+(\.\d+)?\s*", v): return float(v)
    if v.strip() == "" or not re.search(r"\d", v): raise Bad("#VALUE!")
    raise Unknown("a text as a number")

def text(v):
    v = one(v)
    if isinstance(v, Exception): raise v
    if v is None: return ""
    if isinstance(v, bool): return "TRUE" if v else "FALSE"
    if isinstance(v, (int, float)): return general(v)
    return v

def general(n):
    if n == int(n) and abs(n) < 1e15: return str(int(n))
    if abs(n) >= 1e11 or abs(n) < 1e-9: raise Unknown("such a number as a text")
    return f"{n:.10g}" if len(f"{abs(n):.10g}") <= 12 else f"{n:.9g}"

def truth(v):
    v = one(v)
    if isinstance(v, Exception): raise v
    if v is None: return False
    if isinstance(v, str):
        if v.upper() in ("TRUE", "FALSE"): return v.upper() == "TRUE"
        raise Bad("#VALUE!")
    return bool(v)

def compare(op, a, b):
    a, b = one(a), one(b)
    for v in (a, b):
        if isinstance(v, Exception): raise v
    kind = lambda v: 2 if isinstance(v, bool) else 1 if isinstance(v, str) else 0
    if a is None: a = "" if isinstance(b, str) else False if isinstance(b, bool) else 0
    if b is None: b = "" if isinstance(a, str) else False if isinstance(a, bool) else 0
    if kind(a) != kind(b): a, b = kind(a), kind(b)
    elif isinstance(a, str):
        a, b = a.lower(), b.lower()
        if op not in ("=", "<>") and not (a + b).isascii(): raise Unknown("the order of such letters")
    else: a, b = near(a), near(b)
    return {"=": a == b, "<>": a != b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b}[op]

def near(n): return n if isinstance(n, (int, bool)) or n == 0 else float(f"{n:.15g}")

def flat(args, strict=False):
    """The numbers in what is given. Texts in cells don't count, and those written into the formula do."""
    for a in args:
        if isinstance(a, (Area, list)):
            for row in a.rows() if isinstance(a, Area) else a:
                for v in row:
                    if isinstance(v, Exception): raise v
                    if isinstance(v, (int, float)) and not isinstance(v, bool): yield v
        else: yield number(a)

def each(args):
    for a in args:
        if isinstance(a, Area): yield from (v for row in a.rows() for v in row)
        elif isinstance(a, list): yield from (v for row in a for v in row)
        else: yield a

def rounded(v, digits, how):
    v, digits = number(v), int(number(digits))
    if abs(digits) > 20: raise Unknown("so many digits")
    return float(decimal.Decimal(f"{v:.15g}").quantize(decimal.Decimal(1).scaleb(-digits), how, decimal.Context(60)))

def fits(rule):
    """What SUMIF and the like take: 5, ">5", "<>x", "ab*"."""
    rule = one(rule)
    if isinstance(rule, Exception): raise rule
    m = re.match(r"(<>|<=|>=|=|<|>)?(.*)$", rule, re.S) if isinstance(rule, str) else (None, None, rule); op, want = m[1] or "=", m[2]
    if isinstance(want, str) and re.fullmatch(r"-?\d+(\.\d+)?", want): want = float(want)
    elif isinstance(want, str) and re.fullmatch(r"[-\d.,/:% ]*\d[-\d.,/:% ]*", want): raise Unknown("such a condition")
    if want is None: want = 0
    if isinstance(want, str):
        if want == "": return lambda v: (v is None or v == "" and op == "=" and not m[1]) == (op == "=")
        if op not in ("=", "<>"): return lambda v: isinstance(v, str) and compare(op, v, want)
        shape = re.compile("".join({"*": ".*", "?": "."}.get(p, re.escape(p[-1:] if p[:1] == "~" else p)) for p in re.findall(r"~[*?~]|[^~]|~", want)) + r"\Z", re.I | re.S)
        return lambda v: (isinstance(v, str) and bool(shape.match(v))) == (op == "=")
    def test(v):
        if isinstance(v, str) and re.fullmatch(r"\s*-?\d+(\.\d+)?\s*", v): v = float(v)
        same = isinstance(v, (int, float)) and not isinstance(v, bool)
        return same and compare(op, v, want) if op != "<>" else not (same and near(v) == near(want))
    return test

def many(pairs, n=None):
    """Which places fit all of these conditions."""
    if len(pairs) % 2: raise Unknown("a condition without its end")
    out = None
    for area, rule in zip(pairs[::2], pairs[1::2]):
        if not isinstance(area, Area): raise Unknown("a condition on no cells")
        test = fits(rule); got = [[test(v) for v in row] for row in area.rows()]
        if out is not None and (len(out), len(out[0])) != (len(got), len(got[0])): raise Unknown("areas of other sizes")
        out = got if out is None else [[a and b for a, b in zip(x, y)] for x, y in zip(out, got)]
    return out

def picked(area, which):
    rows = Area(area.sheet, area.a, (area.a[0] + len(which[0]) - 1, area.a[1] + len(which) - 1), area.book).rows()
    for row, w in zip(rows, which):
        for v, yes in zip(row, w):
            if not yes: continue
            if isinstance(v, Exception): raise v
            if isinstance(v, (int, float)) and not isinstance(v, bool): yield v

def average(all_): all_ = list(all_); return math.fsum(all_) / len(all_) if all_ else oops("#DIV/0!")
def oops(what): raise Bad(what)
def median(all_): a = sorted(all_); n = len(a); return oops("#NUM!") if not n else a[n // 2] if n % 2 else (a[n // 2 - 1] + a[n // 2]) / 2

def seek(want, line, how):
    want = one(want)
    if isinstance(want, Exception): raise want
    if how == 0:
        test = fits("=" + want if isinstance(want, str) and want and not re.search(r"\d", want) else want) if isinstance(want, str) and re.search("[*?~]", want) else lambda v: v is not None and (isinstance(v, str), isinstance(v, bool)) == (isinstance(want, str), isinstance(want, bool)) and compare("=", v, want)
        for i, v in enumerate(line):
            if not isinstance(v, Exception) and test(v): return i
        raise Bad("#N/A")
    # Looking for the nearest wants them in order, and what comes out where they aren't is for nobody to say.
    same = [(i, v) for i, v in enumerate(line) if v is not None and not isinstance(v, Exception) and isinstance(v, str) == isinstance(want, str)]
    if any(compare("<" if how > 0 else ">", b, a) for (_, a), (_, b) in zip(same, same[1:])): raise Unknown("a list that isn't in order")
    best = [i for i, v in same if compare("<=" if how > 0 else ">=", v, want)]
    return best[-1] if best else oops("#N/A")

def look_up(a, down):
    want, area, n = a[0], a[1].rows() if isinstance(a[1], Area) else a[1], int(number(a[2])); how = 1 if len(a) < 4 or truth(a[3]) else 0
    if not down: area = [list(x) for x in zip(*area)]
    i = seek(want, [row[0] for row in area], how)
    if not 1 <= n <= len(area[0]): raise Bad("#REF!" if n > 0 else "#VALUE!")
    return area[i][n - 1]

def month(d, n): y, m = divmod(d.year * 12 + d.month - 1 + n, 12); return y, m + 1
def edate(a): d = date(a[0]); y, m = month(d, int(number(a[1]))); return serial(dt.datetime(y, m, min(d.day, calendar.monthrange(y, m)[1])))
def eomonth(a): y, m = month(date(a[0]), int(number(a[1]))); return serial(dt.datetime(y, m, calendar.monthrange(y, m)[1]))
def make_date(a):
    y, m, d = (int(number(x)) for x in a)
    if y < 1900: raise Unknown("such a year")
    y2, m2 = divmod(y * 12 + m - 1, 12); n = serial(dt.datetime(y2, m2 + 1, 1)) + d - 1; date(n); return n
def weekday(a):
    k = int(number(a[1])) if len(a) > 1 else 1; w = date(a[0]).weekday()
    return {1: (w + 1) % 7 + 1, 2: w + 1, 3: w}[k] if k in (1, 2, 3) else oops("#NUM!") if k < 11 or k > 17 else (w - k + 11) % 7 + 1
def pay(a):
    r, n, p = (number(x) for x in a[:3]); f, start = number(a[3]) if len(a) > 3 else 0, number(a[4]) if len(a) > 4 else 0
    return -(p + f) / n if r == 0 else -(p * (1 + r) ** n + f) * r / (((1 + r) ** n - 1) * (1 + r * start))
def index(a):
    area, r = a[0], int(number(a[1])); c = int(number(a[2])) if len(a) > 2 else None; rows = area.rows() if isinstance(area, Area) else area
    if c is None: r, c = (1, r) if len(rows) == 1 else (r, 1)
    if r < 1 or c < 1: raise Unknown("a whole row")
    return rows[r - 1][c - 1] if r <= len(rows) and c <= len(rows[0]) else oops("#REF!")
def match(a):
    rows = a[1].rows() if isinstance(a[1], Area) else a[1]
    if len(rows) > 1 and len(rows[0]) > 1: raise Bad("#N/A")
    return seek(a[0], rows[0] if len(rows) == 1 else [r[0] for r in rows], int(number(a[2])) if len(a) > 2 else 1) + 1
def xlookup(a):
    if len(a) > 4: raise Unknown("XLOOKUP of that kind")
    line, out = list(each([a[1]])), list(each([a[2]]))
    if len(line) != len(out): raise Unknown("XLOOKUP of whole rows")
    try: return out[seek(a[0], line, 0)]
    except Bad:
        if len(a) == 4: return one(a[3])
        raise
def product_sum(a):
    all_ = [x.rows() if isinstance(x, Area) else x for x in a]
    if any(not isinstance(x, list) or (len(x), len(x[0])) != (len(all_[0]), len(all_[0][0])) for x in all_): raise Unknown("areas of other sizes")
    def num(v):
        if isinstance(v, Exception): raise v
        return v if isinstance(v, (int, float)) and not isinstance(v, bool) else 0
    return math.fsum(math.prod(num(x[r][c]) for x in all_) for r in range(len(all_[0])) for c in range(len(all_[0][0])))
def joined(a):
    gap, skip = text(a[0]), truth(a[1]); return gap.join(t for t in (text(v) for v in each(a[2:])) if t or not skip)
def part(a, right=False):
    s, n = text(a[0]), int(number(a[1])) if len(a) > 1 else 1; return oops("#VALUE!") if n < 0 else s[max(0, len(s) - n):] if right else s[:n]
def mid(a): s, i, n = text(a[0]), int(number(a[1])), int(number(a[2])); return oops("#VALUE!") if i < 1 or n < 0 else s[i - 1:i - 1 + n]
def logic(how):
    def go(a):
        all_ = []
        for x in a:
            for v in (each([x]) if isinstance(x, (Area, list)) else [x]):
                if isinstance(v, Exception): raise v
                if isinstance(x, (Area, list)) and (v is None or isinstance(v, str)): continue
                all_.append(truth(v))
        return how(all_) if all_ else oops("#VALUE!")
    return go

D = decimal
KNOWN = {
    "SUM": lambda a: math.fsum(flat(a)), "AVERAGE": lambda a: average(flat(a)), "MIN": lambda a: min(flat(a), default=0), "MAX": lambda a: max(flat(a), default=0), "MEDIAN": lambda a: median(flat(a)),
    "PRODUCT": lambda a: math.prod(list(flat(a)) or [0]), "COUNT": lambda a: sum(isinstance(v, (int, float)) and not isinstance(v, bool) for v in each(a)), "COUNTA": lambda a: sum(v is not None for v in each(a)), "COUNTBLANK": lambda a: sum(v is None or v == "" for v in each(a)),
    "AND": logic(all), "OR": logic(any), "NOT": lambda a: not truth(a[0]), "ROUND": lambda a: rounded(a[0], a[1], D.ROUND_HALF_UP), "ROUNDUP": lambda a: rounded(a[0], a[1], D.ROUND_UP), "ROUNDDOWN": lambda a: rounded(a[0], a[1], D.ROUND_DOWN), "TRUNC": lambda a: rounded(a[0], a[1] if len(a) > 1 else 0, D.ROUND_DOWN),
    "INT": lambda a: math.floor(near(number(a[0]))), "ABS": lambda a: abs(number(a[0])), "SQRT": lambda a: math.sqrt(number(a[0])) if number(a[0]) >= 0 else oops("#NUM!"), "POWER": lambda a: power(number(a[0]), number(a[1])), "PI": lambda a: math.pi, "EXP": lambda a: math.exp(number(a[0])),
    "MOD": lambda a: number(a[0]) - number(a[1]) * math.floor(number(a[0]) / number(a[1])) if number(a[1]) else oops("#DIV/0!"), "SIGN": lambda a: (number(a[0]) > 0) - (number(a[0]) < 0),
    "SUMIF": lambda a: math.fsum(picked(a[2] if len(a) > 2 else a[0], many(a[:2]))), "COUNTIF": lambda a: sum(map(sum, many(a[:2]))), "AVERAGEIF": lambda a: average(picked(a[2] if len(a) > 2 else a[0], many(a[:2]))),
    "SUMIFS": lambda a: math.fsum(picked(a[0], many(a[1:]))), "COUNTIFS": lambda a: sum(map(sum, many(a))), "AVERAGEIFS": lambda a: average(picked(a[0], many(a[1:]))), "SUMPRODUCT": product_sum,
    "VLOOKUP": lambda a: look_up(a, True), "HLOOKUP": lambda a: look_up(a, False), "INDEX": index, "MATCH": match, "XLOOKUP": xlookup,
    "CONCATENATE": lambda a: "".join(map(text, a)), "CONCAT": lambda a: "".join(map(text, each(a))), "TEXTJOIN": joined, "LEFT": part, "RIGHT": lambda a: part(a, True), "MID": mid, "LEN": lambda a: len(text(a[0])), "TRIM": lambda a: re.sub(" +", " ", text(a[0])).strip(" "), "UPPER": lambda a: text(a[0]).upper(), "LOWER": lambda a: text(a[0]).lower(),
    "DATE": make_date, "YEAR": lambda a: date(a[0]).year, "MONTH": lambda a: date(a[0]).month, "DAY": lambda a: date(a[0]).day, "WEEKDAY": weekday, "EDATE": edate, "EOMONTH": eomonth, "DAYS": lambda a: int(number(a[0])) - int(number(a[1])), "PMT": pay,
    "ISNUMBER": lambda a: isinstance(one(a[0]), (int, float)) and not isinstance(one(a[0]), bool), "ISTEXT": lambda a: isinstance(one(a[0]), str), "NA": lambda a: oops("#N/A"), "TRUE": lambda a: True, "FALSE": lambda a: False,
}

# What came after 2007 has a sign before it in the file, and without that Excel shows #NAME?.
NEW = {**{n: "_xlfn." for n in "CONCAT TEXTJOIN IFNA IFS SWITCH MAXIFS MINIFS XLOOKUP XMATCH SEQUENCE UNIQUE RANDARRAY SORTBY LET STDEV.S STDEV.P VAR.S VAR.P PERCENTILE.INC PERCENTILE.EXC QUARTILE.INC RANK.EQ RANK.AVG MODE.SNGL NUMBERVALUE ISOWEEKNUM TEXTSPLIT TEXTBEFORE TEXTAFTER VSTACK HSTACK TAKE DROP CEILING.MATH FLOOR.MATH FORMULATEXT DAYS XOR".split()}, "FILTER": "_xlfn._xlws.", "SORT": "_xlfn._xlws."}

def plain(name): return re.sub(r"(?i)^_xlfn\.(_xlws\.)?", "", name)

def filed(formula, back=False):
    """A formula as the file has it, or back as people write it."""
    if back: return re.sub(r'("(?:[^"]|"")*")|_xlfn\.(?:_xlws\.)?', lambda m: m[1] or "", formula)
    out, at, t = "", 0, tokens(formula)
    for (kind, word, start), after in zip(t, [*t[1:], (None, None, 0)]):
        out += formula[at:start] + (NEW.get(word.upper(), "") if kind == "name" and after[1] == "(" else "") + word; at = start + len(word)
    return out + formula[at:]

def caught(f):
    try: return f()
    except Bad as e: return e

def power(a, b):
    try: v = float(a) ** b
    except ZeroDivisionError: raise Bad("#DIV/0!")
    except OverflowError: raise Bad("#NUM!")
    return oops("#NUM!") if isinstance(v, complex) or a == b == 0 else v


class Formula:
    """Reads it once, and works it out as often as wanted. `uses` are the areas it names."""
    def __init__(self, source, sheet, book):
        self.t, self.i, self.sheet, self.book, self.uses, self.unsure = tokens(source), 0, sheet, book, [], False
        self.run = self.level(0)
        if self.i < len(self.t): raise Unread(self.t[self.i][1])
    def peek(self): return self.t[self.i][:2] if self.i < len(self.t) else (None, None)
    def take(self, *words):
        kind, word = self.peek()
        if kind == "sign" and word in words: self.i += 1; return word
    def need(self, word):
        if not self.take(word): raise Unread(str(self.peek()[1] or "its end"))
    LEVELS = [("=", "<>", "<", ">", "<=", ">="), ("&",), ("+", "-"), ("*", "/"), ("^",)]
    def level(self, n):
        if n == len(self.LEVELS): return self.sign()
        left = self.level(n + 1)
        while op := self.take(*self.LEVELS[n]): left = self.pair(op, left, self.level(n + 1))
        return left
    def pair(self, op, a, b):
        def go():
            x, y = a(), b()
            if any(isinstance(v, Area) and v.a != v.b for v in (x, y)):
                # Cell by cell is what SUMPRODUCT and arrays want, and what a plain cell shows then depends on the program.
                raise Unknown("areas in a sum")
            if op in self.LEVELS[0]: return compare(op, x, y)
            if op == "&": return text(x) + text(y)
            x, y = number(x), number(y)
            if op == "/": return x / y if y else oops("#DIV/0!")
            if op == "^": return power(x, y)
            v = x + y if op == "+" else x - y if op == "-" else x * y
            # As in Excel, a difference that is only the last bit counts as none.
            return 0 if op in "+-" and v and abs(v) < 1e-15 * max(abs(x), abs(y)) * 4 else v
        return go
    def sign(self):
        if op := self.take("-", "+"): inner = self.sign(); return (lambda: -number(inner())) if op == "-" else inner
        v = self.atom()
        while self.take("%"): v = (lambda w: lambda: number(w()) / 100)(v)
        return v
    def atom(self):
        kind, word = self.peek(); self.i += 1
        if kind == "number": n = float(word); n = int(n) if n == int(n) and abs(n) < 1e15 else n; return lambda: n
        if kind == "text": s = word[1:-1].replace('""', '"'); return lambda: s
        if kind == "error": return lambda: oops(word)
        if kind == "sign" and word == "(":
            v = self.level(0); self.need(")"); return v
        sheet = self.sheet
        if kind == "sheet":
            name = word[:-1]; name = name[1:-1].replace("''", "'") if name[0] == "'" else name; sheet = self.book.sheet(name)
            if sheet is None: raise Unknown(f"the sheet {name}")
            kind, word = self.peek(); self.i += 1
            if kind not in ("cell", "columns", "rows"): raise Unknown(str(word))
        if kind in ("cell", "columns", "rows"):
            place = lambda w: (column(re.match(CELL, w)[1]), int(re.match(CELL, w)[2]))
            if kind == "cell":
                a = b = place(word)
                if self.peek() == ("sign", ":"):
                    self.i += 1; k, w = self.peek(); self.i += 1
                    if k != "cell": raise Unknown(str(w))
                    b = place(w)
            elif kind == "columns": x, y = (column(p.strip("$")) for p in word.split(":")); a, b = (x, 1), (y, 1_048_576)
            else: x, y = (int(p.strip("$")) for p in word.split(":")); a, b = (1, x), (16_384, y)
            a, b = (min(a[0], b[0]), min(a[1], b[1])), (max(a[0], b[0]), max(a[1], b[1])); area = Area(sheet, a, b, self.book); self.uses.append((sheet, a, b)); return lambda: area
        if kind == "name":
            up = plain(word.upper())
            if self.take("("):
                args = []
                if not self.take(")"):
                    while True:
                        args.append((lambda: None) if self.peek() in (("sign", ","), ("sign", ")")) else self.level(0))
                        if self.take(")"): break
                        self.need(",")
                return self.function(up, args)
            if up in ("TRUE", "FALSE"): return lambda: up == "TRUE"
            inner = self.book.name(word, self.sheet)
            if inner is None: raise Unknown(word)
            f = Formula(inner, self.sheet, self.book); self.uses += f.uses; return f.run
        raise Unread(str(word or "its end"))
    def function(self, name, args):
        def value(f):
            v = f()
            return one(v) if isinstance(v, Area) and v.a == v.b else v
        if name == "IF":
            if not 2 <= len(args) <= 3: raise Unknown("IF with so many parts")
            return lambda: value(args[1]) if truth(args[0]()) else value(args[2]) if len(args) > 2 else False
        if name in ("IFERROR", "IFNA", "ISERROR"):
            def go():
                try:
                    v = one(args[0]())
                    if isinstance(v, Exception): raise v
                    return False if name == "ISERROR" else 0 if v is None else v
                except Bad as e:
                    if name == "IFNA" and str(e) != "#N/A": raise
                    return True if name == "ISERROR" else one(args[1]())
            return go
        def go():
            if name not in KNOWN: raise Unknown(name)
            try: return KNOWN[name]([a() for a in args] if name not in ("COUNT", "COUNTA") else [caught(a) for a in args])
            except (IndexError, TypeError, AttributeError): raise Unknown(name)
            except (OverflowError, ValueError): raise Bad("#NUM!")
        return go
