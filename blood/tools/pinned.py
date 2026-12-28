"""Which Blood a tree is built with: the version its own tools/get-blood.sh names, whichever one the machine has as its own.

So the two frozen references stay on the compiler they were made with, after this tree went on to a newer one."""
import os, pathlib, re, subprocess
HERE = pathlib.Path(__file__).resolve().parent.parent

def version(tree=HERE): return re.search(r"^version=(\S+)", (pathlib.Path(tree) / "tools/get-blood.sh").read_text(), re.M)[1]

def home(tree=HERE):
    """Where that version is. If the machine doesn't have it, the tree's own script gets it, into bin/compilers and not over anybody's own."""
    own = HERE / "bin/compilers"
    for at in (pathlib.Path.home(), own):
        if (at / f".blood/toolchains/v{version(tree)}/blood").exists(): return at / f".blood/toolchains/v{version(tree)}"
    if pathlib.Path(tree).resolve() == HERE: raise SystemExit(f"Blood {version(tree)} isn't here yet. tools/get-blood.sh gets it.")
    own.mkdir(parents=True, exist_ok=True)
    subprocess.run(["sh", str(pathlib.Path(tree) / "tools/get-blood.sh")], check=True, stdout=subprocess.DEVNULL, env={**os.environ, "HOME": str(own)})
    return own / f".blood/toolchains/v{version(tree)}"

def fetched(tree):
    """Gets what another tree needs besides its compiler, once. Then it can be built. -> the PATH for that"""
    p = path(tree); subprocess.run(["blood", "pkg", "fetch"], cwd=tree, check=True, stdout=subprocess.DEVNULL, env={**os.environ, "PATH": p}); return p

def path(tree=HERE): return f"{home(tree)}:{os.environ['PATH']}"
