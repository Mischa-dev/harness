"""Documents as .docx (ECMA-376): their text, and changes to it that leave how it looks alone."""
import re
from package import Package, No, kids, all_named, text_in

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
STYLES = {1: "Heading1", 2: "Heading2", 3: "Heading3", "-": "ListBullet", "1.": "ListNumber", None: None}

class Letter:
    """What is written in it, in order: paragraphs, and those in tables."""
    def __init__(self, path=None):
        self.p = Package(path) if path else Package(parts=NEW)
        self.main = next((t for t, kind in self.p.links("") if kind.endswith("/officeDocument")), "")
        if not self.main.endswith(".xml") or "word" not in self.main: raise No("this isn't a document of the kind .docx")
        self.doc = self.p.xml(self.main); self.body = next(iter(all_named(self.doc, "body")))
        styles = next((t for t, kind in self.p.links(self.main) if kind.endswith("/styles")), None); self.styles = {}
        if styles:
            for s in all_named(self.p.xml(styles), "style"):
                if s.getAttribute("w:type") == "paragraph": self.styles[s.getAttribute("w:styleId")] = next((n.getAttribute("w:val") for n in kids(s, "name")), "")
    def paragraphs(self): return [p for p in all_named(self.body, "p") if p.namespaceURI == W and not inside(p, "txbxContent", "Fallback")]
    def pieces(self, p):
        """The runs of text in a paragraph, as `(node, its words)`. What was struck out isn't among them."""
        out = []
        def go(n):
            for k in n.childNodes:
                if k.nodeType != 1 or k.localName in ("del", "moveFrom", "pPr", "rPr", "txbxContent", "Fallback", "instrText"): continue
                if k.localName == "t" and k.namespaceURI == W: out.append((k, text_in(k)))
                elif k.localName in ("tab", "br", "cr") and k.namespaceURI == W: out.append((None, "\t" if k.localName == "tab" else "\n"))
                elif k.localName == "noBreakHyphen": out.append((None, "-"))
                elif k.localName in ("footnoteReference", "endnoteReference"): out.append((None, "[note]"))
                elif k.localName in ("drawing", "pict", "object"): out.append((None, "[picture]"))
                else: go(k)
        go(p); return out
    def text(self, p): return "".join(t for _, t in self.pieces(p))
    def style(self, p):
        s = next((x.getAttribute("w:val") for pr in kids(p, "pPr") for x in kids(pr, "pStyle")), ""); name = self.styles.get(s, s)
        if any(kids(pr, "numPr") for pr in kids(p, "pPr")) and "list" not in name.lower(): name = (name + ", in a list").strip(", ")
        return name
    def read(self):
        out, all_ = [], self.paragraphs(); number = {id(p): i + 1 for i, p in enumerate(all_)}
        def go(node, before=""):
            for k in node.childNodes:
                if k.nodeType != 1: continue
                if k.localName == "p" and id(k) in number: s = self.style(k); out.append(f"{before}{number[id(k)]}{f' [{s}]' if s and s.lower() != 'normal' else ''}: {self.text(k)}")
                elif k.localName == "tbl":
                    for r, row in enumerate(kids(k, "tr")):
                        for c, cell in enumerate(kids(row, "tc")): go(cell, f"table row {r + 1}, column {c + 1}, ")
                elif k.localName in ("sdt", "sdtContent", "customXml", "ins"): go(k, before)
        go(self.body); more = []
        if any(all_named(self.doc, n) for n in ("ins", "del", "moveFrom")): more.append("changes that somebody has yet to accept (what was struck out isn't shown)")
        for kind, name in (("comments", "comments"), ("footnotes", "footnotes"), ("header", "a header"), ("footer", "a footer")):
            for t, k in self.p.links(self.main):
                if k.endswith("/" + kind) and (words := " ".join("".join(text_in(x) for x in all_named(p, "t")) for p in all_named(self.p.xml(t), "p")).strip()): more.append(f"{name}: {words[:500]}")
        return out, more
    def replace(self, old, new, everywhere=False):
        """The words change, and what they look like stays as where they begin."""
        if not old: raise No("say which words")
        if re.search(r"[\n\t]", old + new): raise No("the words can't go over a line or a tab")
        hits = [(p, m.start()) for p in self.paragraphs() for m in re.finditer(re.escape(old), self.text(p))]
        if not hits: raise No("these words aren't in it, letter by letter. They may go over the end of a paragraph")
        if len(hits) > 1 and not everywhere: raise No(f"these words are in it {len(hits)} times. Give more words around them, or say --all")
        for p, at in reversed(hits):
            here, end, first = 0, at + len(old), True
            for node, words in self.pieces(p):
                a, b = max(at - here, 0), min(end - here, len(words))
                if a < b:
                    if node is None: raise No("there is a picture, a tab or a new line in the midst of these words")
                    self.write(node, words[:a] + (new if first else "") + words[b:]); first = False
                here += len(words)
        self.p.touched(self.main); return len(hits)
    def write(self, node, words):
        while node.firstChild: node.removeChild(node.firstChild)
        node.appendChild(self.doc.createTextNode(words)); node.setAttribute("xml:space", "preserve")
    def make(self, tag, parent=None, **more):
        n = self.doc.createElementNS(W, "w:" + tag)
        for k, v in more.items(): n.setAttribute("w:" + k, v)
        if parent is not None: parent.appendChild(n)
        return n
    def paragraph(self, words, style=None):
        p = self.make("p")
        if style: self.make("pStyle", self.make("pPr", p), val=style)
        for i, piece in enumerate(re.split(r"\*\*(.+?)\*\*", words)):
            if not piece: continue
            r = self.make("r", p)
            if i % 2: self.make("b", self.make("rPr", r))
            self.write(self.make("t", r), piece)
        return p
    def known(self, style):
        """The style, if this document has it, by its name or its sign."""
        if style is None or style in self.styles: return style
        want = re.sub(r"(?<=[a-z])(?=[A-Z0-9])", " ", style).lower(); return next((i for i, n in self.styles.items() if n.lower() == want), None)
    def add(self, text, after=None):
        """`#` begins a heading, `-` and `1.` a list, `|` a table, and `**` makes bold."""
        all_ = self.paragraphs()
        if after is not None and not 1 <= after <= len(all_): raise No(f"it has {len(all_)} paragraphs")
        end = next(iter(kids(self.body, "sectPr")), None); at = all_[after - 1].nextSibling if after else end; into = all_[after - 1].parentNode if after else self.body; new, table = [], []
        def close():
            if not table: return
            t = self.make("tbl"); pr = self.make("tblPr", t); self.make("tblW", pr, w="0", type="auto"); b = self.make("tblBorders", pr); wide = max(map(len, table)); g = self.make("tblGrid", t)
            for side in ("top", "left", "bottom", "right", "insideH", "insideV"): self.make(side, b, val="single", sz="4", space="0", color="auto")
            for _ in range(wide): self.make("gridCol", g, w=str(9000 // wide))
            for i, row in enumerate(table):
                r = self.make("tr", t)
                for c in row + [""] * (wide - len(row)): x = self.make("tc", r); self.make("tcW", self.make("tcPr", x), w=str(9000 // wide), type="dxa"); x.appendChild(self.paragraph(f"**{c}**" if i == 0 and c and "**" not in c else c))
            new.extend([t, self.make("p")]); table.clear()
        for line in text.strip("\n").split("\n"):
            if line.startswith("|"):
                row = [c.strip() for c in line.strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-+:?", c) for c in row): table.append(row)
                continue
            close()
            if not line.strip(): continue
            m = re.match(r"(#{1,3}) +|([-*]) +|(\d+\.) +", line); kind = None if not m else len(m[1]) if m[1] else "-" if m[2] else "1."; style = self.known(STYLES[kind])
            # Without such a style the sign stays, so that nobody takes a heading for a plain line.
            new.append(self.paragraph(line[m.end():] if m and style else line, style))
        close()
        for n in new: into.insertBefore(n, at)
        self.p.touched(self.main); return sum(n.localName == "p" for n in new)
    def cut(self, n):
        all_ = self.paragraphs()
        if not 1 <= n <= len(all_): raise No(f"it has {len(all_)} paragraphs")
        p = all_[n - 1]
        if p.parentNode.localName == "tc" and len(kids(p.parentNode, "p")) == 1 or all_named(p, "sectPr"): raise No("that one holds up a table or a section, so it has to stay. Its words can go with replace")
        words = self.text(p); p.parentNode.removeChild(p); self.p.touched(self.main); return words
    def stale(self):
        """What a program for documents has to bring up to date, since only it knows the pages."""
        fields = {w for i in all_named(self.doc, "instrText") for w in re.findall(r"^\s*([A-Z]+)", text_in(i))} | {w for f in all_named(self.doc, "fldSimple") for w in re.findall(r"^\s*([A-Z]+)", f.getAttribute("w:instr"))}
        return sorted(fields & {"TOC", "REF", "PAGEREF", "SEQ", "INDEX", "NUMPAGES", "FORMULA"})
    def save(self, path): self.p.save(path)

def inside(n, *names):
    while (n := n.parentNode) is not None:
        if n.localName in names: return True
    return False

HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
_style = lambda i, name, more, based="Normal": f'<w:style w:type="paragraph" w:styleId="{i}"><w:name w:val="{name}"/>' + (f'<w:basedOn w:val="{based}"/>' if based else "") + f'<w:qFormat/>{more}</w:style>'
_level = lambda i, kind, sign: f'<w:abstractNum w:abstractNumId="{i}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="{kind}"/><w:lvlText w:val="{sign}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>'
NEW = {
    "[Content_Types].xml": HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
        + "".join(f'<Override PartName="/word/{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{k}+xml"/>' for n, k in (("document", "document.main"), ("styles", "styles"), ("numbering", "numbering"))) + "</Types>",
    "_rels/.rels": HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/_rels/document.xml.rels": HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "".join(f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{n}" Target="{n}.xml"/>' for i, n in ((1, "styles"), (2, "numbering"))) + "</Relationships>",
    "word/document.xml": HEAD + f'<w:document xmlns:w="{W}"><w:body><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>',
    "word/numbering.xml": HEAD + f'<w:numbering xmlns:w="{W}">' + _level(0, "bullet", "•") + _level(1, "decimal", "%1.") + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>',
    "word/styles.xml": HEAD + f'<w:styles xmlns:w="{W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
        + _style("Normal", "Normal", "", "").replace('w:type="paragraph"', 'w:type="paragraph" w:default="1"') + "".join(_style(f"Heading{n}", f"heading {n}", f'<w:pPr><w:keepNext/><w:spacing w:before="{240 - 40 * n}" w:after="80"/><w:outlineLvl w:val="{n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="{36 - 4 * n}"/></w:rPr>') for n in (1, 2, 3))
        + "".join(_style(i, name, f'<w:pPr><w:numPr><w:numId w:val="{n}"/></w:numPr><w:contextualSpacing/></w:pPr>') for i, name, n in (("ListBullet", "List Bullet", 1), ("ListNumber", "List Number", 2))) + "</w:styles>",
}
