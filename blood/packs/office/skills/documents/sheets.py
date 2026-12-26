"""Spreadsheets as .xlsx (ECMA-376), changed where it is asked and left as they were everywhere else."""
import datetime as dt, re, zipfile
from xml.dom import minidom
import formulas
from formulas import Bad, Unknown, column, letters
from package import Package, No, kids, all_named, text_in

REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
DATES = {14, 15, 16, 17, 22, *range(27, 32), *range(34, 37), *range(50, 59)}

class Cell:
    def __init__(self, node, value, formula, old, odd): self.node, self.value, self.formula, self.old, self.odd = node, value, formula, old, odd

class Book:
    def __init__(self, path):
        self.p = Package(path); self.main = next((t for t, kind in self.p.links("") if kind.endswith("/officeDocument")), None)
        if self.main is None or not self.main.endswith("workbook.xml"): raise No("this isn't a spreadsheet of the kind .xlsx")
        w = self.p.xml(self.main); links = {i: t for t, kind, i in self.p.links(self.main, True)}; self.sheets, self.cells, self.docs, self.far = [], {}, {}, {}
        for s in all_named(w, "sheet"):
            target = links.get(s.getAttribute("r:id") or s.getAttributeNS(REL, "id"), "")
            if "/worksheets/" in target: self.sheets.append((s.getAttribute("name"), target, s.getAttribute("state")))
        self.names = {(d.getAttribute("name").lower(), d.getAttribute("localSheetId")): text_in(d) for d in all_named(w, "definedName")}
        self.order = [s.getAttribute("name") for s in all_named(w, "sheet")]
        self.old_days = any(x.getAttribute("date1904") in ("1", "true") for x in all_named(w, "workbookPr"))
        shared = next((t for t, kind in self.p.links(self.main) if kind.endswith("/sharedStrings")), None)
        self.texts = ["".join(text_in(t) for t in all_named(si, "t") if t.parentNode.localName != "rPh") for si in all_named(self.p.xml(shared), "si")] if shared else []
        self.styles = next((t for t, kind in self.p.links(self.main) if kind.endswith("/styles")), None); self.dates, self.fresh = self.date_styles(), {}
        for name, *_ in self.sheets: self.load(name)
        self.worked, self.busy = {}, set()
    def date_styles(self):
        if not self.styles: return set()
        s = self.p.xml(self.styles); own = {int(f.getAttribute("numFmtId")) for f in all_named(s, "numFmt") if re.search(r"[dyh]", re.sub(r'"[^"]*"|\\.|\[[^\]]*\]', "", f.getAttribute("formatCode").lower()))}
        xfs = next(iter(all_named(s, "cellXfs")), None)
        return {i for i, x in enumerate(kids(xfs, "xf")) if int(x.getAttribute("numFmtId") or 0) in DATES | own} if xfs else set()
    def sheet(self, name): return next((n for n, *_ in self.sheets if n.lower() == name.lower()), None)
    def name(self, word, sheet):
        where = str(self.order.index(sheet)) if sheet in self.order else ""
        return self.names.get((word.lower(), where)) or self.names.get((word.lower(), ""))
    def size(self, sheet): return self.far[sheet]
    def load(self, name):
        doc = self.p.xml(next(t for n, t, _ in self.sheets if n == name)); self.docs[name] = doc; cells, shared, at = {}, {}, (0, 0)
        for row in all_named(doc, "row"):
            at = (0, int(row.getAttribute("r") or at[1] + 1))
            for c in kids(row, "c"):
                m = re.fullmatch(formulas.CELL, c.getAttribute("r")); at = (column(m[1]), int(m[2])) if m else (at[0] + 1, at[1])
                kind, v, f = c.getAttribute("t"), next(iter(kids(c, "v")), None), next(iter(kids(c, "f")), None); raw, odd = (text_in(v) if v else "") or None, ""
                if kind == "s": value = self.texts[int(raw)] if raw else None
                elif kind == "inlineStr": value = "".join(text_in(t) for t in all_named(c, "t"))
                elif raw is None: value = "" if kind == "str" else None
                elif kind == "b": value = raw.strip() == "1"
                elif kind == "e": value = Bad(raw)
                elif kind in ("str", "d"): value = raw
                else: value = float(raw); value = int(value) if value == int(value) and abs(value) < 1e15 else value
                formula = None
                if f:
                    formula, how = text_in(f), f.getAttribute("t")
                    if how == "shared":
                        i = f.getAttribute("si")
                        if formula: shared[i] = (formula, at)
                        elif i in shared:
                            try: formula = formulas.moved(shared[i][0], at[0] - shared[i][1][0], at[1] - shared[i][1][1])
                            except Unknown: odd = "shared"
                    elif how in ("array", "dataTable"): odd = f.getAttribute("ref") or how
                cells[at] = Cell(c, value, formula, value, odd)
        self.cells[name], self.far[name] = cells, (max([1, *(c for c, _ in cells)]), max([1, *(r for _, r in cells)]))
    # Working it out.
    def value(self, sheet, c, r):
        cell = self.cells[sheet].get((c, r))
        if cell is None: return None
        if cell.formula is None: return cell.value
        v = self.work((sheet, c, r))
        if isinstance(v, Unknown): raise v
        return v
    def work(self, key):
        """The value of a formula, or what about it isn't known."""
        if key in self.worked: return self.worked[key]
        if key in self.busy: return Unknown("it goes round in a circle")
        self.busy.add(key); sheet, c, r = key; cell = self.cells[sheet][(c, r)]
        try:
            if cell.odd: raise Unknown("a formula over many cells")
            if self.old_days and re.search(r"(?i)\b(DATE|YEAR|MONTH|DAY|WEEKDAY|EDATE|EOMONTH)\(", cell.formula): raise Unknown("days that count from 1904")
            v = formulas.one(formulas.Formula(cell.formula, sheet, self).run()); v = 0 if v is None else v
        except Bad as e: v = e
        except Unknown as e: v = e
        except RecursionError: v = Unknown("so many formulas that rest on each other")
        finally: self.busy.discard(key)
        self.worked[key] = v; return v
    def formulas(self): return [(s, *at) for s, cells in self.cells.items() for at, c in cells.items() if c.formula is not None or c.odd]
    def rests_on(self, changed):
        """The formulas that need any of these cells, near or far. Where that can't be seen, they count as well."""
        uses = {}
        for key in self.formulas():
            cell = self.cells[key[0]][key[1:]]
            try:
                f = formulas.Formula(cell.formula, key[0], self); uses[key] = f.uses
                if re.search(r"(?i)\b(OFFSET|INDIRECT|TODAY|NOW|RAND\w*|CELL|INFO)\(", cell.formula): uses[key] = None
            except (Unknown, TypeError): uses[key] = None
        hit, more = set(changed), True
        while more:
            more = [k for k, u in uses.items() if k not in hit and (u is None or any(s == h[0] and a[0] <= h[1] <= b[0] and a[1] <= h[2] <= b[1] for s, a, b in u for h in hit))]; hit |= set(more)
        return hit
    # Changing it.
    def put(self, sheet, at, value):
        """`value` is a number, a text, a truth, a day, a formula that begins with =, or None."""
        cells, doc = self.cells[sheet], self.docs[sheet]; cell = cells.get(at); ns = doc.documentElement.namespaceURI; pre = doc.documentElement.prefix
        for x in cells.values():
            if x.odd and re.fullmatch(r"[A-Z0-9:$]+", x.odd) and within(at, x.odd): raise No(f"{letters(at[0])}{at[1]} belongs to a formula over {x.odd}, which only a spreadsheet program can change")
        for m in all_named(doc, "mergeCell"):
            if within(at, m.getAttribute("ref")) and m.getAttribute("ref").split(":")[0] != f"{letters(at[0])}{at[1]}": raise No(f"{letters(at[0])}{at[1]} is hidden, because {m.getAttribute('ref')} are one cell. Set the first of them")
        if cell and cell.node.getElementsByTagNameNS(ns, "f") and any(f.getAttribute("t") == "shared" for f in kids(cell.node, "f")): self.unshare(sheet)
        new = lambda tag: doc.createElementNS(ns, (pre + ":" if pre else "") + tag)
        if cell is None:
            data = next(iter(all_named(doc, "sheetData"))); row = next((r for r in kids(data, "row") if int(r.getAttribute("r") or 0) == at[1]), None)
            if row is None:
                row = new("row"); row.setAttribute("r", str(at[1])); data.insertBefore(row, next((r for r in kids(data, "row") if int(r.getAttribute("r") or 0) > at[1]), None))
            node = new("c"); node.setAttribute("r", f"{letters(at[0])}{at[1]}"); after = next((n for (c, r), n in sorted(((k, v.node) for k, v in cells.items() if k[1] == at[1] and k[0] > at[0]), key=lambda x: x[0])), None)
            if above := next((v.node.getAttribute("s") for (c, r), v in cells.items() if c == at[0] and r == at[1] - 1), ""): node.setAttribute("s", above)
            row.insertBefore(node, after); row.hasAttribute("spans") and row.removeAttribute("spans"); cell = cells[at] = Cell(node, None, None, None, "")
            self.far[sheet] = (max(self.far[sheet][0], at[0]), max(self.far[sheet][1], at[1]))
            for d in all_named(doc, "dimension"): d.setAttribute("ref", f"A1:{letters(self.far[sheet][0])}{self.far[sheet][1]}")
        node = cell.node
        while node.firstChild: node.removeChild(node.firstChild)
        node.hasAttribute("t") and node.removeAttribute("t"); cell.formula, cell.value, cell.old, cell.odd = None, None, None, ""
        def child(tag, words): x = new(tag); x.appendChild(doc.createTextNode(words)); node.appendChild(x); return x
        if isinstance(value, dt.datetime):
            if self.old_days: raise No("this file counts its days from 1904, and days can't be set in it here")
            node.setAttribute("s", self.day_style(node.getAttribute("s"), bool(value.time() != dt.time()))); value = formulas.serial(value); value = int(value) if value == int(value) else value
        if value is None: pass
        elif isinstance(value, str) and value.startswith("=") and len(value) > 1: 
            try:
                cell.formula = formulas.filed(value[1:])
                # A file with a formula that is no formula doesn't open any more. What stands in {} or [] is taken as it is.
                if not re.search(r"[{\[#@]", value): formulas.Formula(value[1:], sheet, self)
            except formulas.Unread as e: raise No(f"`{value}` isn't a formula that I can read, near `{e}`. Between its parts stands a comma, also where your own program shows a semicolon")
            except Unknown: pass
            child("f", cell.formula)
        elif isinstance(value, bool): cell.value = value; node.setAttribute("t", "b"); child("v", str(int(value)))
        elif isinstance(value, str):
            cell.value = value; node.setAttribute("t", "inlineStr"); i = new("is"); t = new("t"); t.setAttribute("xml:space", "preserve"); t.appendChild(doc.createTextNode(value)); i.appendChild(t); node.appendChild(i)
        else: cell.value = value; child("v", repr(value))
        self.p.touched(next(t for n, t, _ in self.sheets if n == sheet))
    def unshare(self, sheet):
        """Formulas that were written once for many cells get one each, so that one of them can change."""
        for cell in self.cells[sheet].values():
            for f in kids(cell.node, "f"):
                if f.getAttribute("t") != "shared": continue
                if cell.formula is None or cell.odd: raise No("a formula there is shared by many cells, in a way that isn't known here")
                for a in ("t", "si", "ref"): f.hasAttribute(a) and f.removeAttribute(a)
                while f.firstChild: f.removeChild(f.firstChild)
                f.appendChild(f.ownerDocument.createTextNode(cell.formula))
    def day_style(self, style, clock):
        if style and int(style) in self.dates: return style
        if (style, clock) in self.fresh: return self.fresh[style, clock]
        if not self.styles: raise No("this file has no styles, so a day can't be shown as one")
        xfs = next(iter(all_named(self.p.xml(self.styles), "cellXfs"))); all_ = kids(xfs, "xf"); x = all_[int(style or 0)].cloneNode(True)
        x.setAttribute("numFmtId", "22" if clock else "14"); x.setAttribute("applyNumberFormat", "1"); xfs.appendChild(x); xfs.setAttribute("count", str(len(all_) + 1)); self.p.touched(self.styles)
        self.dates.add(len(all_)); self.fresh[style, clock] = str(len(all_)); return str(len(all_))
    def save(self, path, changed, before):
        """Writes it, with every formula worked out anew or without a value. Gives what was worked out, and what not and why."""
        self.worked, touched, done, not_ = {}, self.rests_on(changed), [], []
        for key in self.formulas():
            cell = self.cells[key[0]][key[1:]]; fresh = cell.old is None
            if key not in touched and not fresh: continue
            v = self.work(key)
            # Whoever comes to another number with the old cells than was there doesn't work as that program did.
            if key in before and key not in changed: v = Unknown("it came out otherwise here than in the program that made the file")
            if isinstance(v, Unknown): not_.append((key, str(v)))
            else: done.append((key, cell.old, v))
            self.show(cell, None if isinstance(v, Unknown) else v); self.p.touched(next(t for n, t, _ in self.sheets if n == key[0]))
        w = self.p.xml(self.main)
        if self.formulas():
            pr = next(iter(all_named(w, "calcPr")), None)
            if pr is None:
                pr = w.createElementNS(w.documentElement.namespaceURI, (w.documentElement.prefix + ":" if w.documentElement.prefix else "") + "calcPr"); pr.setAttribute("calcId", "0")
                after = next((n for n in w.documentElement.childNodes if n.localName in ("oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes", "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst")), None); w.documentElement.insertBefore(pr, after)
            pr.setAttribute("fullCalcOnLoad", "1"); self.p.touched(self.main)
        # It lists the formulas in their order, and a program makes it anew.
        for t, kind in self.p.links(self.main):
            if kind.endswith("/calcChain"): self.p.drop(t, self.main)
        self.p.save(path); return done, not_
    def show(self, cell, v):
        node, doc = cell.node, cell.node.ownerDocument
        for x in kids(node, "v"): node.removeChild(x)
        node.hasAttribute("t") and node.removeAttribute("t"); cell.value = v
        if v is None: return
        kind = "b" if isinstance(v, bool) else "str" if isinstance(v, str) else "e" if isinstance(v, Bad) else ""
        if kind: node.setAttribute("t", kind)
        x = doc.createElementNS(node.namespaceURI, (node.prefix + ":" if node.prefix else "") + "v"); x.appendChild(doc.createTextNode(str(int(v)) if isinstance(v, bool) else str(v) if isinstance(v, (str, Bad)) else repr(v))); node.appendChild(x)
    def doubts(self):
        """Formulas that come out otherwise here than what the file says, with nothing changed yet."""
        self.worked = {}; out = set()
        for key in self.formulas():
            cell = self.cells[key[0]][key[1:]]
            if cell.old is None: continue
            v = self.work(key)
            if not isinstance(v, Unknown) and not alike(v, cell.old): out.add(key)
        return out

def within(at, ref):
    a, _, b = ref.replace("$", "").partition(":"); a, b = re.fullmatch(formulas.CELL, a), re.fullmatch(formulas.CELL, b or a)
    return bool(a and b) and column(a[1]) <= at[0] <= column(b[1]) and int(a[2]) <= at[1] <= int(b[2])

def alike(a, b):
    if isinstance(a, Bad) or isinstance(b, Bad): return str(a) == str(b)
    if isinstance(a, (int, float)) and isinstance(b, (int, float)): return bool(a) == bool(b) if isinstance(a, bool) or isinstance(b, bool) else abs(a - b) <= 1e-9 * max(1, abs(a), abs(b))
    return a == b
