#!/usr/bin/env python3
"""The program for documents: test_documents.py [WORDS]. With OFFICE_REAL (see real.py) the files are made and read by openpyxl and
python-docx too, and where `soffice` is there, LibreOffice opens them and works out the same formulas."""
import csv, io, json, os, random, re, shutil, subprocess, sys, tempfile, traceback, zipfile
HERE = os.path.dirname(os.path.abspath(__file__)); TOOL = os.path.join(HERE, "../skills/documents/office"); PY = os.environ.get("OFFICE_REAL", "") + "/py"; OFFICE = shutil.which("soffice")

class Skip(Exception): pass

def use(*args, text=None, fails=False):
    r = subprocess.run([sys.executable, "-I", TOOL, *args], input=text or "", capture_output=True, text=True, cwd=here); assert bool(r.returncode) == fails and "Traceback" not in r.stderr, r.stdout + r.stderr; return r.stdout + r.stderr

def with_library(code, *args):
    if not os.path.isdir(PY): raise Skip("OFFICE_REAL")
    r = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv.pop(1))\n" + code, PY, *args], capture_output=True, text=True, cwd=here); assert r.returncode == 0, r.stderr; return r.stdout

def libre(name, to):
    """What LibreOffice makes of a file, in a home of its own."""
    if not OFFICE: raise Skip("soffice")
    r = subprocess.run([OFFICE, f"-env:UserInstallation=file://{here}/.libre", "--headless", "--convert-to", to, "--outdir", here + "/out", name], capture_output=True, text=True, cwd=here, timeout=180); out = f"{here}/out/{name.rsplit('.', 1)[0]}.{to.split(':')[0]}"; assert os.path.exists(out), r.stdout + r.stderr; return out

def parts(name):
    with zipfile.ZipFile(f"{here}/{name}") as z: assert z.testzip() is None; return {n: z.read(n) for n in z.namelist()}

MAKE = """
import openpyxl, datetime as dt
from openpyxl.styles import Font, PatternFill
from openpyxl.chart import BarChart, Reference
from openpyxl.formatting.rule import CellIsRule
from openpyxl.workbook.defined_name import DefinedName
b = openpyxl.Workbook(); s = b.active; s.title = "My costs"; t = b.create_sheet("Total")
for r in [["What", "Each", "How many", "All"], ["Pen", 1.1, 3, "=B2*C2"], ["Ink", 12.5, 2, "=B3*C3"]]: s.append(r)
s["A5"] = dt.date(2026, 5, 31); s["B2"].font = Font(bold=True); s["B2"].fill = PatternFill("solid", fgColor="FFFF00"); s.merge_cells("F1:G2"); s["F1"] = "one"
s.conditional_formatting.add("B2:B3", CellIsRule(operator="greaterThan", formula=["10"], font=Font(color="FF0000")))
c = BarChart(); c.add_data(Reference(s, min_col=2, min_row=1, max_row=3), titles_from_data=True); s.add_chart(c, "H1")
b.defined_names["tax"] = DefinedName("tax", attr_text="Total!$B$1"); t["B1"] = 0.21; t["A2"] = "=SUM('My costs'!D2:D3)*(1+tax)"; t["A3"] = "=A2/2"; t["A4"] = "=TODAY()+1"
b.save("a.xlsx")
"""

