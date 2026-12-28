"""Whether what `tools/small-clang` made of a file of LLVM code still does the same. See ../../docs/size.md.

It knows nothing of the patterns that the script looks for. It takes the file before and after, and for every block of every
function that isn't word for word the same it runs both with values that nobody knows, and asks Z3 whether any values lead to
another place, another result, another call or another memory. Everything it takes for granted is at `Assumed` below."""

import hashlib
import re
import z3

# Assumed. What Z3 says is only as good as this.
#  1. A call does the same if its function, what it is given and the whole memory are the same. Where an address of a place on the
#     stack that nothing else knows is given, what is in that place counts and not where it is.
#  2. What is read or written as `align 8` is aligned.
#  3. What keeps a list's length doesn't lie in the list, and a text of the program isn't written to. Only `small.push` needs it.
#  4. Copying what a shared list holds, in `__blood_buf_cow_t_*`, doesn't look at the place that says where the list is. `cow` sees
#     that the function has a shape that is known, in which only the new list is given to anything. That can be Blood's queue for deep copies,
#     which works on nothing but what was put into it, and is empty outside of a copy. We read that in Blood's source and didn't prove it. If it runs out of memory
#     half way, the list in its place is the new one already, and was the old one before. A program ends there. What a program that
#     has the library in it could still see of that isn't looked at.
#  5. A pointer that a function is given doesn't point into a place on its own stack, and two places on a stack don't overlap. A call that is given
#     such a place doesn't keep it for later.
#  6. No other thread writes to what a block reads, because the helpers read some of it again. Blood has no plain memory that two
#     threads share, but that is its promise, and nothing here looks at it.
WORD = z3.BitVecSort(64)
MEMORY = z3.ArraySort(WORD, WORD)
STR = "{ ptr, i64, i64 }"
NAME = re.compile(r"%[\w.$-]+")
# Those that are called on a way that only one of the two takes are run, and not taken as something unknown.
OPENED = re.compile(r"@(__blood_(?:retain|drop)_t_\w+)\(")
COW = re.compile(r"__blood_buf_cow_t_\w+$")
HARMLESS = re.compile(r"llvm\.(assume|lifetime|dbg|experimental\.noalias)")
PURE = {"getelementptr", "icmp", "add", "sub", "mul", "and", "or", "xor", "shl", "lshr", "ashr", "select", "trunc", "zext", "sext",
        "ptrtoint", "inttoptr", "extractvalue", "insertvalue", "bitcast"}


DEAD = "never reached"
SHOWN, USED = {}, set()
AGAIN = False  # Whether what was shown for one block is shown again for each that looks the same.


class Unknown(Exception):
    pass


class Function:
    def __init__(self, head):
        self.head, self.blocks, self.order = head, {}, []

    def ready(self):
        self.defs, self.types, self.before, self.told = {}, {}, {}, {}
        for a in typed(self.head[self.head.index("("):]):
            self.types[a[1]] = a[0]
        for label in self.order:
            for l in self.blocks[label]:
                if m := re.match(r"\s*(%[\w.$-]+) = ", l): self.defs[m[1]] = l[m.end():]
            for to in targets(self.blocks[label]): self.before.setdefault(to, []).append(label)
        return self

    def kept(self, name):
        """Whether a place on the stack may be told to somebody who keeps it. Being given to a call is being lent."""
        if name not in self.told:
            self.told[name] = False
            for b in self.order:
                for l in self.blocks[b]:
                    if name + "," not in l and name + " " not in l and name + ")" not in l: continue
                    text = re.sub(r"^\s*(%[\w.$-]+ = )?", "", l); op = text.split(" ", 1)[0]
                    if l.lstrip().startswith(name + " ") or op in ("load", "icmp", "call", "tail") or op == "store" and not text.startswith(f"store ptr {name},"): continue
                    if op in ("getelementptr", "select") and not self.kept(re.match(r"\s*(\S+)", l)[1]): continue
                    self.told[name] = True
        return self.told[name]

    def type_of(self, name):
        if name in self.types: return self.types[name]
        line = self.defs[name]; op, rest = line.split(" ", 1)
        if op in ("getelementptr", "alloca", "inttoptr"): t = "ptr"
        elif op == "icmp" or op == "fcmp": t = "i1"
        elif op in ("trunc", "zext", "sext", "ptrtoint", "bitcast", "fptosi", "sitofp", "uitofp", "fptoui"): t = re.search(r" to ([^,!]+)", rest)[1].strip()
        elif op == "select": t = a_type(rest.split(", ", 1)[1])[0]
        elif op == "extractvalue":
            t, r = a_type(rest)
            for i in re.search(r"((?:, \d+)+)", r)[1].split(", ")[1:]: t = fields(t)[int(i)] if t.startswith("{") else "opaque"
        elif "call " in line[:20]: t = a_type(calling(line)[0])[0]
        else: t = a_type(re.sub(r"^((?:nuw|nsw|exact|disjoint|nneg|volatile|atomic|fast|nnan|ninf|nsz|arcp|contract|afn|reassoc) )+", "", rest))[0]
        self.types[name] = t
        return t


def typed(text):
    """The `type %name` pairs in the brackets that `text` begins with."""
    depth, start, parts = 0, 1, []
    for i, c in enumerate(text):
        if c in "({[<": depth += 1
        elif c in ")}]>":
            depth -= 1
            if depth == 0: parts.append(text[start:i]); break
        elif c == "," and depth == 1: parts.append(text[start:i]); start = i + 1
    out = []
    for p in parts:
        p = p.strip()
        if p: t, rest = a_type(p); out.append((t, p.split()[-1]))
    return out


