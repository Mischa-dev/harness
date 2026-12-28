"""The gate has to notice when less is held than is said. Each of these breaks a copy of the list, or what it was held against.

    python3 proofs/test_assure.py
"""
import copy
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import assure

LEDGER = json.loads((HERE / "ledger.json").read_text())
CI = "\n".join(f.read_text() for f in assure.CI)


def of(ledger, id):
    return next(c for c in ledger["claims"] if c["id"] == id)


def changed(how):
    ledger = copy.deepcopy(LEDGER)
    how(ledger)
    return ledger


def outcome(ledger):
    """What `blood test --json` would say if everything went well."""
    out = []
    for id, x in assure.all_checks(ledger):
        kind, _, rest = x.partition(":")
        if kind in ("test", "search"):
            n = of(ledger, id).get("searched", {}).get(rest.split(":", 1)[1], {}) if kind == "search" else {}
            far = f"{n['depth']} deep" if n.get("depth") else "all there are"
            out.append({"name": f"harness.x.y_tests.{rest.split(':', 1)[1]}", "refusal": None,
                        "observation": {"stop": "Complete", "ran": 1, "stderr": "".join(f"a.blood:1:1: search: {s} states, {far}\n" for s in n.get("states", []))}})
    return {"choices": out, "refusals": []}


def lean_says(ledger):
    says = {x[5:]: "0" for _, x in assure.all_checks(ledger) if x.startswith("lean:")}
    says.update({k: v for c in ledger["claims"] for k, v in c.get("statements", {}).items()})
    return {k: {"propext"} for k in says}, says, {x[7:]: (9, 9) for _, x in assure.all_checks(ledger) if x.startswith("traces:")}


def noticed(wrong, words):
    assert any(words in w for w in wrong), f"nobody says {words!r}, but {wrong[:3]}"


def test_the_list_as_it_is_is_sound():
    assert assure.sound(LEDGER) == []
    assert assure.there(LEDGER) == []
    assert assure.tested(LEDGER, outcome(LEDGER)) == []
    assert assure.proven(LEDGER, *lean_says(LEDGER)) == []
    assert assure.compared(LEDGER, LEDGER, "then") == ([], [])


def test_a_claim_says_all_that_it_has_to():
    noticed(assure.sound(changed(lambda l: of(l, "B-DAY").pop("limits"))), "doesn't say: limits")
    noticed(assure.sound(changed(lambda l: of(l, "B-DAY").update(checks=["test:core:x"]))), "no check of that kind")
    noticed(assure.sound(changed(lambda l: of(l, "B-DAY")["assumes"].append("luck"))), "nothing says what that is")
    noticed(assure.sound(changed(lambda l: l["claims"].append(l["claims"][0]))), "there twice")
    noticed(assure.sound(changed(lambda l: of(l, "W-LEASE").update(next=""))), "isn't covered")
    noticed(assure.sound(changed(lambda l: l.update(claims=[c for c in l["claims"] if c["subsystem"] != "git"]))), "nothing is said about Git")


def test_what_isnt_there_is_noticed():
    noticed(assure.there(changed(lambda l: of(l, "L-TORN")["checks"].append("test:store:nobody wrote this one"))), "has no test")
    noticed(assure.there(changed(lambda l: of(l, "B-DAY")["controls"].append("model:nobody breaks this"))), "nothing breaks it as said")
    noticed(assure.there(changed(lambda l: of(l, "B-DAY")["controls"].append("ci:python3 nobody/runs.py"))), "CI doesn't run this way to break it")
    noticed(assure.there(changed(lambda l: of(l, "B-DAY")["controls"].append("ci:python3 packs/protocols/controls.py"))), "isn't among the sources")
    noticed(assure.there(changed(lambda l: of(l, "B-DAY")["sources"].append("core/gone.blood"))), "there is no core/gone.blood")
    noticed(assure.there(changed(lambda l: [c.update(controls=[]) for c in l["claims"]])), "nothing that is claimed names this")


