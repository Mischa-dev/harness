#!/usr/bin/env python3
"""Makes an archive of each profile, with its checksum and the licences of what is in it. It publishes nothing.

    archive.py [NAME ...] [--bin bin/small] [--out dist] [--platform linux-x86_64]
    archive.py [NAME ...] --build      builds the programs first, in a new copy of what Git has here, which `make archives` does
    archive.py NAME --folder PATH      the same files in a folder that isn't there yet, for Nix and others who pack them themselves

From the same programs and the same source it makes the same bytes. `make archives` builds the programs first."""
import argparse, fnmatch, glob, gzip, hashlib, io, json, os, platform, re, shutil, subprocess, sys, tarfile, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); sys.path[:0] = [HERE, ROOT + "/tools"]; sys.dont_write_bytecode = True
import pinned
from profiles import Profile, Wrong, names
# What is only for whoever works on the packs. And what is sealed is never opened, wherever it lies.
NOT = ("tests", "__pycache__", "test*.py", "measure.py", "pretend_*.py", "stand_in.py", "standins.py", "controls.py", "compare.py", "die.py", "PLAN.md", "*.pyc", ".blood",
       "*final*", "parity.md", "versus.md", "vision.md", "evidence.md", "budget-proposal.md", "journal.md", "experiments.md")
WHEN = int(os.environ.get("SOURCE_DATE_EPOCH", 315532800))       # 1980. With 0, tar complains about old times.
BLOOD = os.environ.get("BLOOD_HOME") or str(pinned.home())

LICENCES = """# Licences

## The harness

Everything here but what is named below was written for this repository. **It has no licence file yet.** Until its owner puts one there, you may not pass this archive on.

## In the programs

The programs in `bin/` are compiled with Blood {blood}. Pieces of its runtime and its standard library are in each of them.

| What | Licence | Its words |
| --- | --- | --- |
| Blood's runtime, `std`, and its packages `time` and `verify` | MIT | [licenses/blood.txt](licenses/blood.txt) |
| What Blood itself took from others | MIT, BSD, Apache 2.0 and others | [licenses/blood-others.md](licenses/blood-others.md). It names more than is in here, as only what is used is compiled |
| Tables of Unicode | Unicode License V3 | [licenses/unicode.txt](licenses/unicode.txt) |

## Used, and not in here

These come with your system, if you have them: glibc (LGPL 2.1), OpenSSL 3 (Apache 2.0), bubblewrap (LGPL 2.0), curl (curl), poppler (GPL 2 or 3), Python (PSF), ffmpeg (LGPL or GPL), git (GPL 2).
The packs in `packs/` and `checks/` use Python's own library and no other.
"""

def left_out(path): return any(fnmatch.fnmatch(part, n) for part in path.split("/") for n in NOT)

def files_of(p, bins):
    """Path in the archive -> bytes and whether it can be run."""
    out = {}
    def one(to, path): out[to] = (open(path, "rb").read(), bool(os.stat(path).st_mode & 0o100))
    def all_of(to, path):
        if os.path.islink(path): raise Wrong(f"{path} is a link, and an archive has none.")
        if not os.path.isdir(path): return one(to, path)
        for e in sorted(os.listdir(path)):
            if not left_out(e): all_of(f"{to}/{e}", f"{path}/{e}")
    for n in p.programs:
        if not os.path.exists(f"{bins}/{n}"): raise Wrong(f"{bins}/{n} isn't built. First: make small OUT={os.path.relpath(bins)}")
        all_of("bin/" + n, f"{bins}/{n}")
    for t in p.takes:
        found = [f for f in sorted(glob.glob(f"{ROOT}/{t}")) if not left_out(os.path.relpath(f, ROOT))]
        if not found: raise Wrong(f"profiles/{p.name} takes {t}, and there is nothing of that name.")
        for f in found: all_of(os.path.relpath(f, ROOT), f)
    if p.steps:
        one("profile", ROOT + "/profile"); one("profiles/profiles.py", HERE + "/profiles.py")
        for n in family(p.name): one("profiles/" + n, f"{HERE}/{n}")
        if os.path.exists(HERE + "/costs.json"): one("profiles/costs.json", HERE + "/costs.json")
    one("install.sh", HERE + "/install.sh")
    for to, src in (("blood.txt", "LICENSE"), ("blood-others.md", "THIRD-PARTY-NOTICES.md"), ("unicode.txt", "UNICODE-LICENSE.txt")): one("licenses/" + to, f"{BLOOD}/{src}"); out["licenses/" + to] = (out["licenses/" + to][0], False)
    out["LICENCES.md"] = (LICENCES.format(blood=re.search(r"version=(\S+)", open(ROOT + "/tools/get-blood.sh").read())[1]).encode(), False)
    out["NEEDS"] = (needs(p, out).encode(), False)
    return out