def a_type(text):
    text = text.lstrip()
    if text[0] in "{[<":
        depth = 0
        for i, c in enumerate(text):
            depth += (c in "{[<") - (c in "}]>")
            if depth == 0: return text[:i + 1], text[i + 1:].lstrip()
    m = re.match(r"[%\w.$-]+", text)
    return m[0], text[m.end():].lstrip()


def fields(t):
    out, depth, start = [], 0, 1
    for i, c in enumerate(t):
        if c in "{[<": depth += 1
        if c == "," and depth == 1 or c == "}" and depth == 1: out.append(t[start:i].strip()); start = i + 1
        if c in "}]>": depth -= 1
    return [f for f in out if f]


def targets(block):
    return re.findall(r"label (%[\w.$-]+)", block[-1]) if re.match(r"\s*(br|switch) ", block[-1]) else []


def parse(text):
    """What is outside of functions, line by line, and the functions."""
    outside, functions, now, label = [], {}, None, None
    for l in text.split("\n"):
        if now is None:
            if l.startswith("define "): now, label = Function(l), "%entry"; outside.append("define")
            elif l.strip(): outside.append(l)
        elif l == "}": functions[re.search(r'@("[^"]+"|[\w.$-]+)\(', now.head)[1]] = now; now = None
        elif m := re.match(r"([\w.$-]+):", l):
            if m[1] == "entry" and not now.order: continue
            label = "%" + m[1]
        elif l.strip():
            if label not in now.blocks: now.blocks[label] = []; now.order.append(label)
            block = now.blocks[label]
            # A switch goes over some lines, and is one here.
            if block and re.match(r"\s*switch [^\]]*$", block[-1]): block[-1] += " " + l.strip()
            else: block.append(l)
    return outside, functions


class Place:
    """An address of something on the stack that nobody else knows of."""
    def __init__(self, name, at=0): self.name, self.at = name, at


class State:
    def __init__(self, env, words, rest, own, path):
        self.env, self.words, self.rest, self.own, self.path = env, words, rest, own, path

    def copy(self): return State(dict(self.env), self.words, self.rest, {k: dict(v) for k, v in self.own.items()}, list(self.path))


def sort(t):
    if re.fullmatch(r"i\d+", t): return z3.BitVecSort(int(t[1:]))
    return WORD


def unknown(name, t):
    if t.startswith("{"): return tuple(unknown(f"{name}.{i}", f) for i, f in enumerate(fields(t)))
    return z3.Const(name, sort(t))


def flat(v):
    return [x for p in v for x in flat(p)] if isinstance(v, tuple) else [v]


def applied(name, t, args):
    if t == "void": return None
    if t.startswith("{"): return tuple(applied(f"{name}.{i}", f, args) for i, f in enumerate(fields(t)))
    return z3.Function(name + ":" + ",".join(str(a.sort()) for a in args) + ">" + t, *[a.sort() for a in args], sort(t))(*args)