def test_a_command_that_ci_doesnt_mind_isnt_run():
    line = "      - run: python3 proof/test.py\n"
    assert line in CI
    less = {
        "a comment": f"      # - run: python3 proof/test.py\n", "gone": "", "something else": line.replace("proof/test.py", "proof/test.py --quick"),
        "may fail": line.replace("\n", " || true\n"), "may fail, at the end": line.replace("\n", "; true\n"), "nobody waits": line.replace("\n", " &\n"), "a pipe": line.replace("\n", " | tail\n"),
        "goes on": line + "        continue-on-error: true\n", "at times": line + "        if: github.actor == 'nobody'\n", "never": line.replace("- run:", "- if: false\n        run:"),
        "not the last": line.replace("python3 proof/test.py", "|\n          python3 proof/test.py && echo fine\n          echo done"),
        "after the end": line.replace("python3 proof/test.py", "|\n          exit 0\n          python3 proof/test.py"),
    }
    for how, instead in less.items():
        assert any("CI doesn't run `python3 proof/test.py`" in w for w in assure.there(LEDGER, ci=CI.replace(line, instead))), how
    # The same for each of a list counts if the first that fails ends it.
    for instead, runs in {"for p in proof other; do python3 $p/test.py || exit 1; done": True, "for p in proof; do echo $p && python3 $p/test.py || exit 1; done": True, "for p in proof; do python3 $p/test.py; done": False,
                          "for p in proof; do python3 $p/test.py || true; done": False, "for p in proof; do python3 $p/test.py & echo || exit 1; done": False, "for p in other; do python3 $p/test.py || exit 1; done": False}.items():
        assert any("CI doesn't run `python3 proof/test.py`" in w for w in assure.there(LEDGER, ci=CI.replace(line, f"      - run: {instead}\n"))) != runs, instead
    # Whichever job it is in.
    name = re.findall(r"^  [\w-]+:\n", CI[:CI.index(line)], re.M)[-1]
    job = CI.replace(name, name + "    if: false\n", 1)
    assert job != CI
    noticed(assure.there(LEDGER, ci=job), "CI doesn't run `python3 proof/test.py`")
    noticed(assure.there(LEDGER, ci=CI.replace("  pull_request:\n", "", 1)), "CI doesn't run `python3 proof/test.py`")
    noticed(assure.there(LEDGER, ci=CI.replace("- run: blood test --timeout=300", "- run: blood test core --timeout=300")), "every claim rests on")
    for same in (line + "        continue-on-error: false\n", line.replace("python3", "|\n          python3"), line.replace("run:", "name: It is held\n        run:"), line.replace("\n", " || exit 1\n")):
        assert assure.there(LEDGER, ci=CI.replace(line, same)) == [], same


def test_a_test_that_was_emptied_is_noticed():
    name = "walls:walled actions need approval"
    with tempfile.TemporaryDirectory() as temp:
        # One claim is about what is beside this folder.
        root = Path(temp) / "blood"
        root.mkdir()
        (Path(temp) / "agent-bench").symlink_to(assure.ROOT.parent / "agent-bench")
        for f in assure.ROOT.iterdir():
            if f.name not in ("walls", "proof"):
                (root / f.name).symlink_to(f)
        for f in ("walls", "proof"):
            shutil.copytree(assure.ROOT / f, root / f, symlinks=True)
        assert assure.there(LEDGER, root) == [], assure.there(LEDGER, root)[:3]
        file = next(f for f in assure.files_of("walls", root) if f'test "{name[6:]}"' in f.read_text())
        text = file.read_text()
        start = text.index(f'test "{name[6:]}"')
        end = text.index("\n}\n", start)
        file.write_text(text[:start] + "// A word about it.\n" + text[start:])
        assert assure.there(LEDGER, root) == [], "a comment changes nothing"
        file.write_text(text[:start] + f'test "{name[6:]}" {{\n    assert true' + text[end:])
        noticed(assure.there(LEDGER, root), f"this test isn't what it was: {name}")
        now = assure.bodies("walls", root)[name[6:]]
        file.write_text(text)
        # With its new number it is still less, and that needs a word.
        less = changed(lambda l: l["tests"].update({name: now}))
        noticed(assure.compared(LEDGER, less, "then")[0], f"fewer things are asserted in test:{name}")
        program = root / "proof/test.py"
        program.write_text(program.read_text().replace("assert ", "bool ", 1).replace("bool ", "", 1))
        noticed(assure.there(LEDGER, root), "proof/test.py asserts")
        # One more has to be written down, or that one can go again.
        program.write_text((assure.ROOT / "proof/test.py").read_text() + "\nassert True\n")
        noticed(assure.there(LEDGER, root), "proof/test.py asserts")
    # What a test calls is part of it.
    with tempfile.TemporaryDirectory() as temp:
        file = Path(temp) / "a/b_tests.blood"
        file.parent.mkdir()
        file.write_text('fn all(n: u64) {\n    assert n > 0\n}\n\ntest "one" {\n    all(1)\n}\n\ntest "two" {\n    assert true\n}\n')
        before = assure.bodies("a", Path(temp))
        file.write_text(file.read_text().replace("n > 0", "true"))
        after = assure.bodies("a", Path(temp))
        assert before["one"] != after["one"] and before["two"] == after["two"], (before, after)


