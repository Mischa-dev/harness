#!/usr/bin/env python3
"""Runs scripts in Node and in the interpreter and compares what they return.

    compare.py CLI [--node PATH] [--random COUNT] [--seed N]

The scripts are those in corpus.js and COUNT random ones. Two results match when they are the same
JSON, or when both fail. Node's side of a random script is trusted, so a difference is a bug here or a
known gap. Exits 1 when anything differs."""

import argparse
import json
import pathlib
import random
import shutil
import subprocess
import sys

# Scripts may use `await`, so each is the body of an async function.
NODE = r"""
const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean);
const Body = (async () => {}).constructor;
(async () => {
  for (const line of lines) {
    let out;
    try { out = { value: (await new Body(JSON.parse(line))()) ?? null } }
    catch (e) { out = { error: String(e) } }
    let text;
    try { text = JSON.stringify(out) } catch (e) { text = JSON.stringify({ error: String(e) }) }
    process.stdout.write(text + "\n");
  }
})();
"""


class Writer:
    """Makes random expressions out of values that exist, so that most of them give an answer."""

    def __init__(self, seed):
        self.r = random.Random(seed)

    def number(self, depth):
        r = self.r
        if depth <= 0:
            return r.choice(["0", "1", "2", "-3", "7", "0.5", "1e3", "100.25", "a", "b", "NaN", "2147483648", "1e21", "0.1"])
        n = lambda: self.number(depth - 1)
        return r.choice([
            lambda: f"({n()} {r.choice(['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '>>>'])} {n()})",
            lambda: f"Math.{r.choice(['floor', 'ceil', 'round', 'abs', 'trunc', 'sign', 'sqrt'])}({n()})",
            lambda: f"Math.{r.choice(['max', 'min'])}({n()}, {n()})",
            lambda: f"({self.truth(depth - 1)} ? {n()} : {n()})",
            lambda: f"{self.text(depth - 1)}.length",
            lambda: f"{self.text(depth - 1)}.indexOf({self.text(0)})",
            lambda: f"{self.items(depth - 1)}.reduce((x, y) => x + y, {n()})",
            lambda: f"(-{n()})", lambda: f"(~{n()})", lambda: f"(+{self.text(depth - 1)})",
            lambda: f"parseInt({self.text(depth - 1)})", lambda: f"parseFloat({self.text(depth - 1)})",
            lambda: f"((x, y = {n()}) => x - y)({n()})", lambda: f"({n()} || {n()})", lambda: f"({n()} ?? {n()})",
        ])()

    def text(self, depth):
        r = self.r
        if depth <= 0:
            return r.choice(['"abc"', '""', '"x,y,,z"', '"Hello World"', '"42"', '" 7.5 "', "s", '"héé"', '"aXbX"', '"0x1f"'])
        t = lambda: self.text(depth - 1)
        n = lambda: self.number(depth - 1)
        small = lambda: str(r.randint(-3, 8))
        return r.choice([
            lambda: f"({t()} + {t()})", lambda: f"({t()} + {n()})", lambda: f"`<${{{t()}}}|${{{n()}}}>`",
            lambda: f"{t()}.slice({small()}, {small()})", lambda: f"{t()}.substring({small()}, {small()})",
            lambda: f"{t()}.toUpperCase()", lambda: f"{t()}.trim()", lambda: f"{t()}.charAt({small()})",
            lambda: f"{t()}.padStart({small()}, \"ab\")", lambda: f"{t()}.repeat({r.randint(0, 3)})",
            lambda: f"{t()}.replace({self.text(0)}, \"[$&]\")", lambda: f"{t()}.replaceAll(\"X\", (m, i) => i)",
            lambda: f"{t()}.replace(/{r.choice(['[a-c]+', '\\\\d', 'X|b', '(.)(.)', '^.', 'l*', '[^a-z]', '\\\\s'])}/{r.choice(['', 'g', 'gi'])}, \"<$1>\")".replace("\\\\", "\\"),
            lambda: f"String({n()})", lambda: f"({n()}).toFixed({r.randint(0, 6)})", lambda: f"JSON.stringify({self.any(depth - 1)})",
            lambda: f"{self.items(depth - 1)}.join({self.text(0)})", lambda: f"typeof {self.any(depth - 1)}",
        ])()

    def truth(self, depth):
        r = self.r
        if depth <= 0:
            return r.choice(["true", "false", "a", "s", "null", "undefined"])
        pair = lambda: r.choice([self.number, self.text, self.any])(depth - 1)
        return r.choice([
            lambda: f"({pair()} {r.choice(['<', '<=', '>', '>=', '===', '!==', '==', '!='])} {pair()})",
            lambda: f"(!{pair()})", lambda: f"({self.truth(depth - 1)} && {self.truth(depth - 1)})",
            lambda: f"{self.text(depth - 1)}.includes({self.text(0)})", lambda: f"{self.items(depth - 1)}.includes({self.number(0)})",
            lambda: f"{self.items(depth - 1)}.some(x => x > {self.number(0)})", lambda: f"Number.isInteger({pair()})",
        ])()

    def items(self, depth):
        r = self.r
        if depth <= 0:
            return r.choice(["[]", "[1, 2, 3]", "l", "[3, 1, 2, 10]", "[5]"])
        l = lambda: self.items(depth - 1)
        small = lambda: str(r.randint(-3, 5))
        return r.choice([
            lambda: f"[{self.number(depth - 1)}, {self.number(depth - 1)}]", lambda: f"[...{l()}, {self.number(depth - 1)}]",
            lambda: f"{l()}.map((x, i) => {r.choice(['x * 2', 'x + i', '-x', 'x % 3', 'i'])})", lambda: f"{l()}.filter(x => x > {self.number(0)})",
            lambda: f"{l()}.slice({small()}, {small()})", lambda: f"{l()}.concat({l()})", lambda: f"{l()}.filter(x => x === x).toSorted((x, y) => {r.choice(['x - y', 'y - x', 'x % 2 - y % 2', '0'])})",
            lambda: f"{l()}.toSorted()", lambda: f"{l()}.toReversed()", lambda: f"[...new Set({l()})]", lambda: f"{l()}.toSpliced({small()}, {r.randint(0, 2)}, 8, 9)",
            lambda: f"[{l()}, {l()}].flat()", lambda: f"{self.text(depth - 1)}.split({self.text(0)}).map(x => x.length)",
        ])()

    def any(self, depth):
        r = self.r
        if depth <= 0:
            return r.choice(["null", "undefined", "{}", "a", "s", "l", "o", "o.k", "o.z", "true"])
        return r.choice([
            self.number, self.text, self.truth, self.items, self.any,
            lambda d: f"({{ a: {self.any(d - 1)}, ...o, [{self.text(0)}]: {self.number(d - 1)} }})",
            lambda d: f"Object.entries({{ b: {self.any(d - 1)}, 2: 1, a: 0, 1: 2 }})",
            lambda d: f"[{self.any(d - 1)}, {self.any(d - 1)}]", lambda d: f"o?.k?.[{self.number(0)}]",
            lambda d: f"(() => {{ try {{ return {self.any(d - 1)}.x.y }} catch (e) {{ return e.name }} }})()",
            lambda d: f"(() => {{ const {{ k: [p, q = {self.number(d - 1)}], ...r }} = o; return [p, q, r] }})()",
        ])(depth)

    def script(self):
        lines = "const a = 3, b = -1.5, s = \"abXc\", l = [4, 8, -2]; const o = { k: [1], z: { y: null }, 7: \"n\" };\n"
        if self.r.random() < 0.3:
            lines += f"let n = 0; for (let i = 0; i < {self.r.randint(1, 9)}; i++) {{ if ({self.truth(1)}) continue; n += {self.number(1)} }} l.push(n);\n"
        return lines + f"return {self.any(self.r.randint(1, 5))}"


