#!/usr/bin/env python3
"""Checks the proofs, that they are about something, and that they are about the code. README.md says what each part is for.

    check.py             the proofs, what they rest on, and the traces of the real core
    check.py --broken    also breaks the models on purpose, and sees that this is noticed
    check.py --code      also takes the code that Blood makes of `harness` for shipping, before small-clang, and sees that Core.lean is still what it does
    check.py --all       all of it
"""

import concurrent.futures
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import pinned

HERE = Path(__file__).resolve().parent
LEAN, BUILD = HERE / "lean", HERE / ".build"
CACHE = Path(os.environ.get("HARNESS_PROOFS", Path.home() / ".cache/harness-proofs"))
VERSION = re.search(r"^version=(.+)$", (HERE / "get-tools.sh").read_text(), re.M)[1]
# What Lean's own mathematics rests on. `sorryAx` and those that trust the compiler aren't among them.
ALLOWED = {"propext", "Classical.choice", "Quot.sound"}
FILES = {
    "Machine": [], "Sums": ["Machine"], "Budget": ["Machine"], "Approval": ["Machine"], "Completion": [], "Authority": [], "Room": [], "Lives": ["Budget", "Approval", "Completion", "Authority", "Room"], "Core": [],
    "BudgetProof": ["Sums", "Budget"], "Days": ["Budget"], "TotalProof": ["BudgetProof"], "Prices": ["Sums"], "BudgetExamples": ["TotalProof", "Lives"],
    "ApprovalProof": ["Approval"], "Asking": ["ApprovalProof"], "ApprovalExamples": ["ApprovalProof", "Lives"], "CompletionProof": ["Completion"], "CompletionExamples": ["CompletionProof", "Lives"], "Compiled": ["Budget", "Completion", "Core"],
    "AuthorityProof": ["Authority"], "RoomProof": ["Room"],
}
# What the comparison with the traces needs. Check.lean reads `Prices` too, which is mostly a proof.
MODELS = ["Machine", "Budget", "Approval", "Completion", "Authority", "Room", "Lives"]
# The lines of the traces that are about each.
LINES = {"Budget": {"money", "money restarts", "room", "hiring", "prices"}, "Approval": {"calls", "calls restart", "runs", "alone"}, "Completion": {"goal"}, "Authority": {"walls", "worker", "gate"}}
TOO_LONG = 600

BUDGET_LIFE = "example : over 100 (run {} {} 100 {} (%s)) := by decide +kernel"
CALL = ".ask noon noon rules 10, .reply noon 10#64"
AGAIN = "(List.range %d).flatMap fun _ => [%s]"
ASKED = ".other [buy] [] [], .run 1 0 true false 60"
APPROVAL_LIFE = "example : broken [%s] := by decide +kernel"

