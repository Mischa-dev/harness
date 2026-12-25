#!/usr/bin/env python3
"""Writes the made-up histories and their questions.

    make_cases.py --split SET [--seed N] [--out FOLDER] [--only ID]
                                         dev, held, final, second_dev or second_final
    make_cases.py --lock [SET]           freeze a set as it is made now, `held` if none is named.
                                         Changing it later makes every score from before worthless

The same seed gives the same bytes. One file for each case, and `examples.json` with answers written
by hand that the checks are tested with. That file is not for whoever answers the questions.
"""
import argparse, hashlib, importlib, json, os, tempfile

import casekit

SEED = 1
LOCK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "held.lock")
LOCKS = {"held": LOCK, **{s: os.path.join(os.path.dirname(LOCK), s + ".lock") for s in ("final", "second_dev", "second_final")}}
SPLITS = ["dev", *LOCKS]


def make(split, seed=SEED, only=None):
    """Yields (case, hidden). `hidden` has the example answers and which events were scripted."""
    module = importlib.import_module(split + "_cases")
    for scenario, owner in zip(module.ALL, module.OWNERS, strict=True):
        case, hidden = scenario(seed)
        case["owner"] = owner
        for probe in case["probes"]:
            probe["owner"] = owner
        if only in (None, case["id"]):
            yield case, hidden


def write(split, folder, seed=SEED, only=None):
    """-> {file name: sha256}"""
    os.makedirs(folder, exist_ok=True)
    sums, examples = {}, {}
    for case, hidden in make(split, seed, only):
        path = os.path.join(folder, case["id"] + ".json")
        casekit.write(case, path)
        examples.update(hidden["examples"])
        with open(path, "rb") as f:
            sums[case["id"] + ".json"] = hashlib.sha256(f.read()).hexdigest()
    with open(os.path.join(folder, "examples.json"), "w", encoding="utf-8") as f:
        json.dump(examples, f, ensure_ascii=False, indent=1)
    return sums


def together(sums):
    """One sha256 for the whole set."""
    return hashlib.sha256("".join(f"{s}  {n}\n" for n, s in sorted(sums.items())).encode()).hexdigest()


def lock(split="held"):
    with tempfile.TemporaryDirectory() as folder:
        sums = write(split, folder)
    cases = [c for c, _ in make(split)]
    with open(LOCKS[split], "w", encoding="utf-8") as f:
        json.dump({"split": split, "seed": SEED, "cases": len(cases), "questions": sum(len(c["probes"]) for c in cases), "sha256": together(sums), "files": sums}, f, indent=1)
        f.write("\n")
    return together(sums)


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--split", choices=SPLITS)
    a.add_argument("--lock", nargs="?", const="held", choices=list(LOCKS))
    a.add_argument("--seed", type=int, default=SEED)
    a.add_argument("--out", help="default: cases/SPLIT beside this program, which git ignores")
    a.add_argument("--only", metavar="ID")
    o = a.parse_args()
    if o.lock:
        return print(lock(o.lock))
    if not o.split:
        a.error("--split is needed")
    out = o.out or os.path.join(os.path.dirname(os.path.abspath(__file__)), "cases", o.split)
    for name, sum in write(o.split, out, o.seed, o.only).items():
        print(sum, os.path.join(out, name))


if __name__ == "__main__":
    main()