def test_changes_a_cell_and_leaves_the_rest_as_it_was():
    with_library(MAKE); use("set", "a.xlsx", "'My costs'!B2=2"); before = parts("a.xlsx"); out = use("set", "a.xlsx", "'My costs'!C2=10", "'My costs'!A5=2026-06-01", "--to", "b.xlsx")
    assert "'My costs'!D2: 20, was 6" in out and "Total!A2: 54.45, was 37.51" in out and "Total!A3: 27.225, was 18.755" in out, out; assert parts("a.xlsx") == before
    after = parts("b.xlsx"); assert {n for n in after if after[n] != before.get(n)} == {"xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"}, [n for n in after if after[n] != before.get(n)]
    got = with_library("""
import openpyxl, json
v = openpyxl.load_workbook("b.xlsx", data_only=True); f = openpyxl.load_workbook("b.xlsx"); s = f["My costs"]
print(json.dumps([v["My costs"]["D2"].value, round(v["Total"]["A2"].value, 9), f["Total"]["A2"].value, str(v["My costs"]["A5"].value), s["B2"].font.bold, s["B2"].fill.fgColor.rgb, [str(m) for m in s.merged_cells.ranges], len(s._charts), len(s.conditional_formatting), v["Total"]["A4"].value]))""")
    assert json.loads(got) == [20, 54.45, "=SUM('My costs'!D2:D3)*(1+tax)", "2026-06-01 00:00:00", True, "00FFFF00", ["F1:G2"], 1, 1, None], got
    assert "hidden, because F1:G2" in use("set", "a.xlsx", "'My costs'!G1=x", fails=True) and "no sheet Nope" in use("set", "a.xlsx", "Nope!G1=x", fails=True); assert parts("a.xlsx") == before

def test_what_it_cant_work_out_has_no_value_and_says_so():
    use("make", "a.xlsx", text='1,=A1+1,"=SEQUENCE(A1)",=C1*2,=B1*2,=RAND(),"=IFERROR(SEQUENCE(1),5)"\n'); out = use("set", "a.xlsx", "A1=5"); assert "B1: 6, was 2" in out and "NOT WORKED OUT" in out and all(f"  {c}1: " in out.split("NOT WORKED")[1] for c in "CDFG"), out
    sheet = parts("a.xlsx")["xl/worksheets/sheet1.xml"].decode(); assert re.search(r'<c r="C1"><f>_xlfn\.SEQUENCE\(A1\)</f></c>', sheet), sheet; assert b'fullCalcOnLoad="1"' in parts("a.xlsx")["xl/workbook.xml"]; assert "C1 NOT WORKED OUT" in use("read", "a.xlsx")

def test_a_value_that_doesnt_come_out_the_same_isnt_trusted():
    use("make", "a.xlsx", text="2,3,=A1*B1,=C1+1\n"); p = parts("a.xlsx"); p["xl/worksheets/sheet1.xml"] = p["xl/worksheets/sheet1.xml"].replace(b"<v>6</v>", b"<v>6.5</v>")
    with zipfile.ZipFile(here + "/a.xlsx", "w") as z: [z.writestr(n, d) for n, d in p.items()]
    assert "C1: the file says 6.5, and I get 6" in use("check", "a.xlsx"); out = use("set", "a.xlsx", "A1=4"); assert "C1: it came out otherwise here" in out, out; assert "C1 NOT WORKED OUT" in use("read", "a.xlsx")

def test_a_formula_that_is_none_isnt_put_there():
    use("make", "a.xlsx", text="1,2\n"); before = parts("a.xlsx")
    for bad in ("=SUM(A1;B1)", "=SUM(A1,B1", "=1+", "=A1 B1"): assert "isn't a formula" in use("set", "a.xlsx", "C1=" + bad, fails=True), bad
    assert parts("a.xlsx") == before; use("set", "a.xlsx", 'C1=TEXTJOIN("-",TRUE,A1:B1)', 'D1:=1', 'E1==CONCAT(A1,"x")'); s = parts("a.xlsx")["xl/worksheets/sheet1.xml"]; assert b"<f>_xlfn.CONCAT(" in s and b"<t xml:space" in s and "E1 1x (=CONCAT(A1" in use("read", "a.xlsx"), s