def main():
    args = argparse.ArgumentParser()
    args.add_argument("cli")
    args.add_argument("--node", default=shutil.which("node") or "node")
    args.add_argument("--random", type=int, default=0)
    args.add_argument("--seed", type=int, default=1)
    args = args.parse_args()

    corpus = (pathlib.Path(__file__).parent / "corpus.js").read_text().split("\n---\n")
    corpus[0] = corpus[0].split("\n", 1)[1]
    writer = Writer(args.seed)
    scripts = corpus + [writer.script() for _ in range(args.random)]

    def answers(command, lines):
        done = subprocess.run(command, input="\n".join(lines) + "\n", capture_output=True, text=True, env={"TZ": "UTC"})
        if done.returncode:
            sys.exit(f"{command[0]} stopped with {done.returncode}: {done.stderr[-500:]}")
        return [json.loads(line) for line in done.stdout.splitlines()]

    ours = answers([args.cli], [json.dumps({"source": s}) for s in scripts])
    theirs = answers([args.node, "-e", NODE], [json.dumps(s) for s in scripts])
    assert len(ours) == len(theirs) == len(scripts)

    different = 0
    for script, mine, node in zip(scripts, ours, theirs):
        failed = mine["error"] is not None
        same = failed if "error" in node else not failed and json.dumps(mine["value"]) == json.dumps(node["value"])
        if not same:
            different += 1
            if different <= 12:
                print(f"--- {script}\n  node: {json.dumps(node, ensure_ascii=False)}\n  ours: {json.dumps(mine['error'] or mine['value'], ensure_ascii=False)} (line {mine['line']})")
    print(f"{len(corpus)} from the corpus and {args.random} random: {len(scripts) - different} the same, {different} different")
    sys.exit(1 if different else 0)


main()