class Run:
    """Runs one function from somewhere. `module` finds the functions that are opened."""

    def __init__(self, f, module, base, facts, own=(), opens=()):
        self.f, self.module, self.base, self.facts, self.own, self.deep = f, module, base, facts, set(own), 0
        self.opens = opens

    # Values
    def value(self, s, t, text):
        text = text.strip()
        if text.startswith("%"): return self.named(s, text)
        if m := re.match(r"(ptrtoint|inttoptr) \((ptr|i64) (.+?) to (i64|ptr)\)$", text): return self.value(s, m[2], m[3])
        if text in ("true", "false"): return z3.BitVecVal(int(text == "true"), 1)
        if re.fullmatch(r"-?\d+", text): return z3.BitVecVal(int(text), int(t[1:]))
        if text == "null": return z3.BitVecVal(0, 64)
        if text == "zeroinitializer" and t.startswith("{"): return tuple(self.value(s, f, "0" if f[0] == "i" else "null" if f == "ptr" else text) for f in fields(t))
        if text in ("poison", "undef"): return unknown("poison", t)
        return unknown(text, t)

    def named(self, s, name):
        if name in s.env: return s.env[name]
        if name in self.own: return Place(name)
        if name in self.base: return self.base[name]
        line = self.f.defs.get(name)
        if line is not None and line.split(" ", 1)[0] in PURE:
            v = self.pure(State({}, None, None, {}, []), line)
        else: v = unknown(name, self.f.type_of(name))
        self.base[name] = v
        if line is not None and line.startswith("alloca") and not isinstance(v, tuple):
            self.facts.append(("stack", v, size(line)))
            if not self.f.kept(name): self.facts.append(("alone", v, 0))
        elif line is None and self.f.type_of(name) == "ptr": self.facts.append(("given", v, 0))
        return v

    # Instructions that only make a value
    def pure(self, s, line):
        op, rest = line.split(" ", 1)
        rest = re.sub(r", ![\w.]+ !?.*$", "", rest)
        if op == "getelementptr":
            rest = re.sub(r"^(inbounds |nuw |nusw )+", "", rest)
            t, rest = a_type(rest); args = [a.strip() for a in rest[1:].split(", ")]
            p = self.value(s, "ptr", args[0].split()[-1]); steps = [a.split() for a in args[1:]]
            if t == "i8" and len(steps) == 1: return moved(p, self.value(s, steps[0][0], steps[0][1]))
            if t in (STR, "{ ptr, i64 }") and len(steps) == 2 and steps[0][1] == "0": return moved(p, z3.BitVecVal(8 * int(steps[1][1]), 64))
            if isinstance(p, Place): raise Unknown("a way into its own place: " + line)
            return applied("gep " + t, "ptr", [p] + [wide(self.value(s, a, b)) for a, b in steps])
        if op == "icmp":
            how, rest = rest.split(" ", 1); t, rest = a_type(rest); a, b = rest.split(", ")
            a, b = self.value(s, t, a), self.value(s, t, b)
            if isinstance(a, Place) or isinstance(b, Place): raise Unknown("compares its own place")
            r = {"eq": lambda: a == b, "ne": lambda: a != b, "ult": lambda: z3.ULT(a, b), "ule": lambda: z3.ULE(a, b), "ugt": lambda: z3.UGT(a, b), "uge": lambda: z3.UGE(a, b),
                 "slt": lambda: a < b, "sle": lambda: a <= b, "sgt": lambda: a > b, "sge": lambda: a >= b}[how]()
            return z3.If(r, z3.BitVecVal(1, 1), z3.BitVecVal(0, 1))
        if op == "select":
            c, a, b = split(rest); (t, a), (_, b) = a_type(a), a_type(b)
            c, a, b = self.value(s, "i1", c.split()[1]), self.value(s, t, a), self.value(s, t, b)
            return chosen(c, a, b)
        if op in ("trunc", "zext", "sext", "ptrtoint", "inttoptr", "bitcast"):
            rest = re.sub(r"^(nneg |nuw |nsw )+", "", rest); t, rest = a_type(rest); v, to = rest.rsplit(" to ", 1)
            v, to = self.value(s, t, v), to.strip()
            if op in ("ptrtoint", "inttoptr", "bitcast"):
                if isinstance(v, Place) or sort(t) == sort(to): return v
                raise Unknown(line)
            n = int(to[1:])
            return z3.Extract(n - 1, 0, v) if op == "trunc" else (z3.ZeroExt if op == "zext" else z3.SignExt)(n - v.size(), v)
        if op == "extractvalue":
            t, rest = a_type(rest); parts = rest.split(", "); v = self.value(s, t, parts[0])
            for i in parts[1:]:
                if not isinstance(v, tuple): raise Unknown(line)
                v = v[int(i)]
            return v
        if op == "insertvalue":
            t, rest = a_type(rest); v, new, *where = rest.split(", ") if not re.search(r", \{", rest) else (None,)
            if len(where) != 1: raise Unknown(line)
            v = self.value(s, t, v); nt, nv = a_type(new); i = int(where[0])
            return v[:i] + (self.value(s, nt, nv),) + v[i + 1:]
        rest = re.sub(r"^((?:nuw|nsw|exact|disjoint) )+", "", rest); t, rest = a_type(rest); a, b = (self.value(s, t, x) for x in rest.split(", "))
        if isinstance(a, Place) or isinstance(b, Place):
            if op == "add": return moved(a, b) if isinstance(a, Place) else moved(b, a)
            raise Unknown("counts with its own place")
        return {"add": lambda: a + b, "sub": lambda: a - b, "mul": lambda: a * b, "and": lambda: a & b, "or": lambda: a | b, "xor": lambda: a ^ b,
                "shl": lambda: a << b, "lshr": lambda: z3.LShR(a, b), "ashr": lambda: a >> b}[op]()

    # Memory
    def load(self, s, t, p, align):
        if t.startswith("{") and all(f in ("ptr", "i64") for f in fields(t)): return tuple(self.load(s, f, moved(p, z3.BitVecVal(8 * i, 64)), align) for i, f in enumerate(fields(t)))
        if isinstance(p, Place):
            if t not in ("ptr", "i64") or p.at % 8: raise Unknown("reads a part of its own place")
            return s.own[p.name].setdefault(p.at, unknown(f"never.{p.name}.{p.at}", t))
        if t in ("ptr", "i64") and align >= 8:
            self.facts.append(("even", p, 0)); return self.read(s.words, p)
        return applied("load", t, [s.words, s.rest, p])

    def read(self, words, p):
        """What was written there last, as far as that is clear without asking."""
        while z3.is_store(words):
            w, at, v = words.children(); by = z3.simplify(p - at)
            if z3.is_bv_value(by):
                if by.as_long() == 0: return v
            elif not self.apart(p, at): break
            words = w
        return z3.Select(words, p)

    def apart(self, p, q):
        a, b = made_of(p), made_of(q); kinds = [{str(x) for k, x, _ in self.facts if k == kind} for kind in ("stack", "given", "alone")]
        if [n for n in kinds[2] if (n in a) != (n in b)]: return True
        return len(a) == len(b) == 1 and a != b and bool((a | b) & kinds[0]) and (a | b) <= kinds[0] | kinds[1]

    def store(self, s, t, v, p, align):
        if t.startswith("{") and all(f in ("ptr", "i64") for f in fields(t)):
            for i, f in enumerate(fields(t)): self.store(s, f, v[i], moved(p, z3.BitVecVal(8 * i, 64)), align)
        elif isinstance(p, Place):
            if t not in ("ptr", "i64") or p.at % 8 or isinstance(v, Place): raise Unknown("writes a part of its own place")
            s.own[p.name][p.at] = v
        elif isinstance(v, Place): raise Unknown("tells of its own place")
        elif t in ("ptr", "i64") and align >= 8: self.facts.append(("even", p, 0)); s.words = z3.Store(s.words, p, v)
        else: self.changed(s, "store " + t, [wide(x) for x in flat(v)] + [p])

    def changed(self, s, by, args):
        """Something unknown happens to the memory, which only depends on what it was and on `args`."""
        a = [s.words, s.rest] + args; key = by + ":" + ",".join(str(x.sort()) for x in args)
        s.words, s.rest = z3.Function("words after " + key, *[x.sort() for x in a], MEMORY)(*a), z3.Function("rest after " + key, *[x.sort() for x in a], WORD)(*a)

    def copy_bytes(self, s, args):
        (to, how), (fro, how2), n = args[:3]
        if z3.is_bv_value(n) and n.as_long() % 8 == 0 and n.as_long() <= 64 and how >= 8 and how2 >= 8:
            for i, v in [(i, self.load(s, "i64", moved(fro, z3.BitVecVal(i, 64)), 8)) for i in range(0, n.as_long(), 8)]: self.store(s, "i64", v, moved(to, z3.BitVecVal(i, 64)), 8)
            return
        if isinstance(to, Place) or isinstance(fro, Place): raise Unknown("copies its own place")
        # Assumed, 3. The length is written before the text is, and the other way round without the script.
        if self.deep and z3.is_store(s.words):
            w, at, v = s.words.children(); keep = State({}, w, s.rest, {}, [])
            end = z3.simplify(self.read(w, z3.simplify(at - 8)) + self.read(w, at))
            if not end.eq(z3.simplify(to)): raise Unknown("writes a length that may lie in what is copied")
            self.changed(keep, "copy", [to, fro, n]); s.words, s.rest = z3.Store(keep.words, at, v), keep.rest
        else: self.changed(s, "copy", [to, fro, n])

    def call(self, s, line):
        head, callee, args, tail = calling(line)
        t = a_type(head)[0]
        if callee is None: raise Unknown("calls who knows what: " + line)
        if HARMLESS.match(callee): return [(s, None)]
        if callee.startswith("llvm.threadlocal"): return [(s, unknown("own of " + args, "ptr"))]
        given = [(a_type(a)[0], a.split(" ", 1)[-1]) for a in split(args)] if args else []
        vals = [self.value(s, a, last_of(b)) for a, b in given]
        if callee.startswith(("llvm.memcpy", "llvm.memmove")):
            al = [int(m[1]) if (m := re.search(r"align (\d+)", b)) else 1 for _, b in given]
            self.copy_bytes(s, [(vals[0], al[0]), (vals[1], al[1]), vals[2]]); return [(s, None)]
        if callee == "memcmp": return [(s, applied("memcmp", t, [s.words, s.rest] + vals))]
        if (callee.startswith("small.") or callee in self.opens) and self.deep < 4: return self.opened(s, callee, vals)
        if COW.match(callee):
            cow(self.module(callee)); p, *more = vals
            old = self.load(s, "ptr", p, 8); a = [s.words, s.rest, old] + more
            new = applied("new list of " + callee, STR, a); self.changed(s, "new list of " + callee, [old] + more)
            self.store(s, STR, new, p, 8); return [(s, new[0])]
        seen, places = [], []
        for v in vals:
            for x in flat(v):
                if isinstance(x, Place):
                    if x.at or x.name in places: raise Unknown("gives a part of its own place")
                    places.append(x.name); seen += [s.own[x.name].get(k, unknown("never", "i64")) for k in (0, 8, 16)]
                else: seen.append(x)
        a = [s.words, s.rest] + [wide(x) for x in seen]; what = f"{callee}/{len(places)}"
        r = applied("result of " + what, t, a)
        for i, p in enumerate(places): s.own[p] = {k: applied(f"left by {what} in {i} {k}", "i64", a) for k in (0, 8, 16)}
        self.changed(s, "call of " + what, [wide(x) for x in seen])
        return [(s, r)]

    def opened(self, s, callee, vals):
        f = self.module(callee)
        run = Run(f, self.module, {}, self.facts, [n for n, l in f.defs.items() if l.startswith("alloca")], self.opens); run.deep = self.deep + 1
        inner = State({a[1]: v for a, v in zip(typed(f.head[f.head.index("(", f.head.index("@")):]), vals)}, s.words, s.rest, {k: dict(v) for k, v in s.own.items()}, list(s.path))
        out = []
        for e in run.go("%entry", inner, lambda label: False):
            if e.kind != "ret": self.dead.append(e); continue
            out.append((State(dict(s.env), e.state.words, e.state.rest, e.state.own, e.state.path), e.value))
        return out

    # Control
    def go(self, label, s, stops, came=None):
        """All ways from the start of a block to one that `stops`, or to an end."""
        ends, todo = [], [(label, came, s)]
        self.dead = []
        steps = 0
        while todo:
            label, came, s = todo.pop(); steps += 1
            if steps > 200: raise Unknown("goes round and round")
            lines = self.f.blocks[label]; phis = [l for l in lines if " = phi " in l]
            if came: s.env.update(self.phis(phis, came, s))
            states = [s]
            for l in lines[len(phis):]:
                l = l.strip(); m = re.match(r"(%[\w.$-]+) = ", l); name, body = (m[1], l[m.end():]) if m else (None, l)
                op = body.split(" ", 1)[0]
                if op in ("br", "ret", "unreachable", "switch"): break
                after = []
                for s in states:
                    for s2, v in self.step(s, op, body, name):
                        if name: s2.env[name] = v
                        after.append(s2)
                states = after
            for s in states:
                if op == "unreachable": ends.append(End("unreachable", None, s))
                elif op == "ret":
                    t = a_type(body[4:])
                    ends.append(End("ret", None, s, None if t[0] == "void" else self.value(s, t[0], re.sub(r", !.*", "", t[1]))))
                elif op == "br":
                    to = re.findall(r"label (%[\w.$-]+)", body)
                    if len(to) == 2: c = self.value(s, "i1", body.split(",")[0].split()[2]); ways = [(to[0], c == 1), (to[1], c == 0)]
                    else: ways = [(to[0], None)]
                elif op == "switch":
                    t, rest = a_type(body[7:]); v = self.value(s, t, rest.split(",")[0]); ways, others = [], []
                    for n, to in re.findall(t + r" (\S+), label (%[\w.$-]+)", rest):
                        n = self.value(s, t, n); ways.append((to, z3.And(others + [v == n]))); others.append(v != n)
                    ways.append((re.search(r"label (%[\w.$-]+)", rest)[1], z3.And(others)))
                else: raise Unknown("ends with " + body)
                if op in ("br", "switch"):
                    for to, c in ways:
                        s2 = s.copy()
                        if c is not None:
                            c = z3.simplify(c)
                            if z3.is_false(c): continue
                            s2.path.append(c)
                        if stops(to): ends.append(End("goes", to, s2, came=label))
                        else: todo.append((to, label, s2))
        ends += self.dead
        return ends

    def step(self, s, op, body, name):
        if op == "alloca":
            if name not in self.own: raise Unknown("makes a place in the middle")
            s.own[name] = {}; return [(s, Place(name))]
        if op in PURE: return [(s, self.pure(s, body))]
        if op == "load" and " atomic " not in body and " volatile " not in body:
            t, rest = a_type(body[5:]); p = re.match(r", ptr ([^,]+)", rest)[1]; al = re.search(r"align (\d+)", rest)
            return [(s, self.load(s, t, self.value(s, "ptr", p), int(al[1]) if al else 8))]
        if op == "store" and " atomic " not in body and " volatile " not in body:
            t, rest = a_type(body[6:]); m = re.match(r"(.*?), ptr (@?%?[\w.$-]+)(?:, align (\d+))?", rest)
            self.store(s, t, self.value(s, t, m[1]), self.value(s, "ptr", m[2]), int(m[3] or 1)); return [(s, None)]
        if op in ("call", "tail", "notail", "musttail"): return self.call(s, body)
        # Anything else is the same in both. It only has to depend on all that it could depend on.
        args = [wide(x) for n in dict.fromkeys(NAME.findall(body)) if n in self.f.defs or n in self.f.types for x in flat(self.named(s, n))]
        if any(isinstance(a, Place) for a in args): raise Unknown("does something with its own place: " + body)
        what = "does " + NAME.sub("%", body)
        t = self.f.type_of(name) if name else "void"
        r = applied(what, t, [s.words, s.rest] + args) if t != "void" else None
        if op not in ("freeze", "fcmp", "fadd", "fsub", "fmul", "fdiv", "load", "udiv", "urem", "sdiv", "srem"): self.changed(s, what, args)
        elif " atomic " in body or " volatile " in body: self.changed(s, what, args)
        return [(s, r)]

    def phis(self, lines, came, s):
        out = {}
        for l in lines:
            name, rest = l.strip().split(" = phi ", 1); t, rest = a_type(rest)
            for v, fro in re.findall(r"\[ (.+?), (%[\w.$-]+) \]", rest):
                if fro == came: out[name] = self.value(s, t, v)
            if name not in out: raise Unknown(f"{name} doesn't know {came}")
        return out


