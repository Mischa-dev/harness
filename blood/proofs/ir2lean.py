"""Turns functions as the compiler hands them to LLVM into Lean, so that Lean can prove what they do.

    ir2lean.py FOLDER > Core.lean

Only for functions without loops, whose memory is their arguments and their own variables. Every path is followed to
its end. Adding, subtracting and multiplying become `trap` where the program would stop, and `poison` where LLVM was
promised that it can't happen (`nuw`, `nsw`; `inbounds` and the attributes of arguments are taken as true). So whoever proves that a function `is` something has
also proven that these promises hold. A path with something in it that this doesn't know ends in `other`, so nothing is
skipped in silence: the proof has to say when that happens.
"""

import re
import string
import sys
from pathlib import Path

WIDTH = {"i1": 1, "i8": 8, "i32": 32, "i64": 64}


class Unknown(Exception):
    pass


def const(value, width):
    return ("const", value % (1 << width), width)


def width(e):
    return e[2] if e[0] == "const" else e[1]


# Expressions: ("const", value, width), ("var", width, name), (op, width, args...). Pointers: ("ptr", place, offset).
def make(op, w, *args):
    if op == "ite":
        c, a, b = args
        if c[0] == "const":
            return a if c[1] else b
        return a if a == b else ("ite", w, c, a, b)
    if all(a[0] == "const" for a in args) and op in ("eq", "ne", "slt", "sle", "ult", "ule", "or", "and", "shl", "lshr", "zext", "trunc", "sub", "add"):
        n = [a[1] for a in args]
        aw = args[0][2]
        s = [x - (1 << aw) if x >> (aw - 1) else x for x in n]
        out = {"eq": lambda: n[0] == n[1], "ne": lambda: n[0] != n[1], "slt": lambda: s[0] < s[1], "sle": lambda: s[0] <= s[1],
               "ult": lambda: n[0] < n[1], "ule": lambda: n[0] <= n[1], "or": lambda: n[0] | n[1], "and": lambda: n[0] & n[1], "shl": lambda: n[0] << n[1], "lshr": lambda: n[0] >> n[1],
               "zext": lambda: n[0], "trunc": lambda: n[0], "sub": lambda: n[0] - n[1], "add": lambda: n[0] + n[1]}[op]()
        return const(int(out), w)
    return (op, w, *args)


def lean(e):
    op = e[0]
    if op == "const":
        return f"{e[1]}#{e[2]}"
    if op == "var":
        return e[2]
    a = [f"({lean(x)})" if x[0] == "const" else lean(x) for x in e[2:]]
    if op in ("eq", "ne", "slt", "sle", "ult", "ule"):
        return f"(BitVec.ofBool ({ {'eq': f'{a[0]} == {a[1]}', 'ne': f'{a[0]} != {a[1]}'}.get(op) or f'{a[0]}.{op} {a[1]}'}))"
    if op == "ite":
        return f"(bif {a[0]}.getLsbD 0 then {a[1]} else {a[2]})"
    if op in ("add", "sub", "mul", "or", "and"):
        return f"({a[0]} {dict(add='+', sub='-', mul='*', **{'or': '|||', 'and': '&&&'})[op]} {a[1]})"
    if op in ("sdiv", "udiv"):
        return f"({a[0]}.{op} {a[1]})"
    if op == "sext":
        return f"({a[0]}.signExtend {e[1]})"
    if op in ("zext", "trunc"):
        return f"({a[0]}.setWidth {e[1]})"
    if op in ("lshr", "shl"):
        return f"({a[0]} {'>>>' if op == 'lshr' else '<<<'} {a[1]})"
    if op.endswith("Overflow"):
        return f"(BitVec.ofBool ({a[0]}.{op} {a[1]}))"
    raise Unknown(op)


OVERFLOW = {("sadd",): "saddOverflow", ("uadd",): "uaddOverflow", ("ssub",): "ssubOverflow", ("usub",): "usubOverflow", ("smul",): "smulOverflow", ("umul",): "umulOverflow"}
NAME = r'@(?:"([^"]+)"|([\w.$]+))'