def test_a_theorem_that_is_gone_or_says_less_is_noticed():
    rests, says, kinds = lean_says(LEDGER)
    noticed(assure.proven(LEDGER, {k: v for k, v in rests.items() if k != "Harness.Budget.kept"}, says, kinds), "no theorem Harness.Budget.kept")
    noticed(assure.proven(LEDGER, rests, {**says, "Harness.Budget.kept": "1"}, kinds), "says something else")
    noticed(assure.proven(LEDGER, {**rests, "Harness.Budget.kept": {"propext", "sorryAx"}}, says, kinds), "rests on sorryAx")
    noticed(assure.proven(LEDGER, {**rests, "Harness.anything": {"DECLARED"}}, says, kinds), "rests on DECLARED")
    noticed(assure.proven(LEDGER, rests, says, {**kinds, "goal": (9, 0)}), "nothing happens in the traces of `goal`")


def test_a_search_that_was_cut_off_or_saw_less_is_noticed():
    def of_core(change):
        seen = outcome(LEDGER)
        for x in seen["choices"]:
            if x["name"].endswith(".every order of events within reach keeps every promise"):
                change(x["observation"])
        return assure.tested(LEDGER, seen)
    n = of(LEDGER, "S-ORDERS")["searched"]["every order of events within reach keeps every promise"]
    one = f"search: {n['states'][0]} states, {n['depth']} deep"
    noticed(of_core(lambda o: o.update(stderr=o["stderr"].replace(one, f"search: {n['states'][0] - 1} states, {n['depth']} deep"))), "it is said that there are")
    noticed(of_core(lambda o: o.update(stderr=o["stderr"].replace(f"{n['depth']} deep", f"{n['depth'] - 1} deep"))), "it is said that it goes")
    noticed(of_core(lambda o: o.update(stderr="")), "doesn't say how far")
    noticed(of_core(lambda o: o.update(stop="Timeout")), "ended with Timeout")
    noticed(of_core(lambda o: o.update(ran=0)), "ended with")


def test_a_test_that_didnt_run_is_noticed():
    seen = outcome(LEDGER)
    noticed(assure.tested(LEDGER, {**seen, "choices": seen["choices"][1:]}), "didn't run")
    seen["choices"].append({"name": "harness.x.y_tests.one that nobody names", "refusal": None, "observation": {"stop": "Failure", "ran": 1}})
    noticed(assure.tested(LEDGER, seen), "one that nobody names ended with Failure")
    seen["choices"][0].update(refusal={"why": "doesn't compile"}, observation=None)
    noticed(assure.tested(LEDGER, seen), "was refused")
    noticed(assure.tested(LEDGER, {**seen, "refusals": ["core"]}), "refused: core")