# (what is broken, file, old, new, a life in which that goes wrong, whether the traces show it). `old` is there once.
LIE = "example : lies {} (%s) = true := by decide +kernel"
SENT_BACK = "turn 1 ++ [.finish 7, found 1 .failed 2, .looked 2 1]"
BROKEN = [
    ("a call begins without looking at today's money", "Budget", "!decide (r.daily < satAdd (today c s r now) x)", "true",
     BUDGET_LIFE % (AGAIN % (11, CALL)), True),
    ("what is set aside isn't looked at", "Budget", "!decide (r.daily < satAdd (today c s r now) x)", "!decide (r.daily < today c s r now)",
     BUDGET_LIFE % (AGAIN % (11, CALL)), True),
    ("sums begin again at nothing", "Machine", "if a + b < a then most else a + b", "a + b",
     BUDGET_LIFE % ("[.ask noon noon rules 2, .reply noon 2#64, .ask noon noon { rules with reserve := most } 200]"), True),
    ("a lost call is free", "Budget", "if free then 0#64 else s.reserved", "0#64",
     BUDGET_LIFE % (AGAIN % (11, ".ask noon noon rules 10, .fail noon false")), True),
    ("a stopped call is free", "Budget", "if s.asking then s.settle s.reserved else s", "if s.asking then s.settle 0#64 else s",
     BUDGET_LIFE % (AGAIN % (11, ".ask noon noon rules 10, .halt noon")), True),
    ("a crash forgets a running call", "Budget", "(.cut s.reserved)) s.time (.failed false)", "(.cut s.reserved)) s.time (.failed true)",
     BUDGET_LIFE % (AGAIN % (11, ".ask noon noon rules 10, .crash")), True),
    ("a call goes out before it is saved", "Budget", "{ mem := m, disk := m, held,", "{ mem := m, disk := w.disk, held,",
     BUDGET_LIFE % (AGAIN % (11, ".ask noon noon rules 10, .reply noon 10#64, .crash")), False),
    ("every call begins a new day", "Budget", "if c.counts s.day day then s else s.begins day", "s.begins day",
     f"example : ((run {{}} {{}} 100 {{}} [{CALL}]).bind fun w => (run {{}} {{}} 100 w ({AGAIN % (3, CALL)})).map fun v => (v.mem.day == w.mem.day, v.mem.epoch - w.mem.epoch)) = some (true, 3)"
     " := by decide +kernel", True),
    ("PB-1: a clock that was ahead gives every call a new day", "Budget", "if c.clock then now.sle day else now == day", "now == day",
     BUDGET_LIFE % (".ask (later 1) (later 1) rules 10 :: .reply (later 1) 10#64 :: " + AGAIN % (12, CALL)), True),
    ("PB-2: who is hired after midnight is yesterday's", "Budget", "if c.hire && !(dayOf now r.offset).sle s.day then", "if false then",
     BUDGET_LIFE % f"[{CALL}, .hire (later 1) (later 1) rules 1 80#64 80, .hire (later 1) (later 1) rules 2 80#64 80]", True),
    ("PB-3: whom an old allowance paid gives back to a new one", "Budget", "if c.resume then s.workers.map (fun w => { w with day := never }) else s.workers", "s.workers",
     BUDGET_LIFE % (f"[{CALL}, .hire noon noon rules 1 80#64 1, .resume noon true] ++ ({AGAIN % (8, CALL)}) ++ [.returned noon 1 1#64] ++ ({AGAIN % (7, CALL)})"), True),
    ("PB-4: a worker doesn't ask what is left for ever", "Budget", "(!c.total || !decide (r.total < satAdd (satAdd s.total limit) r.reserve))", "true",
     f"example : ((run {{}} {{}} 100 {{}} [{CALL}, .hire noon noon {{ rules with total := 50#64 }} 1 80#64 80]).map (·.realTotal)) = some 90 := by decide +kernel", True),
    ("what a call took isn't counted", "Budget", "spent := satAdd s.spent cost, total", "spent := s.spent, total",
     BUDGET_LIFE % (AGAIN % (11, CALL)), True),
    ("a worker's limit isn't set aside", "Budget", "spent := satAdd s.spent limit, total", "spent := s.spent, total",
     BUDGET_LIFE % "[.hire noon noon rules 1 60#64 60, .hire noon noon rules 2 60#64 60]".replace("[.hire", "[.drove noon 60#32, .hire", 1), True),
    ("a worker gives back twice", "Budget", "{ s with workers := s.workers.eraseP (·.n == n)\n               spent", "{ s with\n               spent",
     BUDGET_LIFE % ("[.drove noon 60#32, .hire noon noon rules 1 50#64 10, .returned noon 1 10#64, .returned noon 1 10#64] ++ " + AGAIN % (10, CALL)), True),
    ("a worker gives back to another day", "Budget", "if w.day = s.day then changed s.spent left else s.spent", "changed s.spent left",
     BUDGET_LIFE % ("[.drove noon 60#32, .hire noon noon rules 1 50#64 0] ++ (List.range 5).flatMap (fun _ => [.ask (later 1) (later 1) rules 10, .reply (later 1) 10#64]) ++ [.returned (later 1) 1 0#64]"
                    " ++ (List.range 6).flatMap (fun _ => [.ask (later 1) (later 1) rules 10, .reply (later 1) 10#64])"), True),

    ("a call beside the turn counts as approved", "Approval", "| _ => some (c, false)", "| _ => some (c, true)",
     APPROVAL_LIFE % ".other [] [buy] [], .run 1 0 true false 60", True),
    ("a yes never lapses", "Approval", "if now < u then some (c, true) else none", "some (c, true)",
     APPROVAL_LIFE % f"{ASKED}, .answer 1 true, .run 1 60 true false 60", True),
    ("a no is a yes", "Approval", "if yes then .allowed u else .done", ".allowed u",
     APPROVAL_LIFE % f"{ASKED}, .answer 1 false, .run 1 5 true false 60", True),
    ("a yes is for whatever waits", "Approval", "if c.n == n then { c with phase := if yes", "if true then { c with phase := if yes",
     APPROVAL_LIFE % ".other [buy, buy] [] [], .run 1 0 true false 60, .run 2 0 true false 60, .answer 1 true, .run 2 5 true false 60", True),
    ("numbers are given again", "Approval", "numbered := s.numbered + calls.length + aside.length", "numbered := s.numbered",
     APPROVAL_LIFE % ".other [] [buy] [], .other [] [look] [], .run 1 0 true false 60", True),
    ("a call begins before that is saved", "Approval", "some { w with mem := m, disk := m, runs }", "some { w with mem := m, runs }",
     APPROVAL_LIFE % f"{ASKED}, .answer 1 true, .save, .run 1 5 true false 60, .crash, .run 1 6 true false 60", False),
    ("what ran in a crash runs again", "Approval", "if c.say then .again c.n else .finished c.n", ".again c.n",
     APPROVAL_LIFE % ".other [buy] [] [], .run 1 0 false false 60, .crash, .run 1 1 false false 60", True),
    ("PA-1: one yes for as many looks as there are crashes", "Approval", "if looks && !(c.looks && allowed) then", "if looks then",
     APPROVAL_LIFE % ".other [look] [] [], .run 1 0 true true 60, .answer 1 true, .save, .run 1 5 true true 60, .crash, .run 1 6 true true 60", False),
    ("PA-2: words that a crash left can't be asked about", "Approval", "if s.aside.any (fun c => c.n == n && c.phase == .waiting) then", "if !s.calls.any (·.n == n) && s.aside.any (fun c => c.n == n && c.phase == .waiting) then",
     "example : ((run {} {} ([.other [tell, buy] [] [], .run 1 0 true false 60, .answer 1 true, .run 1 5 true false 60, .crash, .run 1 6 true false 60].map ((false, ·)))).map fun w => "
     "(ready w.mem 1 7).isSome) = some true := by decide +kernel", True),

    ("a failure is forgotten when the owner asks for more", "Completion", "wants := if now || o.goes_on then", "wants := if !now && o.goes_on then",
     LIE % f"{SENT_BACK} ++ [.required [5]] ++ [.wants [tests] 1 2 true, .finish 8, found 2 .passed 2, .looked 2 1]", True),
    ("a failure is forgotten when a worker had the work in between", "Completion", "wants := if now || o.goes_on then", "wants := if now then",
     LIE % f"{SENT_BACK} ++ [.workers true, .finish 7, .workers false] ++ turn 2 ++ [.finish 8, found 2 .passed 2, .looked 2 1]", True),
    ("a failure is taken back by another try", "Completion", "if w.failed.contains subject then .failed else if", "if false then .failed else if",
     LIE % f"{SENT_BACK} ++ [.finish 8, found 1 .passed 2, .looked 2 1]", True),
    ("what nobody could check counts as passed", "Completion", "| .unclear => if all = .failed then all else .unclear", "| .unclear => all",
     LIE % "turn 1 ++ [.finish 7, found 1 .unclear 2, .looked 2 1]", True),
    ("what nobody checked counts as passed", "Completion", "| .opened => if all = .failed ∨ all = .unclear then all else .stale", "| .opened => all",
     LIE % "turn 1 ++ [.finish 7, .looked 2 1]", True),
    ("what waits for the owner counts as passed", "Completion", "| .waits => if all = .verified then .waits else all", "| .waits => all",
     LIE % "turn 1 ++ [.finish 7, found 1 .waits 2, .looked 2 1]", True),
    ("one that fails is outvoted", "Completion", "| .failed => .failed", "| .failed => all",
     LIE % "turn 1 ++ [.finish 7, found 1 .failed 2, .looked 2 1]", True),
    ("what was found about other work counts", "Completion", "else if w.subject = subject then w.outcome", "else if true then w.outcome",
     LIE % "turn 1 ++ [.finish 7, found 1 .passed 2, .looked 3 1]", True),
    ("what has to hold may change under a verdict", "Completion", "else if policy ≠ g.policy then .stale", "else if false then .stale",
     LIE % "turn 1 ++ [.finish 7, found 1 .passed 2, .looked 2 3]", True),
    ("the checks of another turn count", "Completion", "if era = g.era then { g with wants := g.wants.map (Want.checked f) }", "if true then { g with wants := g.wants.map (Want.checked f) }",
     LIE % "turn 1 ++ [.finish 7, found 6 .passed 2, .looked 2 1]", True),
    ("nothing that has to hold is as good as all of it", "Completion", "if !g.wants.any (·.must) then .unasked", "if false then .unasked",
     LIE % "turn 1 [] ++ [.finish 7, .looked 2 1]", True),
    ("an agent is sent back for ever", "Completion", "v = .failed ∧ may ∧ returns < mostReturns", "v = .failed ∧ may",
     f"example : asks ((({{}} : World).step (.wants [tests] 1 1 false)).step (.begins 0)) ((List.range 9).flatMap fun n => [.finish 7, found 1 .failed (n + 2), .looked (n + 2) 1]) = 9 := by decide +kernel", True),
    ("work that keeps changing is looked at for ever", "Completion", "v = .stale ∧ same ∧ looks < mostLooks", "v = .stale ∧ same",
     f"example : asks ((({{}} : World).step (.wants [tests] 1 1 false)).step (.begins 0)) (.finish 7 :: (List.range 9).map fun n => .looked (n + 2) 1) = 9 := by decide +kernel", True),
    ("what workers did is outside of every goal", "Completion", "base := if o.goes_on then o.base else subject", "base := subject",
     "example : saw (turn 1 ++ [.workers true, .finish 7, .workers false] ++ turn 2 ++ [.finish 8, .looked 2 1]) = some ([(.opened, 0)], some .opened) := by decide +kernel", True),
    ("taking it as it is makes it verified", "Completion", "then { g with accepted := some why } else g", "then { g with accepted := some why, last := .verified } else g",
     "example : saw (turn 1 ++ [.finish 7, found 1 .unclear 2, .looked 2 1, .accepted 9]) = some ([(.unclear, 2)], some .verified) := by decide +kernel", True),

    ("a worker is held to its places and to nothing else", "Authority", "{ p with only := some given }", "{ only := some given }",
     "def one : Policy := { guarded := [[\"a\", \"b\"]] }\nexample : one.check (.write (some [\"a\", \"b\"])) = .deny ∧ (one.worker [[\"a\"]]).check (.write (some [\"a\", \"b\"])) = .allow := by decide +kernel", True),
    ("a worker is given what its agent doesn't have", "Authority", "given.all fun g => p.check (.write (some g)) ≠ .deny", "given.all fun _ => true",
     "def one : Policy := { only := some [[\"a\"]] }\nexample : one.gives [[\"b\"]] = true ∧ one.check (.write (some [\"b\"])) = .deny ∧ (one.worker [[\"b\"]]).check (.write (some [\"b\"])) = .allow := by decide +kernel", True),
    ("a yes opens a wall", "Authority", "| .deny => false)", "| .deny => yes)",
     "example : ({} : Policy).goes ⟨\"look\", [.read none], false⟩ true = true := by decide +kernel", True),
    ("a yes to a tool for good is one to all it does", "Authority", "| .action name => name == tool", "| .action _ => true",
     "example : ({ asks := [\"spend\"] } : Policy).goes ⟨\"buy\", [.action \"spend\"], true⟩ false = true := by decide +kernel", True),
    ("PM-1: what is put away takes off more tokens than it had", "Room", "bytes gone / 8", "bytes gone / 4",
     "example : ((({} : Harness.Room.Talk).life [.came ⟨800, 100⟩, .came ⟨10, 10⟩, .counted, .put_away [⟨800, 100⟩] [⟨10, 10⟩]]).map fun t => (t.taken, Harness.Room.tokens t.sent)) = some (0, 10) := by decide +kernel", False),
]