class End:
    def __init__(self, kind, to, state, value=None, came=None): self.kind, self.to, self.state, self.value, self.came = kind, to, state, value, came


MADE = {}


def made_of(p):
    """The unknown addresses that this one is worked out from. Which memory it was read from says nothing of that."""
    key = p.get_id()
    if key not in MADE:
        names, todo, seen = set(), [p], set()
        while todo:
            a = todo.pop()
            if a.get_id() in seen or a.sort() == MEMORY or z3.is_bv_value(a): continue
            seen.add(a.get_id())
            if a.num_args() == 0: names.add(str(a))
            elif not (z3.is_select(a) or a.decl().kind() == z3.Z3_OP_UNINTERPRETED): todo += a.children()
            else: names.add("?" + str(a.get_id())); todo += [c for c in a.children() if c.sort() != MEMORY]
        MADE[key] = (p, names)
    return MADE[key][1]


def size(line):
    t = a_type(line.split(" ", 1)[1])[0]
    return 8 * len(fields(t)) if t.startswith("{") and all(f in ("ptr", "i64") for f in fields(t)) else 8 if t in ("ptr", "i64") else 1


def moved(p, by):
    if not isinstance(p, Place): return z3.simplify(p + by)
    by = z3.simplify(by)
    if not z3.is_bv_value(by): raise Unknown("moves in its own place")
    return Place(p.name, p.at + by.as_long())