def test_formulas_that_were_written_once_for_many_cells():
    use("make", "a.xlsx", text="1,=A1*$A$1\n2,x\n3,x\n"); p = parts("a.xlsx"); s = p["xl/worksheets/sheet1.xml"].decode()
    s = s.replace("<f>A1*$A$1</f>", '<f t="shared" ref="B1:B3" si="0">A1*$A$1</f>'); s = re.sub(r'<c r="B([23])".*?</c>', r'<c r="B\1"><f t="shared" si="0"/><v>\1</v></c>', s); p["xl/worksheets/sheet1.xml"] = s.encode()
    with zipfile.ZipFile(here + "/a.xlsx", "w") as z: [z.writestr(n, d) for n, d in p.items()]
    assert "B3 3 (=A3*$A$1)" in use("read", "a.xlsx"); out = use("set", "a.xlsx", "B1=7", "A1=2"); assert "B3: 6, was 3" in out, out; s = parts("a.xlsx")["xl/worksheets/sheet1.xml"].decode(); assert "shared" not in s and "<f>A3*$A$1</f>" in s, s

def test_the_same_numbers_as_libreoffice():
    """Many formulas made by chance, worked out by both."""
    R = random.Random(11); cell = lambda: R.choice("ABC") + str(R.randint(1, 8)); area = lambda: R.choice(["A1:A8", "B1:B8", "A1:C8", "B2:C5", "C3:C3"]); num = lambda: R.choice([cell(), cell(), str(R.randint(-5, 40)), f"{R.uniform(0, 9):.2f}"])
    def expr(d=0):
        k = R.randint(0, 11 if d < 3 else 1); e = lambda: expr(d + 1)
        return [num, num, lambda: f"({e()}{R.choice('+-*/')}{e()})", lambda: f"{R.choice(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'MEDIAN', 'PRODUCT'])}({area()},{e()})", lambda: f"ROUND({e()},{R.randint(-1, 3)})", lambda: f"IF({e()}{R.choice(['<', '>', '=', '<>', '<=', '>='])}{e()},{e()},{e()})", lambda: f"IFERROR({e()},{e()})", lambda: f'{R.choice(["SUMIF", "COUNTIF"])}(A1:A8,"{R.choice([">3", "<=10", "<>4", "7", "=2"])}")',
                lambda: f"-{e()}", lambda: f"{R.choice(['INT', 'ABS', 'ROUNDUP', 'ROUNDDOWN'])}({e()}" + ")", lambda: f"MOD({e()},{R.randint(1, 9)})", lambda: f"VLOOKUP({R.randint(1, 8)},A1:C8,{R.randint(1, 3)},FALSE)"][k]()
    fix = lambda f: re.sub(r"(ROUNDUP|ROUNDDOWN)\((.*)\)$", r"\1(\2,1)", f)
    rows = [[str(R.randint(1, 9)), f"{R.uniform(-20, 90):.2f}", R.choice([str(R.randint(0, 99)), "", "word"])] for _ in range(8)]; fs = ["=" + e for e in (expr() for _ in range(900)) if not re.search("ROUND(UP|DOWN)", e)][:600]
    fs += ['=TEXTJOIN("-",TRUE,A1:A3)&LEFT("abc",2)&MID("abcdef",2,3)&RIGHT("xyz")', "=DATE(2026,14,31)", "=EDATE(DATE(2026,1,31),1)", "=EOMONTH(DATE(2026,1,31),1)", "=WEEKDAY(DATE(2026,12,26),2)", "=YEAR(46000)*100+MONTH(46000)", "=-2^2", "=2^3^2", "=50%*4", '="a"="A"', "=INDEX(A1:C8,3,2)", "=MATCH(A4,A1:A8,0)", "=SUMPRODUCT(A1:A8,B1:B8)", '=SUMIFS(B1:B8,A1:A8,">2",B1:B8,"<50")', '=COUNTIF(C1:C8,"w*")', "=PMT(0.05/12,360,200000)", "=1/0", "=ROUND(2.675,2)", "=ROUND(-1.5,0)", "=INT(-1.5)", "=0.1+0.2-0.3", "=ROUNDUP(1.21,1)", "=ROUNDDOWN(-1.29,1)", '=TRIM("  a   b ")&LEN("é€")', "=XLOOKUP(99,A1:A8,B1:B8,-1)", "=AND(A1>0,B1>-99)", "=NOT(TRUE)", '=IF("",1,2)', "=SUM(A:A)", "=SQRT(-1)", '=CONCATENATE(A1,"x",1.5)']
    text = io.StringIO(); w = csv.writer(text); [w.writerow(r + [""] + fs[i::8]) for i, r in enumerate(rows)]; use("make", "a.xlsx", text=text.getvalue()); assert OFFICE or not print(end="")
    ours = with_library('import openpyxl, json; s = openpyxl.load_workbook("a.xlsx", data_only=True).active; print(json.dumps([[c.value for c in r] for r in s.iter_rows()]))'); out = libre("a.xlsx", "xlsx:Calc MS Excel 2007 XML")
    theirs = with_library('import openpyxl, json, sys; s = openpyxl.load_workbook(sys.argv[1], data_only=True).active; f = openpyxl.load_workbook("a.xlsx").active; print(json.dumps([[[c.value, f[c.coordinate].value] for c in r] for r in s.iter_rows()]))', out)
    n = left = 0; other = []
    for a, b in zip(json.loads(ours), json.loads(theirs)):
        for x, (y, f) in zip(a, b):
            if not str(f).startswith("="): continue
            if x is None: left += 1; continue
            n += 1; same = abs(x - y) <= 1e-9 * max(1, abs(x)) if isinstance(x, (int, float)) and isinstance(y, (int, float)) else str(x) == str(y) or (x, y) == ("#NUM!", "#VALUE!")   # LibreOffice writes its own kinds of errors as this one
            if not same: other.append((f, x, y))
    print(f"      {n} formulas worked out by both, {len(other)} otherwise, {left} left open by us"); assert not other and n > 400, other[:12]