def fail(text):
    print(f"FAILED: {text}")
    sys.exit(1)


def lean_path():
    own = CACHE / f"lean-{VERSION}/bin/lean"
    lean = str(own) if own.exists() else shutil.which("lean")
    if not lean:
        fail(f"there is no Lean {VERSION}. proofs/get-tools.sh installs it")
    said = subprocess.run([lean, "--version"], capture_output=True, text=True).stdout
    if f"version {VERSION}" not in said:
        fail(f"Lean {VERSION} is needed, and this is: {said.strip()}")
    return lean


def lean(tool, build, *args, cwd=LEAN):
    """Whether it went well (None: it took too long), and what it said."""
    env = {**os.environ, "LEAN_PATH": f"{build}"}
    try:
        done = subprocess.run([tool, *map(str, args)], cwd=cwd, env=env, capture_output=True, text=True, timeout=TOO_LONG)
    except subprocess.TimeoutExpired:
        return None, f"no answer after {TOO_LONG} s"
    return done.returncode == 0, done.stdout + done.stderr


def compile_all(tool, build, source=LEAN, only=None, strict=True):
    """Compiles what is asked for after what it needs, two at a time. Returns what each said, if it failed or, if `strict`, warned."""
    left, done, wrong = dict(FILES) if only is None else {f: [d for d in FILES[f] if d in only] for f in only}, set(), {}
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        running = {}
        while left or running:
            for f in [f for f, needs in left.items() if all(n in done for n in needs)]:
                running[pool.submit(lean, tool, build, "-o", build / f"{f}.olean", f"{f}.lean", cwd=source)] = f
                del left[f]
            if not running:
                break
            for r in concurrent.futures.wait(running, return_when=concurrent.futures.FIRST_COMPLETED).done:
                f = running.pop(r)
                good, said = r.result()
                if good and not (strict and said.strip()):
                    done.add(f)
                else:
                    wrong[f] = (good, said)
    return wrong


