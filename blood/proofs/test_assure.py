"""The gate has to notice when less is held than is said. Each of these breaks a copy of the list, or what it was held against.

    python3 proofs/test_assure.py
"""
import copy
import json
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import assure

LEDGER = json.loads((HERE / "ledger.json").read_text())
CI = "".join(f.read_text() for f in assure.CI)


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
    noticed(assure.sound(changed(lambda l: of(l, "G-ALL").update(next=""))), "isn't covered")
    noticed(assure.sound(changed(lambda l: l.update(claims=[c for c in l["claims"] if c["subsystem"] != "git"]))), "nothing is said about Git")


def test_what_isnt_there_is_noticed():
    noticed(assure.there(changed(lambda l: of(l, "L-TORN")["checks"].append("test:store:nobody wrote this one"))), "has no test")
    noticed(assure.there(changed(lambda l: of(l, "B-DAY")["controls"].append("model:nobody breaks this"))), "nothing breaks it as said")
    noticed(assure.there(changed(lambda l: of(l, "B-DAY")["sources"].append("core/gone.blood"))), "there is no core/gone.blood")
    noticed(assure.there(changed(lambda l: [c.update(controls=[]) for c in l["claims"]])), "nothing that is claimed names this")
    noticed(assure.there(LEDGER, ci=CI.replace("python3 full/e2e.py", "true")), "CI doesn't run")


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
    }
    for words, how in weaker.items():
        noticed(against(lambda l: how(of(l, "B-ALLOWANCE")))[0], words)
        assert against(lambda l: (how(of(l, "B-ALLOWANCE")), of(l, "B-ALLOWANCE").update(eased="this is why")))[0] == []
    n = copy.deepcopy(LEDGER)
    for v in of(n, "S-ORDERS")["searched"].values(): v["states"][0] -= 1
    noticed(assure.compared(LEDGER, n, "then")[0], "fewer states or steps")
    # One word is good for one time.
    once = changed(lambda l: of(l, "B-ALLOWANCE").update(eased="this is why"))
    noticed(assure.compared(once, changed(lambda l: of(l, "B-ALLOWANCE").update(eased="this is why", method="tests")), "then")[0], "is less than")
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