def test_libreoffice_fills_in_what_was_left_open():
    use("make", "a.xlsx", text='3,1\n1,2\n2,3\n"=SUM(FREQUENCY(A1:A3,2))",=A4+1\n'); assert "A4 NOT WORKED OUT" in use("read", "a.xlsx"); assert open(libre("a.xlsx", "csv")).read().splitlines()[3] == "3,4"

def test_a_csv_keeps_its_ways():
    raw = 'Naam;Prijs;"Hoe veel"\r\n"Pen; rood";1,10;"3"\r\n"twee\r\nregels";2,20;4\r\n'.encode("cp1252") + "é;1;2".encode("cp1252"); open(here + "/a.csv", "wb").write(raw); assert "A2 " not in use("read", "a.csv") and "4: é | 1 | 2" in use("read", "a.csv"); use("set", "a.csv", "B4=5", "A5:=007")
    assert open(here + "/a.csv", "rb").read() == raw[:-3] + b"5;2\r\n007\r\n", open(here + "/a.csv", "rb").read(); assert "nothing here has worked it out" in use("set", "a.csv", "A1==1+1")

def test_changes_words_and_not_how_they_look():
    with_library("""
import docx; from docx.shared import Pt
d = docx.Document(); d.add_heading("Offer", 1); p = d.add_paragraph("The price is "); r = p.add_run("1,2"); r.bold = True; r = p.add_run("00 euro"); r.italic = True; p.add_run(" a month."); t = d.add_table(2, 2); t.cell(0, 0).text = "Price"; t.cell(1, 1).text = "1,200 euro"; d.sections[0].header.paragraphs[0].text = "Secret header"; d.save("a.docx")""")
    before = parts("a.docx"); got = use("read", "a.docx"); assert "a header: Secret header" in got and "2: The price is 1,200 euro a month." in got and "table row 2, column 2" in got, got
    assert "2 times" in use("replace", "a.docx", "1,200 euro", "900", fails=True); assert "2 places" in use("replace", "a.docx", "1,200 euro", "900 euros", "--all"); after = parts("a.docx"); assert [n for n in after if after[n] != before[n]] == ["word/document.xml"]
    use("add", "a.docx", "--after", "2", text="## Next\n- first\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"); got = json.loads(with_library("""
import docx, json
d = docx.Document("a.docx"); print(json.dumps([[p.text, p.style.name] for p in d.paragraphs] + [[(r.text, r.bold, r.italic) for r in d.paragraphs[1].runs]] + [[c.text for r in t.rows for c in r.cells] for t in d.tables]))"""))
    assert got[:4] == [["Offer", "Heading 1"], ["The price is 900 euros a month.", "Normal"], ["Next", "Heading 2"], ["first", "List Bullet"]] and ["900 euros", True, None] in got[-3] and got[-2] == ["a", "b", "1", "2"] and got[-1][3] == "900 euros", got
    pdf = libre("a.docx", "pdf"); text = subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True).stdout; assert "The price is 900 euros a month." in text and "Next" in text and "Secret header" in text, text

