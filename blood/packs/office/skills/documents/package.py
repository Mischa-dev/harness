"""The box that .xlsx and .docx come in: a zip with XML in it (ECMA-376, part 2). What nobody touches stays as it was, byte by byte."""
import os, posixpath, re, tempfile, zipfile
from xml.dom import minidom
from xml.parsers.expat import ExpatError
MOST = 150_000_000

class No(Exception): "It can't be done, and why."

def kids(node, name): return [n for n in node.childNodes if n.nodeType == 1 and n.localName == name]
def all_named(doc, name): return doc.getElementsByTagNameNS("*", name)
def text_in(node): return "".join(n.data for n in node.childNodes if n.nodeType in (3, 4))

class Package:
    def __init__(self, path=None, parts=None):
        self.parts, self.docs, self.new, self.infos = {}, {}, set(), []
        if path is None: self.parts = {k: v.encode() for k, v in parts.items()}; self.infos = [zipfile.ZipInfo(k) for k in parts]; return
        try:
            with zipfile.ZipFile(path) as z:
                if sum(i.file_size for i in z.infolist()) > MOST: raise No("it is too large when it is unpacked")
                for i in z.infolist(): self.infos.append(i); self.parts[i.filename] = z.read(i)
        except FileNotFoundError: raise No(f"there is no {path}")
        except (zipfile.BadZipFile, NotImplementedError, RuntimeError): raise No("it is damaged, or it has a password, or it isn't of the kind its name says" + (". It is of the old kind, so save it as the new one first" if open(path, "rb").read(4) == b"\xd0\xcf\x11\xe0" else ""))
    def xml(self, name):
        if name not in self.docs:
            raw = self.parts.get(name)
            if raw is None: raise No(f"it is damaged: {name} is missing")
            if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw: raise No("it has something in it that such a file never has")
            try: self.docs[name] = minidom.parseString(raw)
            except ExpatError: raise No(f"it is damaged: {name} can't be read")
        return self.docs[name]
    def rels(self, name): folder, file = posixpath.split(name); return posixpath.join(folder, "_rels", file + ".rels")
    def links(self, name, ids=False):
        """What a part leads to, as `(where, kind)`."""
        out = []
        if self.rels(name) not in self.parts: return out
        for r in all_named(self.xml(self.rels(name)), "Relationship"):
            if r.getAttribute("TargetMode") == "External": continue
            t = r.getAttribute("Target"); t = t[1:] if t.startswith("/") else posixpath.normpath(posixpath.join(posixpath.dirname(name), t)); out.append((t, r.getAttribute("Type"), r.getAttribute("Id")) if ids else (t, r.getAttribute("Type")))
        return out
    def touched(self, name): self.new.add(name)
    def drop(self, name, by):
        self.parts.pop(name, None); rels = self.xml(self.rels(by)); types = self.xml("[Content_Types].xml")
        for r in list(all_named(rels, "Relationship")):
            if posixpath.normpath(posixpath.join(posixpath.dirname(by), r.getAttribute("Target"))) == name or r.getAttribute("Target") == "/" + name: r.parentNode.removeChild(r)
        for o in list(all_named(types, "Override")):
            if o.getAttribute("PartName") == "/" + name: o.parentNode.removeChild(o)
        self.touched(self.rels(by)); self.touched("[Content_Types].xml")
    def save(self, path):
        for name in self.new:
            self.parts[name] = b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + self.docs[name].documentElement.toxml("utf-8").replace(b"\r", b"&#13;")
        fresh, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), prefix=".office-")
        try:
            with os.fdopen(fresh, "wb") as f, zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED) as z:
                for i in self.infos:
                    if i.filename in self.parts: n = zipfile.ZipInfo(i.filename, i.date_time); n.compress_type, n.external_attr = zipfile.ZIP_DEFLATED, i.external_attr; z.writestr(n, self.parts[i.filename])
            os.chmod(tmp, os.stat(path).st_mode & 0o777 if os.path.exists(path) else 0o644); os.replace(tmp, path)
        except BaseException: os.path.exists(tmp) and os.remove(tmp); raise
