#!/usr/bin/env python3
"""Writes the made-up histories and their questions.

    make_cases.py --split dev|held [--seed N] [--out FOLDER] [--only ID]

The same seed gives the same bytes. One file for each case, and `examples.json` with answers written
by hand that the checks are tested with. That file is not for whoever answers the questions.
"""
import argparse, hashlib, importlib, json, os

import casekit

SEED = 1


def make(split, seed=SEED, only=None):
    """Yields (case, hidden). `hidden` has the example answers and which events were scripted."""
    for scenario in importlib.import_module(split + "_cases").ALL:
        case, hidden = scenario(seed)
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


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--split", choices=["dev", "held"], required=True)
    a.add_argument("--seed", type=int, default=SEED)
    a.add_argument("--out", help="default: cases/SPLIT beside this program, which git ignores")
    a.add_argument("--only", metavar="ID")
    o = a.parse_args()
    out = o.out or os.path.join(os.path.dirname(os.path.abspath(__file__)), "cases", o.split)
    for name, sum in write(o.split, out, o.seed, o.only).items():
        print(sum, os.path.join(out, name))


if __name__ == "__main__":
    main()