def above(f):
    """All that this file needs."""
    return {g for n in FILES[f] for g in (n, *above(n))}


def proofs(tool):
    BUILD.mkdir(exist_ok=True)
    for old in BUILD.glob("*.olean"):
        old.unlink()
    found = {f.stem for f in LEAN.glob("*.lean")} - {"Audit", "Check"}
    if found != set(FILES):
        fail(f"these files aren't checked, or aren't there: {sorted(found ^ set(FILES))}")
    for f, (_, said) in compile_all(tool, BUILD).items():
        fail(f"lean/{f}.lean\n{said[:3000]}")
    good, said = lean(tool, BUILD, "Audit.lean")
    if not good:
        fail(f"lean/Audit.lean\n{said[:3000]}")
    rests = {(w := line.split())[0]: set(w[2:]) for line in said.splitlines()}
    says = {(w := line.split())[0]: w[1] for line in said.splitlines()}
    for name, on in rests.items():
        if on - ALLOWED:
            fail(f"{name} rests on {sorted(on - ALLOWED)}")
    count = sum(len(re.findall(r"^theorem ", f.read_text(), re.M)) for f in LEAN.glob("*.lean"))
    print(f"proofs: {len(FILES)} files, {count} theorems, none left open, and all rest on nothing but {', '.join(sorted(set().union(*rests.values())))}")
    return rests, says