def chosen(c, a, b):
    if isinstance(a, tuple): return tuple(chosen(c, x, y) for x, y in zip(a, b))
    if isinstance(a, Place) or isinstance(b, Place): raise Unknown("chooses its own place")
    return z3.If(c == 1, a, b)


def wide(v):
    if isinstance(v, Place) or v is None or v.sort() == MEMORY: return v
    return z3.ZeroExt(64 - v.size(), v) if v.size() < 64 else v


def last_of(text):
    """The value at the end of an argument, after its attributes."""
    if m := re.search(r"((?:ptrtoint|inttoptr|getelementptr) .*)$", text): return m[1]
    return text.split()[-1]


def split(text):
    out, depth, start = [], 0, 0
    for i, c in enumerate(text):
        depth += (c in "({[<") - (c in ")}]>")
        if c == "," and depth == 0: out.append(text[start:i].strip()); start = i + 1
    return out + [text[start:].strip()]


def calling(line):
    """What a call gives back, who is called, with what, and what is said of it."""
    line = re.sub(r"^(tail |notail |musttail )?call ", "", line)
    line = re.sub(r"^((?:fastcc|ccc|coldcc|nonnull|noundef|noalias|zeroext|signext|fast|nnan|nsz|align \d+|dereferenceable\(\d+\)|range\([^)]*\)) )+", "", line)
    m = re.search(r'@("[^"]+"|[\w.$-]+)\(', line)
    if not m: return line, None, "", ""
    depth = 0
    for i in range(m.end() - 1, len(line)):
        depth += (line[i] == "(") - (line[i] == ")")
        if depth == 0: return line, m[1], line[m.end():i], line[i + 1:]