def family(name):
    """A profile and those that it is made of."""
    with_ = [w for l in open(f"{HERE}/{name}") if l.startswith("with ") for w in l.split()[1:]]; return sorted({name, *(n for w in with_ for n in family(w))})

def needs(p, files):
    """For the script that installs it, which has no Python."""
    found = {tuple(map(int, m.split(b"."))) for path, (b, _) in files.items() if b[:4] == b"\x7fELF" for m in re.findall(rb"\0GLIBC_(2\.\d+)(?=[\0.])", b)}
    lines = [f"glibc {'.'.join(map(str, max(found)))}"] if found else []
    # Whether the programs of before can still read what these write.
    lines += ["store " + re.search(r"(?m)^pub const FORMAT: u32 = (\d+)$", open(ROOT + "/store/store.blood").read())[1]]
    more = [["python3.11", "python3", "the packs"]] if p.steps else []
    return "\n".join(lines + [f"wants {' '.join(w)}" for w in p.wants + more]) + "\n"

def whole(p, bins, target, version):
    """All of its files, with the list of them, and a number that no other build has."""
    files = files_of(p, bins)
    sums = lambda: "".join(f"{hashlib.sha256(files[f][0]).hexdigest()}  {f}\n" for f in sorted(files))
    build = hashlib.sha256(sums().encode()).hexdigest()[:12]; files["VERSION"] = (f"harness-{p.name} {version} {target} {build}\n".encode(), False); files["FILES"] = (sums().encode(), False)
    return files

def build(target):
    """Builds in a copy that never built anything. Blood keeps what it did in `.blood`, and with another past the same source gives
    other bytes. The folder's name doesn't matter."""
    if target not in ("linux-x86_64", "linux-arm64"): raise Wrong(f"Nothing here builds for {target}.")
    with tempfile.TemporaryDirectory(prefix="harness-build-") as t:
        for f in subprocess.run(["git", "-C", ROOT, "ls-files", "-z"], capture_output=True, check=True, text=True).stdout.split("\0"):
            if f and os.path.isfile(f"{ROOT}/{f}") and not fnmatch.fnmatch(f, "*final*"): os.makedirs(os.path.dirname(f"{t}/{f}"), exist_ok=True); shutil.copy(f"{ROOT}/{f}", f"{t}/{f}")
        env = {k: v for k, v in os.environ.items() if k not in ("MAKEFLAGS", "MAKELEVEL", "MFLAGS", "OUT", "FLAGS", "BLOOD_CC")}; here = "linux-" + {"aarch64": "arm64"}.get(platform.machine(), platform.machine())
        subprocess.run(["blood", "pkg", "fetch"], cwd=t, env=env, check=True)
        subprocess.run(["make", *(["small", "OUT=bin/made"] if target == here else ["arm64"])], cwd=t, env=env, check=True)
        to = f"{ROOT}/bin/{'small' if target == here else 'arm64'}"; shutil.rmtree(to, ignore_errors=True); shutil.copytree(f"{t}/bin/{'made' if target == here else 'arm64'}", to, symlinks=True); return to