def fields(kind):
    """The parts of a type that is several values, with where each is."""
    kind = kind.strip()
    if kind.startswith("{"):
        inner = kind[1:-1].strip()
        parts = [p.strip() for p in inner.split(",")] if inner else []
        if any(p not in ("i64", "ptr") for p in parts):
            raise Unknown(f"type {kind}")
        return [(p, 8 * i) for i, p in enumerate(parts)]
    return [(kind, 0)]


class Function:
    def __init__(self, text):
        head, *body = text.strip().splitlines()
        found = re.match(rf"define .*?{NAME}\((.*)\)", head)
        self.name = found[1] or found[2]
        self.arguments = [a.strip() for a in re.split(r",\s*(?=(?:ptr|i\d+)\b)", re.split(r"\)\s+(?:local_unnamed_addr|inlinehint|align|#|unnamed_addr|minsize|optsize|noinline|alwaysinline|nounwind|uwtable|cold)", found[3])[0])] if found[3] else []
        self.blocks, now = {}, None
        for line in body[:-1]:
            line = line.strip()
            if not line or line.startswith(";"):
                continue
            label = re.match(r"^([\w.$-]+):", line)
            if label:
                now = self.blocks.setdefault(label[1], [])
            elif line.startswith("i8 ") or line.startswith("]") or (now and now[-1].startswith("switch") and "]" not in now[-1]):
                now[-1] += " " + line
            else:
                now.append(line)
        self.first = next(iter(self.blocks))