def cow(f):
    """Sees that this reads where the list was first, and then gives only the new list to anything. That may be Blood's queue for copies of what
    holds more of its own kind. The queue works on what was put into it and is empty when it is done, so it never comes to the list."""
    if f is None: raise Unknown("a list is made its own by something that isn't there")
    if getattr(f, "is_cow", None): return
    lines = [re.sub(r"\s+", " ", l.strip()) for b in f.order for l in f.blocks[b]]
    p = [l for l in lines if re.search(r"%p\b", l)]
    ok = p == ["%old_ptr = load ptr, ptr %p, align 8", f"store {STR} %nh2, ptr %p, align 8"] and lines[0] == p[0]
    at = lines.index(p[-1]) if ok else 0
    calls = [l for l in lines if "call " in l]
    ok = ok and lines[-1] == "ret ptr %new_items" and "%nh0 = insertvalue { ptr, i64, i64 } poison, ptr %new_items, 0" in lines and len(calls) <= 2 \
        and re.match(r"%cv = call fastcc \{ i64, i64, i64 \} @blood\$std\.rt\.buf_copy_val_aligned\$[0-9a-f]+\(i64 %oi, i64 %alloc_len, i64 %copy_len, i64 \d+, i64 \d+, i64 %sitei\)", calls[0]) \
        and all(lines.index(c) > at and re.fullmatch(r"call void @__blood_(retain_t_\w+\(ptr nonnull %rep|schedule_clone\(ptr nonnull %rep, ptr nonnull @__blood_retain_t_\w+)\)", c) for c in calls[1:]) \
        and not [l for l in lines if re.match(r"store|.*atomic|.*asm", l)][1:]
    if not ok: raise Unknown("a list is made its own in a way that isn't known")
    f.is_cow = True


def differs(old, new, module_old, module_new, name):
    """What is different in this function, as text, or nothing. And how many blocks were looked at."""
    f, g = old.ready(), new.ready()
    if f.blocks == g.blocks: return [], 0
    wrong, looked = [], 0
    if extra := [b for b in g.order if b not in f.blocks]: return [f"{name}: there are new blocks {extra}"], 0
    gone = {b for b in f.order if b not in g.blocks}
    body = lambda b: [l for l in b if " = phi " not in l]
    phis = lambda b: [l for l in b if " = phi " in l]
    changed = {b for b in g.order if body(f.blocks[b]) != body(g.blocks[b])}
    # Where a choice became a call, the block goes on: both ways are followed through it.
    joined = {b for b in g.order if len(phis(f.blocks[b])) != len(phis(g.blocks[b]))}
    for b in changed:
        ways, new = [b], set()
        while ways:
            for t in targets(f.blocks[ways.pop()]):
                if t not in new: new.add(t); ways += [t] if t in gone else []
        if new - gone != set(targets(g.blocks[b])): joined |= {t for t in targets(g.blocks[b]) if g.before[t] == [b]}
    todo = {b for b in changed if b not in joined or not g.before.get(b)} | {p for b in g.order if phis(f.blocks[b]) != phis(g.blocks[b]) for p in g.before[b]}
    todo |= {g.before[b][0] for b in joined if len(g.before[b]) == 1}
    for b in joined:
        if len(g.before.get(b, [])) != 1: return [f"{name} {b}: a choice is gone, and there is more than one way here"], looked
    uses = {}
    for b in g.order:
        for l in g.blocks[b]:
            for n in NAME.findall(l): uses[n] = uses.get(n, 0) + 1
    own = [n for n, l in f.defs.items() if l.startswith("alloca") and uses.get(n, 0) == 1]
    for b in g.order:
        if b not in todo or b in joined: continue
        looked += 1
        try:
            key = shape(f, g, b, gone | joined, own, uses, module_old, module_new)
            if key not in SHOWN: SHOWN[key] = block(f, g, b, gone | joined, own, module_old, module_new, uses)
            elif AGAIN and (block(f, g, b, gone | joined, own, module_old, module_new, uses) in (None, DEAD)) != (SHOWN[key] in (None, DEAD)): wrong.insert(0, f"{name} {b}: another that looks the same got another answer")
            bad = SHOWN[key]; USED.add(key)
        except (Unknown, LookupError, TypeError, AttributeError, ValueError, z3.Z3Exception) as e: bad = f"can't be followed: {type(e).__name__} {e}"
        if bad and bad != DEAD: wrong.append(f"{name} {b}: {bad}")
    return wrong, looked


