"""The families. Each is a function of a seed and a level, and nothing else decides what a task is."""
import importlib.util, os, pathlib
from ..world import dice
from . import building, looking, acting

FAMILIES = {f.__name__: f for f in (building.finish, building.repair, building.across, acting.resume, acting.change, acting.promises, acting.orders, looking.lookup, looking.recall, looking.sources, looking.partial, looking.split)}


def more(folder):
    """Families by somebody else, for a held-out set that its author keeps closed: every `*.py` there has a dict `FAMILIES`."""
    for p in sorted(pathlib.Path(folder).glob("*.py")):
        spec = importlib.util.spec_from_file_location("agentbench_more_" + p.stem, p); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        for name, f in m.FAMILIES.items():
            if name in FAMILIES: raise SystemExit(f"{p}: there is a family {name} already")
            FAMILIES[name] = f


def make(family, seed, level=2):
    t = FAMILIES[family](dice(family, seed), level); t.family, t.seed, t.level = family, seed, level
    return t