def blood(folder, entry, out, *flags, **env):
    env = {**os.environ, "PATH": pinned.path(), **env}
    done = subprocess.run(["blood", "build", entry, *flags, "-o", str(out)], cwd=folder, env=env, capture_output=True, text=True)
    if done.returncode or not Path(out).exists():
        fail(f"{entry} doesn't build\n{(done.stdout + done.stderr)[-3000:]}")


def traces(tool):
    blood(HERE / "traces", "harness.traces.main", BUILD / "traces", "--dev")
    with open(BUILD / "traces.jsonl", "w") as out:
        if subprocess.run([BUILD / "traces"], stdout=out).returncode:
            fail("the traces ended early. `proofs/.build/traces` says why")
    good, said = lean(tool, BUILD, "--run", "Check.lean", BUILD / "traces.jsonl")
    if not good:
        fail(f"the core does something else than the model. Lines of proofs/.build/traces.jsonl, each a whole counterexample:\n{said[:6000]}")
    print("traces: the model does what the core does\n" + said.rstrip())
    return {m[1]: (int(m[2]), int(m[3])) for m in re.finditer(r"^  (.+?): (\d+) compared, (\d+) of them", said, re.M)}


def thinned(lines, most=12_000):
    """Some from everywhere, since a broken model has to be seen in what is compared anyway. All looks at the work, since
    a turn that was sent back three times is rare."""
    lines = list(lines)
    step = max(1, len(lines) // most)
    return [line for i, line in enumerate(lines) if i % step == 0 or '"looked"' in line]


def one_broken(tool, i):
    what, file, old, new, life, seen = BROKEN[i]
    with tempfile.TemporaryDirectory(dir=BUILD) as temp:
        source, build = Path(temp) / "lean", Path(temp) / "build"
        shutil.copytree(LEAN, source)
        build.mkdir()
        text = (source / f"{file}.lean").read_text()
        if text.count(old) != 1:
            return f"`{what}`: what it changes in {file}.lean is there {text.count(old)} times"
        (source / f"{file}.lean").write_text(text.replace(old, new))
        about = file if file in LINES else "Budget"
        side = [f for f in FILES if file in above(f) and f in ("Sums", "Prices", "BudgetProof", "Days", "TotalProof", "ApprovalProof", "Asking", "CompletionProof", "AuthorityProof", "RoomProof")]
        # Only what the change reaches is made again.
        reached = [f for f in [*MODELS, *side] if f == file or file in above(f)]
        for f in {*MODELS, "Sums", "Prices"} - set(reached):
            shutil.copy(BUILD / f"{f}.olean", build)
        wrong = compile_all(tool, build, source, reached, strict=False)
        if any(good is None for good, _ in wrong.values()):
            return f"`{what}`: no answer in time"
        if not wrong:
            return f"`{what}`: the proof still goes through"
        if set(wrong) & set(MODELS):
            return f"`{what}`: the model isn't sound Lean any more\n{wrong}"
        for f in {"Sums", "Prices"} & set(reached):
            shutil.copy(BUILD / f"{f}.olean", build)
        (source / "Life.lean").write_text(f"import Lives\nnamespace Harness.{about}\n{life}\n")
        good, said = lean(tool, build, "Life.lean", cwd=source)
        if not good:
            return f"`{what}`: its life isn't one in which that goes wrong\n{said[:1500]}"
        with open(BUILD / "traces.jsonl") as all_, open(Path(temp) / "traces.jsonl", "w") as some:
            some.writelines(thinned(line for line in all_ if line.split('"')[1] in LINES[about]))
        good, said = lean(tool, build, "--run", "Check.lean", Path(temp) / "traces.jsonl", cwd=source)
        # Only lines that differ count, and not that it didn't get as far as reading them.
        if good is None or not re.search(r"^\d+ of \d+ lines differ|^  .+: \d+ compared", said, re.M):
            return f"`{what}`: the traces weren't compared\n{said[-600:]}"
        if good == seen:
            return f"`{what}`: the traces {'don’t show it' if seen else 'show it, and the list says they can’t'}\n{said[-600:]}"
        return None


def broken(tool, only=None):
    """Breaks the models, in all ways or in those named."""
    chosen = [i for i, b in enumerate(BROKEN) if only is None or b[0] in only]
    missed = []
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        for i, wrong in zip(chosen, pool.map(lambda i: one_broken(tool, i), chosen)):
            what, *_, seen = BROKEN[i]
            if wrong:
                missed.append(wrong)
            else:
                print(f"  {what}: no proof, and a life that shows why{', and the traces differ' if seen else ''}")
    if missed:
        fail("\n".join(missed))
    print(f"broken: {len(chosen)} of {len(chosen)} noticed")


def code():
    with tempfile.TemporaryDirectory(dir=BUILD) as temp:
        catch = Path(temp) / "catch"
        catch.mkdir()
        # Without what Blood remembers of earlier builds, or else it only hands on what is new.
        blood(HERE.parent / "full", "harness.full.main", Path(temp) / "harness", "--release", "--opt", "z", "--lto", "full", "--db", str(Path(temp) / "store"),
              BLOOD_CC=str(HERE / "catch-clang"), CATCH=str(catch), BLOOD_OBJ_CACHE="0")
        made = subprocess.run([sys.executable, HERE / "ir2lean.py", catch], capture_output=True, text=True)
        if made.returncode:
            fail(f"ir2lean.py doesn't know something in the code there is now\n{made.stderr[-3000:]}")
        if made.stdout != (LEAN / "Core.lean").read_text():
            (BUILD / "Core.lean").write_text(made.stdout)
            fail("the compiled code isn't what lean/Core.lean says. What it is now is in proofs/.build/Core.lean: "
                 "put it there, and see whether Compiled.lean still holds")
    print("code: what Blood makes of `harness`, before small-clang, still does what lean/Core.lean says")


def main():
    asked = set(sys.argv[1:])
    if asked - {"--broken", "--code", "--all"}:
        sys.exit(__doc__)
    tool = lean_path()
    for name, part in [("", lambda: proofs(tool)), ("", lambda: traces(tool)), ("--broken", lambda: broken(tool)), ("--code", code)]:
        if not name or asked & {name, "--all"}:
            began = time.monotonic()
            part()
            print(f"  ({time.monotonic() - began:.0f} s)")


if __name__ == "__main__":
    main()