def block(f, g, b, through, own, module_old, module_new, uses):
    facts, base = [], {}; MADE.clear()
    history = Run(g, module_new, base, facts)
    s = State({}, z3.Const("words", MEMORY), z3.Const("rest", WORD), {}, [])
    # What is known when it gets here: all that must have happened just before, back to the last thing that could have changed anything.
    chain, at = [], b
    while len(g.before.get(at, [])) == 1 and len(chain) < 24 and g.before[at][0] not in chain: at = g.before[at][0]; chain.insert(0, at)
    lines, sure = [], []
    for i, c in enumerate(chain):
        lines += [l.strip() for l in g.blocks[c][:-1] if " = phi " not in l]
        m = re.match(r"\s*br i1 (%[\w.$-]+), label (%[\w.$-]+), label (%[\w.$-]+)", g.blocks[c][-1]); to = (chain + [b])[i + 1]
        if m and m[2] != m[3] and i >= len(chain) - 6: sure.append((m[1], int(m[2] == to)))
    start = len(lines)
    while start and not clobbers(lines[start - 1]): start -= 1
    for l in lines[start:]:
        m = re.match(r"(%[\w.$-]+) = ", l); name, text = (m[1], l[m.end():]) if m else (None, l)
        op = text.split(" ", 1)[0]
        if op in PURE or op in ("alloca", "call") and "memcpy" not in text and "memmove" not in text: continue
        for s, v in history.step(s, op, text, name):
            if name: s.env[name] = base[name] = v
    s.path = [history.named(s, c) == v for c, v in sure]
    known = len(s.path)
    stops = lambda label: label not in through
    solver = z3.Solver(); solver.set("timeout", 60000); solver.add(s.path)
    if solver.check() == z3.unsat: return DEAD
    ways, seen = [b], {b}
    while ways:
        for t in targets(f.blocks[ways.pop()]):
            if t in through and t not in seen: seen.add(t); ways.append(t)
    opens = {n for t in seen - {b} if t not in g.blocks or f.blocks[t] == g.blocks[t] for l in f.blocks[t] for n in OPENED.findall(l)}
    # What such a function calls to do it is run too.
    for n in list(opens): opens |= {m for l in sum(module_new(n).blocks.values(), []) for m in OPENED.findall(l)} if module_new(n) else set()
    before, after = Run(f, module_old, base, facts, own, opens), Run(g, module_new, base, facts, own, opens)
    for n in own: s.own[n] = {}
    ends, news = before.go(b, s.copy(), stops), after.go(b, s.copy(), stops)
    pairs = [(x, y) for x in ends for y in news]
    asked = [(x, y, *unlike(before, after, x, y, uses)) for x, y in pairs]
    places = sure_of(facts)
    for x, y, what, no in asked:
        solver.push(); solver.add(x.state.path[known:]); solver.add(y.state.path[known:]); solver.add(no)
        r = solver.check()
        if r != z3.unsat:
            solver.add(places); r = solver.check()
            if r == z3.unsat and possible(s.path + places) == z3.unsat: return "what is taken for granted can't be"
        if r != z3.unsat: return f"{what} ({'it may be another' if r == z3.sat else 'nobody knows'}) from {x.kind} {x.to} to {y.kind} {y.to}"
        solver.pop()
    return None


def possible(all_of):
    solver = z3.Solver(); solver.set("timeout", 60000); solver.add(all_of)
    return solver.check()


def called(text, module):
    """What is in the functions that `text` calls and that are run here, and in those that they call."""
    out, todo, seen = [], [text], set()
    while todo:
        for n in re.findall(r"@((?:small\.|__blood_(?:retain|drop|buf_cow)_t_)[\w.$-]+)\(", todo.pop()):
            if n in seen or not (f := module(n)): continue
            seen.add(n)
            if not hasattr(f, "text"): f.text = "\n".join([f.head] + [x for c in f.order for x in [c] + f.blocks[c]])
            out.append(re.sub(r", !.*$|(?<=@\.lsite_)[0-9a-f]+", "", f.text, flags=re.M)); todo.append(f.text)
    return out


def shape(f, g, b, through, own, uses, module_old, module_new):
    """Everything that `block` looks at, with the names by number: what is the same here is only shown once."""
    lines, at = [], b
    chain = [b]
    while len(g.before.get(at, [])) == 1 and len(chain) < 25 and g.before[at][0] not in chain: at = g.before[at][0]; chain.insert(0, at)
    for c in chain[:-1]: lines += [("known", l) for l in g.blocks[c]] + [("then", c)]
    for x in (f, g):
        todo, seen = [b], []
        while todo:
            c = todo.pop()
            if c in seen: continue
            seen.append(c); lines += [("at", c)]
            if c != b and c not in through: lines += [("phi", l) for l in x.blocks[c] if " = phi " in l]; continue
            lines += [("does", l) for l in x.blocks[c]]; todo += targets(x.blocks[c])
    # Of what was before only what changes memory or is asked for counts, back to the last thing that nobody can follow.
    old = [i for i, (k, l) in enumerate(lines) if k == "known"]
    # How a block ends and what it chooses from change no memory, and `block` looks past them. If this didn't, two that differ in where
    # something was read would count as one.
    ends = {i for i in old if lines[i][1].lstrip().startswith(("br ", "switch ")) or " = phi " in lines[i][1]}
    cut = max([i for i in old if i not in ends and clobbers(lines[i][1].strip())], default=-1)
    lines = [(k, l) for i, (k, l) in enumerate(lines) if k != "known" or l.lstrip().startswith("br ") or i > cut and re.search(r"= load|^\s*store|llvm.mem", l)]
    names, out, more = {}, [], []
    def short(m):
        n = m[0]
        if n not in names: names[n] = len(names); more.append(n)
        return f"{n[0]}{names[n]}"
    def tell(l): out.append(re.sub(r"%[\w.$-]+(?!\s*=\s*type)|@\.(?:lsite|qstr|fn)_[0-9a-f]+", short, re.sub(r", !.*$", "", l)))
    for k, l in lines: out.append(k); tell(l)
    while more:
        n = more.pop(0)
        if n in f.defs:
            pure = f.defs[n].split(" ", 1)[0] in PURE
            out.append(f"{names[n]} is {'own' if n in own else ''} {uses.get(n, 0) > 1}"); tell(f.defs[n] if pure or f.defs[n].startswith("alloca") else f.type_of(n))
        elif n in f.types: out.append(f"{names[n]} is given"); tell(f.types[n])
    out += called("\n".join(out), module_old) + called("\n".join(out), module_new)
    return hashlib.sha256("\n".join(out).encode(errors="replace")).hexdigest()