def folder(files, at):
    for f, (b, runs) in files.items():
        os.makedirs(os.path.dirname(f"{at}/{f}"), exist_ok=True)
        with open(f"{at}/{f}", "xb") as o: o.write(b)
        os.chmod(f"{at}/{f}", 0o755 if runs else 0o644)

def write(p, files, target, version, out):
    top = f"harness-{p.name}-{version}-{target}"; raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.USTAR_FORMAT) as t:
        folders = sorted({"/".join(f.split("/")[:n]) for f in files for n in range(1, len(f.split("/")))})
        for f in [""] + folders: i = tarfile.TarInfo(top + "/" * bool(f) + f); i.type, i.mode, i.mtime = tarfile.DIRTYPE, 0o755, WHEN; t.addfile(i)
        for f in sorted(files): b, runs = files[f]; i = tarfile.TarInfo(f"{top}/{f}"); i.size, i.mode, i.mtime = len(b), 0o755 if runs else 0o644, WHEN; t.addfile(i, io.BytesIO(b))
    small = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", compresslevel=9, fileobj=small, mtime=0) as g: g.write(raw.getvalue())
    os.makedirs(out, exist_ok=True); path = f"{out}/{top}.tar.gz"
    with open(path + ".new", "wb") as f: f.write(small.getvalue())
    os.replace(path + ".new", path)
    ours = sum(len(b) for f, (b, _) in files.items() if f.startswith("bin/") and not f.startswith("bin/sdk/")); every = sum(len(b) for b, _ in files.values())
    return {"file": top + ".tar.gz", "packed": len(small.getvalue()), "programs": ours, "unpacked": every, "files": len(files), "sha256": hashlib.sha256(small.getvalue()).hexdigest()}

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("names", nargs="*")
    p.add_argument("--bin", default=ROOT + "/bin/small"); p.add_argument("--out", default=ROOT + "/dist")
    p.add_argument("--platform", default="linux-" + {"aarch64": "arm64"}.get(platform.machine(), platform.machine()))
    p.add_argument("--version", default=re.search(r'VERSION: str = "([^"]+)"', open(ROOT + "/full/main.blood").read())[1]); p.add_argument("--folder"); p.add_argument("--build", action="store_true"); p.add_argument("--json", help="write the sizes there"); a = p.parse_args(); bins = os.path.abspath(a.bin)
    if a.build: bins = build(a.platform)
    if a.folder:
        if len(a.names) != 1: raise Wrong("One profile for one folder.")
        return folder(whole(Profile(a.names[0]), bins, a.platform, a.version), a.folder)
    print(f"{'':<12}{'to fetch':>12}{'programs':>12}{'unpacked':>12}{'files':>7}"); made = []
    for n in a.names or names(): p_ = Profile(n); r = write(p_, whole(p_, bins, a.platform, a.version), a.platform, a.version, a.out); made.append(r); print(f"{n:<12}{r['packed']:>12,}{r['programs']:>12,}{r['unpacked']:>12,}{r['files']:>7}", flush=True)
    if a.json: json.dump({n: {k: r[k] for k in ("packed", "programs", "unpacked", "files")} for n, r in zip(a.names or names(), made)}, open(a.json, "w"), indent=1)
    script = open(HERE + "/install.sh", "rb").read(); path = a.out + "/install.sh"
    with open(path, "wb") as f: f.write(script)
    os.chmod(path, 0o755)
    # Every archive that lies there, so that one of them alone can be made again.
    lines = [f"{hashlib.sha256(open(f, 'rb').read()).hexdigest()}  {os.path.basename(f)}\n" for f in sorted(glob.glob(a.out + "/harness-*.tar.gz")) + [path]]
    with open(a.out + "/SHA256SUMS", "w") as f: f.writelines(lines)
    print(f"\nIn {os.path.relpath(a.out)}, with install.sh and SHA256SUMS. Nothing was sent anywhere.")

if __name__ == "__main__":
    try: main()
    except Wrong as e: sys.exit(str(e))