class Machine:
    def __init__(self, functions):
        self.functions, self.names, self.count, self.unknown = functions, {}, 0, []

    # What a path ends in: ("is", value, memory), ("trap",), ("poison",), ("other",), or ("if", condition, then, else).
    def call(self, name, arguments, memory, then, depth=0):
        if depth > 8:
            raise Unknown("calls too deep")
        f = self.functions[name]
        self.count += 1
        env = {}
        for a, v in zip(f.arguments, arguments, strict=True):
            env[a.split()[-1]] = v
        return self.block(f, f.first, None, env, memory, then, depth, self.count, 0)

    def value(self, text, kind, env):
        text = text.strip()
        if text.startswith("%"):
            return env[text]
        if text in ("true", "false"):
            return const(int(text == "true"), 1)
        if text == "poison":
            return ("poison",)
        if text == "zeroinitializer":
            return tuple(const(0, 1 if k == "i1" else 64) for k in kind[1:-1].replace(" ", "").split(","))
        if kind == "ptr":
            return ("ptr", text, 0)
        if text.startswith("{"):
            return tuple(self.value(p.strip().split()[1], p.strip().split()[0], env) for p in text[1:-1].split(","))
        return const(int(text), WIDTH[kind])

    # Memory is by place and offset. A word may be written whole and then changed in part, or the other way around.
    def load(self, memory, at, kind):
        place, offset = at[1], at[2]
        bits, base = 64 if kind == "ptr" else WIDTH[kind], offset - offset % 8
        size = max(bits // 8, 1)
        if (place, offset) in memory:
            v = memory[place, offset]
            have = 64 if v[0] in ("ptr", "poison") else width(v)
            if have == bits:
                return v
        whole = memory.get((place, base))
        if whole and whole[0] not in ("ptr", "poison") and width(whole) == 64 and bits < 64:
            return make("trunc", bits, make("lshr", 64, whole, const(8 * (offset - base), 64)))
        if any(p == place and base <= o < base + 8 and o < offset + size and offset < o + self.size(v) for (p, o), v in memory.items()):
            raise Unknown(f"{place}+{offset} is read otherwise than it was written")
        if not place.startswith("arg"):
            raise Unknown(f"{place}+{offset} is read and never was written")
        if kind == "ptr":
            return ("ptr", f"{place}_{offset}", 0)
        for name, (p, o, n) in self.names.items():
            if p == place and o < offset + size and offset < o + n and (o, n) != (offset, size):
                raise Unknown(f"{place}+{offset} is read in two ways")
        self.names[f"{place}_{offset}"] = (place, offset, size)
        return ("var", bits, f"{place}_{offset}")

    def size(self, v):
        return 8 if v[0] in ("ptr", "poison") else max(width(v) // 8, 1)

    def store(self, memory, at, value):
        place, offset, size = at[1], at[2], self.size(value)
        memory, base = dict(memory), offset - offset % 8
        whole = memory.get((place, base))
        if size < 8 and whole and self.size(whole) == 8:
            shift = 8 * (offset - base)
            keep = const(~(((1 << 8 * size) - 1) << shift), 64)
            wide = make("shl", 64, make("zext", 64, value), const(shift, 64))
            memory[place, base] = make("or", 64, make("and", 64, whole, keep), wide)
            return memory
        for (p, o), v in list(memory.items()):
            if p == place and o < offset + size and offset < o + self.size(v):
                if not offset <= o or o + self.size(v) > offset + size:
                    raise Unknown("writes that overlap")
                del memory[p, o]
        memory[place, offset] = value
        return memory

    def guard(self, bad, end, rest):
        if bad[0] == "const":
            return (end,) if bad[1] else rest()
        return ("if", bad, (end,), rest())

    def block(self, *where):
        try:
            return self.walk(*where)
        except (Unknown, KeyError, ValueError, TypeError, AttributeError) as e:
            self.unknown.append(f"{where[0].name}: {e!r}")
            return ("other",)

    def walk(self, f, label, before, env, memory, then, depth, frame, at):
        lines = f.blocks[label]
        env = dict(env)
        for i in range(at, len(lines)):
            line = re.sub(r"(, )?![\w.]+( !\{[^}]*\})?( !\d+)?", "", re.sub(r", !(prof|range|noundef|noalias|tbaa|alias\.scope|nonnull) !(\{[^}]*\}|\d+)", "", lines[i])).strip()
            go = lambda e=None, m=None, j=i + 1: self.block(f, label, before, e or env, m or memory, then, depth, frame, j)

            if m := re.match(r"(%[\w.$]+) = alloca ", line):
                env[m[1]] = ("ptr", f"own{frame}{m[1]}", 0)
            elif m := re.match(r"store (\{[^}]*\}|\w+) (.+), ptr (%[\w.$]+)(?:, align \d+)?$", line):
                value, to = self.value(m[2], m[1], env), env[m[3]]
                parts = fields(m[1])
                for (kind, offset), v in zip(parts, value if m[1].startswith("{") else [value], strict=True):
                    memory = self.store(memory, ("ptr", to[1], to[2] + offset), v)
            elif m := re.match(r"(%[\w.$]+) = load (\{[^}]*\}|\w+), ptr (%[\w.$]+)(?:, align \d+)?$", line):
                at_ = env[m[3]]
                got = tuple(self.load(memory, ("ptr", at_[1], at_[2] + o), k) for k, o in fields(m[2]))
                env[m[1]] = got if m[2].startswith("{") else got[0]
            elif m := re.match(r"(%[\w.$]+) = getelementptr inbounds i8, ptr (%[\w.$]+), i64 (\d+)$", line):
                p = env[m[2]]
                env[m[1]] = ("ptr", p[1], p[2] + int(m[3]))
            elif m := re.match(r"(%[\w.$]+) = getelementptr inbounds (\{[^}]*\}), ptr (%[\w.$]+), i64 0, i32 (\d+)$", line):
                p = env[m[3]]
                env[m[1]] = ("ptr", p[1], p[2] + fields(m[2])[int(m[4])][1])
            elif m := re.match(r"(%[\w.$]+) = icmp (\w+) (\w+) (\S+), (\S+)$", line):
                a, b = self.value(m[4], m[3], env), self.value(m[5], m[3], env)
                op = m[2]
                if op[1:] in ("gt", "ge"):
                    a, b, op = b, a, op[0] + {"gt": "lt", "ge": "le"}[op[1:]]
                env[m[1]] = make(op, 1, a, b)
            elif m := re.match(r"(%[\w.$]+) = select i1 (\S+), (\w+) (\S+), \w+ (\S+)$", line):
                c, a, b = self.value(m[2], "i1", env), self.value(m[4], m[3], env), self.value(m[5], m[3], env)
                if a != b and m[3] == "ptr" and c[0] != "const":
                    raise Unknown(line)
                env[m[1]] = a if a == b else make("ite", WIDTH.get(m[3]), c, a, b)
            elif m := re.match(r"(%[\w.$]+) = (add|sub|mul) (nuw )?(nsw )?(\w+) (\S+), (\S+)$", line):
                a, b, w = self.value(m[6], m[5], env), self.value(m[7], m[5], env), WIDTH[m[5]]
                bad = [make({"add": "uadd", "sub": "usub", "mul": "umul"}[m[2]] + "Overflow", 1, a, b)] if m[3] else []
                bad += [make({"add": "sadd", "sub": "ssub", "mul": "smul"}[m[2]] + "Overflow", 1, a, b)] if m[4] else []
                e = {**env, m[1]: make(m[2], w, a, b)}
                rest = lambda: go(e)
                for x in bad:
                    rest = (lambda x, rest: lambda: self.guard(x, "poison", rest))(x, rest)
                return rest()
            elif m := re.match(r"(%[\w.$]+) = (sdiv|udiv) (\w+) (\S+), (\S+)$", line):
                a, b = self.value(m[4], m[3], env), self.value(m[5], m[3], env)
                if b[0] != "const" or b[1] in (0, (1 << b[2]) - 1):
                    raise Unknown("division by what may be 0 or -1")
                env[m[1]] = (m[2], WIDTH[m[3]], a, b)
            elif m := re.match(r"(%[\w.$]+) = (or|and|lshr) (?:disjoint )?(\w+) (\S+), (\S+)$", line):
                env[m[1]] = make(m[2], WIDTH[m[3]], self.value(m[4], m[3], env), self.value(m[5], m[3], env))
            elif m := re.match(r"(%[\w.$]+) = (sext|zext|trunc) (\w+) (\S+) to (\w+)$", line):
                env[m[1]] = make(m[2], WIDTH[m[5]], self.value(m[4], m[3], env))
            elif m := re.match(r"(%[\w.$]+) = call \{ i64, i1 \} @llvm\.(\w+)\.with\.overflow\.i64\(i64 (\S+), i64 (\S+)\)", line):
                a, b = self.value(m[3], "i64", env), self.value(m[4], "i64", env)
                env[m[1]] = (make(m[2][1:], 64, a, b), make(m[2] + "Overflow", 1, a, b))
            elif m := re.match(r"(%[\w.$]+) = call i64 @llvm\.uadd\.sat\.i64\(i64 (\S+), i64 (\S+)\)", line):
                a, b = self.value(m[2], "i64", env), self.value(m[3], "i64", env)
                env[m[1]] = make("ite", 64, make("uaddOverflow", 1, a, b), const(-1, 64), make("add", 64, a, b))
            elif m := re.match(r"(%[\w.$]+) = extractvalue \{[^}]*\} (%[\w.$]+), (\d+)$", line):
                env[m[1]] = env[m[2]][int(m[3])]
            elif m := re.match(r"(%[\w.$]+) = insertvalue (\{[^}]*\}) (\S+), (\w+) (\S+), (\d+)$", line):
                old = self.value(m[3], "", env) if m[3] != "poison" else tuple(("poison",) for _ in fields(m[2]))
                new = list(old)
                new[int(m[6])] = self.value(m[5], m[4], env)
                env[m[1]] = tuple(new)
            elif m := re.match(r"(%[\w.$]+) = phi (\w+) (.+)$", line):
                ways = dict((b, v) for v, b in re.findall(r"\[ (\S+), %([\w.$-]+) \]", m[3]))
                env[m[1]] = self.value(ways[before], m[2], env)
            elif m := re.match(r"call void @llvm\.memcpy\.p0\.p0\.i64\(ptr [\w ]*(%[\w.$]+), ptr [\w ]*(%[\w.$]+), i64 (\d+), i1 false\)", line):
                to, from_, new = env[m[1]], env[m[2]], dict(memory)
                for offset in range(0, int(m[3]), 8):
                    v = self.load(memory, ("ptr", from_[1], from_[2] + offset), "i64")
                    new = self.store(new, ("ptr", to[1], to[2] + offset), v)
                memory = new
            elif re.match(r"call void @__blood_trap_", line):
                return ("trap",)
            elif m := re.match(rf"(?:(%[\w.$]+) = )?(?:tail )?call (?:fastcc )?(\{{[^}}]*\}}|\w+) {NAME}\((.*)\)", line):
                name = m[3] or m[4]
                if name not in self.functions:
                    raise Unknown(f"calls {name}")
                arguments = [self.value(a.split()[-1], a.split()[0], env) for a in m[5].split(", ")] if m[5] else []

                def back(value, mem, e=env, to=m[1], j=i + 1):
                    return self.block(f, label, before, {**e, to: value} if to else e, mem, then, depth, frame, j)

                return self.call(name, arguments, memory, back, depth + 1)
            elif m := re.match(r"ret (\{[^}]*\}|\w+)(?: (.+))?$", line):
                return then(self.value(m[2], m[1], env) if m[1] != "void" else None, memory)
            elif m := re.match(r"br label %([\w.$-]+)$", line):
                return self.block(f, m[1], label, env, memory, then, depth, frame, 0)
            elif m := re.match(r"br i1 (\S+), label %([\w.$-]+), label %([\w.$-]+)$", line):
                c = self.value(m[1], "i1", env)
                way = lambda to: self.block(f, to, label, env, memory, then, depth, frame, 0)
                return way(m[2] if c[1] else m[3]) if c[0] == "const" else ("if", c, way(m[2]), way(m[3]))
            elif m := re.match(r"switch (\w+) (\S+), label %([\w.$-]+) \[ (.*) \]$", re.sub(r"\s+", " ", line)):
                v = self.value(m[2], m[1], env)
                way = lambda to: self.block(f, to, label, env, memory, then, depth, frame, 0)
                out = lambda cases: way(m[3]) if not cases else self.branch(make("eq", 1, v, const(int(cases[0][0]), WIDTH[m[1]])), lambda: way(cases[0][1]), lambda: out(cases[1:]))
                return out(re.findall(r"\w+ (-?\d+), label %([\w.$-]+)", m[4]))
            elif line == "unreachable":
                return ("poison",)
            else:
                raise Unknown(line)
        raise Unknown(f"{label} has no end")

    def branch(self, c, a, b):
        return (a() if c[1] else b()) if c[0] == "const" else ("if", c, a(), b())


def widths(end):
    """Of what it ends with, wherever that is said first."""
    if end[0] == "if":
        return widths(end[2]) or widths(end[3])
    return [width(v) for v in end[1]] if end[0] == "is" else []


def shown(end, indent):
    pad = "  " * indent
    if end[0] == "if":
        return f"{pad}bif {lean(end[1])}.getLsbD 0 then\n{shown(end[2], indent + 1)}\n{pad}else\n{shown(end[3], indent + 1)}"
    if end[0] == "is":
        return f"{pad}.is ({', '.join(lean(v) for v in end[1])})"
    return f"{pad}.{end[0]}"


# What to translate: its name in Lean, its name in the program, and what to look at when it is done.
# A number is a place in the first argument, and `value` what it returns. A place's name in Lean is where it is in memory.
WANTED = [
    ("changed", "core_harness.core.changed", ["value"]),
    ("spend", "core_harness.core.Budget.spend", [48, 56, 64, 72, 96]),
    ("turn_to", "core_harness.core.Budget.turn_to", [48, 56, 64, 72, 96]),
    ("day_of", "core_harness.core.day_of", ["value"]),
    ("money", "core_harness.core.State.money", ["value"]),
    ("broke", "core_harness.core.broke", ["value:2"]),
    ("verdict_with", "core_harness.core.Verdict.with", ["value"]),
    ("verdict_next", "core_harness.core.Verdict.next", ["value"]),
    ("short_for", "core_harness.core.State.short_for", ["value:2"]),
]


def plain(text):
    """The same without the names that change with every build."""
    return re.sub(r"\$[0-9a-f]{32}|(?<=lsite_)[0-9a-f]+|(?<=qstr_)[0-9a-f]+", "", text)


def read(folder):
    out = {}
    for file in sorted(Path(folder).glob("*.ll")):
        for text in re.findall(r"^define .*?^}", file.read_text(), re.M | re.S):
            f = Function(text)
            body = plain(text.split("\n", 1)[1])
            if f.name in out and out[f.name][1] != body:
                raise Unknown(f"{f.name} is in this program twice, and differs")
            out[f.name] = (f, body)
    return out


def translate(folder):
    all_ = read(folder)
    out = ["/- Made by ir2lean.py from what the compiler made of core/. Don't change it. -/", "namespace Harness.Core", "",
           "/-- How a function ends. `poison`: LLVM was promised something that isn't so. `other`: with something not translated. -/",
           "inductive End (α : Type) | is (value : α) | trap | poison | other", "  deriving DecidableEq", ""]
    for name, full, look in WANTED:
        found = [n for n in all_ if re.fullmatch(re.escape(f"blood${full}") + r"\$[0-9a-f]{32}", n)]
        if len(found) != 1:
            raise Unknown(f"{full} is there {len(found)} times")
        f = all_[found[0]][0]
        m = Machine({n: v[0] for n, v in all_.items()})
        arguments, scalars = [], []
        for i, a in enumerate(f.arguments):
            kind = a.split()[0]
            if kind == "ptr":
                if len([x for x in f.arguments if x.startswith("ptr")]) > 1 and "noalias" not in a:
                    raise Unknown(f"{name}: two places that may be the same")
                arguments.append(("ptr", f"arg{i}", 0))
            else:
                arguments.append(("var", WIDTH[kind], f"arg{i}"))
                scalars.append((f"arg{i}", WIDTH[kind]))

        def end(value, memory):
            got = []
            for x in look:
                if x == "value":
                    got.append(value)
                elif isinstance(x, str):
                    got.append(value[int(x.split(":")[1])])
                else:
                    got.append(m.load(memory, ("ptr", "arg0", x), "i64"))
            # Whatever else it writes has to be said, too.
            for place, offset in memory:
                if place.startswith("arg") and not (place == "arg0" and offset in look):
                    raise Unknown(f"{name} also writes to {place}+{offset}")
            return ("is", got)

        tree = m.call(found[0], arguments, {}, end)
        for x in dict.fromkeys(m.unknown):
            print(f"{name}: a path ends in `other`: {x}", file=sys.stderr)
        w = " × ".join(f"BitVec {n}" for n in widths(tree))
        body = shown(tree, 1)
        # Fields are lettered as they lie in memory, or else each new field elsewhere in a struct would give all of them other names.
        letters, places = {}, []
        for old, (place, _, size) in sorted(m.names.items(), key=lambda x: x[1]):
            if re.search(rf"\b{old}\b", body):
                letters[place] = letters.get(place, -1) + 1
                new = f"{place}_{string.ascii_lowercase[letters[place]]}"
                body = re.sub(rf"\b{old}\b", new, body)
                places.append((new, 8 * size))
        inputs = "".join(f" ({n} : BitVec {b})" for n, b in [*places, *scalars])
        out += [f"/-- `{full.split('_', 1)[1]}` -/", f"def {name}{inputs} : End ({w}) :=", body, ""]
    return "\n".join([*out, "end Harness.Core", ""])


if __name__ == "__main__":
    print(translate(sys.argv[1]), end="")