def test_makes_a_document_that_others_open():
    use("make", "a.docx", text="# Plan\nSome **bold** words & <tags>\n1. one\n2. two\n"); got = with_library('import docx; print([(p.text, p.style.name) for p in docx.Document("a.docx").paragraphs])'); assert "('Some bold words & <tags>', 'Normal')" in got and "('one', 'List Number')" in got, got
    text = subprocess.run(["pdftotext", "-layout", libre("a.docx", "pdf"), "-"], capture_output=True, text=True).stdout; assert re.search(r"2\.\s+two", text) and "bold words & <tags>" in text, text; assert "there is a a.docx already" in use("make", "a.docx", text="x", fails=True)

def test_changes_that_wait_for_a_yes_and_a_table_of_contents():
    use("make", "a.docx", text="x"); p = parts("a.docx"); p["word/document.xml"] = re.sub(rb"<w:p>.*?</w:p>", b'<w:p><w:r><w:t>keep </w:t></w:r><w:del w:id="1" w:author="a"><w:r><w:delText>gone</w:delText></w:r></w:del><w:ins w:id="2" w:author="a"><w:r><w:t>new</w:t></w:r></w:ins></w:p><w:p><w:r><w:instrText> TOC \\\\o </w:instrText></w:r></w:p>', p["word/document.xml"], count=1)
    with zipfile.ZipFile(here + "/a.docx", "w") as z: [z.writestr(n, d) for n, d in p.items()]
    got = use("read", "a.docx"); assert "1: keep new" in got and "yet to accept" in got, got; out = use("replace", "a.docx", "keep new", "kept"); assert "NOT BROUGHT UP TO DATE: TOC" in out and b"<w:delText>gone" in parts("a.docx")["word/document.xml"], out

def test_what_is_broken_or_a_trap():
    open(here + "/a.xlsx", "wb").write(b"\xd0\xcf\x11\xe0junk"); assert "the old kind" in use("read", "a.xlsx", fails=True); assert "there is no b.docx" in use("read", "b.docx", fails=True)
    use("make", "c.docx", text="x"); p = parts("c.docx"); p["word/document.xml"] = b'<!DOCTYPE a [<!ENTITY b "bbbbbbbb">]>' + p["word/document.xml"].split(b"?>", 1)[1]
    with zipfile.ZipFile(here + "/d.docx", "w") as z: [z.writestr(n, d) for n, d in p.items()]
    assert "never has" in use("read", "d.docx", fails=True)
    with zipfile.ZipFile(here + "/e.xlsx", "w", zipfile.ZIP_DEFLATED) as z: z.writestr("x", b"\0" * 160_000_000)
    assert "too large" in use("read", "e.xlsx", fails=True)

if __name__ == "__main__":
    bad = ran = 0
    for name, test in list(globals().items()):
        if not name.startswith("test_") or not all(w in name for w in " ".join(sys.argv[1:]).split()): continue
        ran += 1
        here = tempfile.mkdtemp(prefix="office-")
        try: test(); print("ok   ", name[5:].replace("_", " "))
        except Skip as e: print("left out, for want of", e, "    ", name[5:].replace("_", " "))
        except Exception: bad += 1; print("FAILS", name); traceback.print_exc()
        finally: shutil.rmtree(here)
    if not ran: print("No test has these words in its name.")
    sys.exit(bool(bad) or not ran)