def clobbers(l):
    text = re.sub(r"^%[\w.$-]+ = ", "", l); op = text.split(" ", 1)[0]
    if op in PURE or op == "alloca" or op == "load" and " atomic " not in text and " volatile " not in text: return False
    if op == "store": return not re.match(r"store (ptr|i64|\{ (ptr|i64)(, (ptr|i64))* \}) .*align 8", text)
    if op == "call":
        if re.search(r"@llvm\.(assume|threadlocal)|@memcmp", text): return False
        m = re.search(r"@llvm\.mem(?:cpy|move)[^(]*\(ptr [^,]*align 8 [^,]*, ptr [^,]*align 8 [^,]*, i64 (\d+),", text)
        return not m or int(m[1]) % 8 != 0 or int(m[1]) > 64
    return op not in ("freeze", "fcmp", "fadd", "fsub", "fmul", "fdiv", "udiv", "urem", "sdiv", "srem")


def unlike(before, after, x, y, uses):
    """What would have to be so for these two ends not to be the same."""
    if x.kind != y.kind or x.to != y.to: return "goes elsewhere", []
    a, b = x.state, y.state
    pairs = [("memory", a.words, b.words), ("memory", a.rest, b.rest)]
    if x.kind == "ret" and x.value is not None: pairs += [("result", u, v) for u, v in zip(flat(x.value), flat(y.value))]
    if x.kind == "goes":
        p, q = (r.phis([l for l in r.f.blocks[e.to] if " = phi " in l], e.came, e.state) for r, e in ((before, x), (after, y)))
        if p.keys() != q.keys(): return "chooses something else", []
        pairs += [(n, u, v) for n in p for u, v in zip(flat(p[n]), flat(q[n]))]
        pairs += [(n, u, v) for n in b.env if n in a.env and uses.get(n, 0) > 1 and b.env[n] is not None and not isinstance(b.env[n], Place) for u, v in zip(flat(a.env[n]), flat(b.env[n]))]
        if lost := [n for n in b.env if n not in a.env and uses.get(n, 0) > 1]: return f"{lost} is new", []
    pairs = [(n, u, v) for n, u, v in pairs if not u.eq(v)]
    return " or ".join(sorted({n for n, _, _ in pairs})) + " differs", [z3.Or([u != v for _, u, v in pairs])]


def sure_of(facts):
    out, stack, given, seen = [], {}, {}, set()
    alone = [a for k, a, _ in facts if k == "alone"]
    for kind, a, more in facts:
        if kind == "even" and a.hash() not in seen: seen.add(a.hash()); out.append(a & 7 == 0); out += [z3.Or(z3.ULE(a + 8, b), z3.ULE(b + 24, a)) for b in alone if str(b) not in made_of(a)]
        if kind == "stack": stack[str(a)] = (a, more)
        if kind == "given": given[str(a)] = a
    items = list(stack.values())
    out += [z3.And(z3.UGT(a, 4096), z3.ULT(a, -4096)) for a in [a for a, _ in items] + list(given.values())]
    for i, (a, n) in enumerate(items):
        out += [z3.Or(z3.ULE(a + n, b), z3.ULE(b + m, a)) for b, m in items[i + 1:]]
        out += [z3.Or(z3.ULE(a + n, b), z3.ULE(b + 24, a)) for b in given.values()]
    return out


def outside(old, new):
    """Lines that aren't in a function. Only names in reports of crashes may be shorter, and attributes that don't change what happens."""
    wrong, extra = [], [l for l in new if l.startswith("attributes #77 = ")]
    new = [l for l in new if not l.startswith("attributes #77 = ")]
    plain = lambda l: re.sub(r' (minsize|optsize)(?= )|"prefer-vector-width"="128" ', "", l) if l.startswith("attributes ") else l
    zero = [l for l in new if l.startswith("attributes #0 = ")]
    if extra and (len(extra) != 1 or [plain(l).replace("#77", "#0").split() for l in extra] != [plain(l).split() for l in zero]): wrong.append("#77 isn't #0")
    if len(old) > len(new) or any(l != "define" for l in new[len(old):]): return ["there are other lines"], 0
    named = 0
    for a, b in zip(old, new):
        if a == b or plain(a).split() == plain(b).split(): continue
        m = re.fullmatch(r'(.*)\[(\d+) x i8\] c"(.*?)((?:#[0-9a-f]+)+)\\00"(, section "\.blood_blame".*)', a)
        if not m or b != f'{m[1]}[{int(m[2]) - len(m[4])} x i8] c"{m[3]}\\00"{m[5]}': wrong.append("changed: " + a[:120])
        named += 1
    return wrong, named


def head(l, new):
    """A function may start anywhere and be copied less, and that is all."""
    l = re.sub(r" align 64 | alwaysinline ", " ", re.sub(r" align 64 | alwaysinline ", " ", l))
    return re.sub(r" #77( |$)", r" #0\1", l) if new else l


def compare(before, after, others=None):
    """What is wrong with `after`, and what was seen. `others` finds functions of other files."""
    (out, f), (out2, g) = parse(before), parse(after); USED.clear()
    wrong, named = outside(out, out2)
    helpers = {n: h for n, h in g.items() if n not in f}
    look = lambda own: lambda n: ready(own.get(n) or others and others(n))
    seen = {"blocks": 0, "functions": 0, "names": named, "helpers": {}}
    for n in f:
        if n not in g: wrong.append(f"{n} is gone"); continue
        if head(f[n].head, False) != head(g[n].head, True): wrong.append(f"{n}: another head")
        bad, looked = differs(f[n], g[n], look(f), look(g), n)
        wrong += bad; seen["blocks"] += looked; seen["functions"] += looked > 0
    for n, h in helpers.items():
        if not re.fullmatch(r"small\.\w+", n) or not h.head.startswith("define linkonce_odr hidden fastcc "): wrong.append(f"{n} is new")
        seen["helpers"][n] = h.head + "\n" + "\n".join(b + "\n" + "\n".join(h.blocks[b]) for b in h.order)
    seen["shapes"] = sorted(USED)
    return wrong, seen


def ready(f):
    if f is not None and not hasattr(f, "defs"): f.ready()
    return f