def test_less_than_before_needs_a_word():
    def against(how): return assure.compared(LEDGER, changed(how), "then")
    noticed(against(lambda l: l["claims"].pop(0))[0], "isn't any more")
    assert against(lambda l: (l["gone"].append({"id": l["claims"][0]["id"], "why": "it is part of another"}), l["claims"].pop(0)))[0] == []
    weaker = {
        "is now `tests`": lambda c: c.update(method="tests"),
        "assumes machine": lambda c: c["assumes"].append("machine"),
        "without model:every call begins a new day": lambda c: c["controls"].remove("model:every call begins a new day"),
        "without traces:money": lambda c: c["checks"].remove("traces:money"),
        "it says something else": lambda c: c.update(claim="Nothing much."),
        "or a definition under it does": lambda c: c["statements"].update({"Harness.Budget.one_a_day": "1"}),
        "its `limits` is another": lambda c: c.update(limits=""),
        "its `about` is another": lambda c: c.update(about="the program"),
        "without core/next.blood": lambda c: c["sources"].remove("core/next.blood"),
    }
    for words, how in weaker.items():
        noticed(against(lambda l: how(of(l, "B-ALLOWANCE")))[0], words)
        assert against(lambda l: (how(of(l, "B-ALLOWANCE")), of(l, "B-ALLOWANCE").update(eased="this is why")))[0] == []
    n = copy.deepcopy(LEDGER)
    for v in of(n, "S-ORDERS")["searched"].values(): v["states"][0] -= 1
    noticed(assure.compared(LEDGER, n, "then")[0], "fewer states or steps")
    # One word is good for one time.
    once = changed(lambda l: of(l, "B-ALLOWANCE").update(eased="this is why"))
    noticed(assure.compared(once, changed(lambda l: of(l, "B-ALLOWANCE").update(eased="this is why", method="tests")), "then")[0], "isn't what it was")
    # What is assumed is part of what is claimed.
    def says(l, **more): l["assumptions"].update(saved="Nothing ever goes wrong."); l.update(more)
    noticed(against(says)[0], "what `saved` assumes is something else")
    assert against(lambda l: says(l, reworded={**l["reworded"], "saved": "this is why"}))[0] == []
    once = changed(lambda l: l["reworded"].update(saved="this is why"))
    noticed(assure.compared(once, changed(lambda l: says(l, reworded=once["reworded"])), "then")[0], "what `saved` assumes")
    noticed(against(lambda l: l["found"].pop(0))[0], "is without all of it now")
    noticed(against(lambda l: l["found"][0]["checks"].pop(0))[0], "was found then and mended")
    noticed(against(lambda l: l["programs"].update({"full/e2e.py": 3}))[0], "fewer things are asserted in full/e2e.py")
    assert any("stronger" in x for x in against(lambda l: of(l, "B-ALLOWANCE")["controls"].append("core:x"))[1])


def test_a_file_that_changed_is_noticed():
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        for f in {f for c in LEDGER["claims"] if c["controls"] or "code" in c["checks"] for f in assure.about(c)}:
            to = root / f.relative_to(assure.ROOT)
            to.parent.mkdir(parents=True, exist_ok=True)
            to.write_bytes(f.read_bytes())
        evidence = assure.held(LEDGER, root)
        assert assure.stale(LEDGER, evidence, root) == {}
        file = root / "core/next.blood"
        text = file.read_text()
        file.write_text("// A word about it.\n\n" + text)
        assert assure.stale(LEDGER, evidence, root) == {}, "a comment changes nothing"
        file.write_text(text.replace("{", "{ let nothing = 0", 1))
        assert "core/next.blood" in assure.stale(LEDGER, evidence, root)["B-DAY"]
        file.write_text(text)
        (root / "core/more.blood").write_text("fn more() {}\n")
        assert "core/more.blood" in assure.stale(LEDGER, evidence, root)["B-DAY"], "a new file counts too"
        (root / "core/more.blood").unlink()
        assert "B-DAY" in assure.stale(changed(lambda l: of(l, "B-DAY")["controls"].pop()), evidence, root)
        assert "B-DAY" in assure.stale(LEDGER, {}, root), "nothing was ever held against everything"
        assert "B-DAY" in assure.stale({**LEDGER, "lean": "5"}, evidence, root)


if __name__ == "__main__":
    tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_")]
    for name, test in tests:
        test()
    print(f"the gate: {len(tests)} of {len(tests)} kinds of breakage are noticed")
